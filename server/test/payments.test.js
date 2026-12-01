/* Online payments, against a stand-in for Razorpay, so that no test ever touches the real service. */
import { after, before, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { buildApp } from '../src/app.js';
import { loadEnv } from '../src/env.js';
import { createGateway } from '../src/razorpay.js';
import { asAdmin, caller, catalog, customer, jerseys, line, ok, onSale, setUp, signIn } from './helpers.js';

const KEY_ID = 'rzp_test_FakeShopKey0001';
const KEY_SECRET = 'fake-key-secret-only-for-tests';
const HOOK_SECRET = 'fake-webhook-secret-only-for-tests';
const sign = (secret, text) => crypto.createHmac('sha256', secret).update(text).digest('hex');

function fakeRazorpay() {
  const orders = new Map();
  const payments = new Map();
  let n = 0;
  const newId = (kind) => `${kind}_Fake${String(++n).padStart(10, '0')}`;
  const answer = (status, body) => ({ ok: status < 300, status, json: async () => structuredClone(body) });
  const refuse = (status, description) => answer(status, { error: { description } });
  const fake = {
    orders,
    payments,
    requests: [],
    down: false,
    async fetch(url, { method, headers, body, redirect }) {
      const sent = body && JSON.parse(body);
      fake.requests.push({ url, method, body: sent, redirect });
      if (fake.down) throw new TypeError('fetch failed');
      assert.ok(url.startsWith('https://api.razorpay.com/v1/'), url);
      if (headers.authorization !== `Basic ${Buffer.from(`${KEY_ID}:${KEY_SECRET}`).toString('base64')}`) return refuse(401, 'Authentication failed');
      const path = url.slice('https://api.razorpay.com/v1'.length);
      let m;
      if (method === 'POST' && path === '/orders') {
        const order = { id: newId('order'), amount: sent.amount, currency: sent.currency, receipt: sent.receipt, status: 'created' };
        orders.set(order.id, order);
        return answer(200, order);
      }
      if (method === 'GET' && (m = /^\/orders\/(order_\w+)\/payments$/.exec(path))) return answer(200, { items: [...payments.values()].filter((p) => p.order_id === m[1]) });
      if (method === 'GET' && (m = /^\/payments\/(pay_\w+)$/.exec(path))) return payments.has(m[1]) ? answer(200, payments.get(m[1])) : refuse(400, 'The id provided does not exist');
      if (method === 'POST' && (m = /^\/payments\/(pay_\w+)\/capture$/.exec(path))) {
        const p = payments.get(m[1]);
        if (p?.status !== 'authorized' || sent.amount !== p.amount) return refuse(400, 'This payment cannot be captured');
        Object.assign(p, { status: 'captured', captured: true });
        return answer(200, p);
      }
      return refuse(404, 'no such address');
    },
    /** the customer tries to pay in the payment window */
    pay(orderId, over = {}) {
      const status = over.status || 'captured';
      const p = { id: newId('pay'), order_id: orderId, amount: orders.get(orderId)?.amount, currency: 'INR', status, captured: status === 'captured', amount_refunded: 0, method: 'upi', ...over };
      payments.set(p.id, p);
      return p;
    },
    refund(paymentId, amount) {
      const p = payments.get(paymentId);
      p.amount_refunded += amount;
      if (p.amount_refunded >= p.amount) p.status = 'refunded';
    },
    count: (method, ending) => fake.requests.filter((r) => r.method === method && r.url.endsWith(ending)).length,
  };
  return fake;
}

let shopUnderTest, db, uploadDir, razorpay, app, call, admin;

before(async () => {
  shopUnderTest = await setUp(); // its own app has no Razorpay keys
  ({ db, uploadDir } = shopUnderTest);
  razorpay = fakeRazorpay();
  app = await buildApp({
    db,
    env: { production: false, trustProxy: false, uploadDir, razorpay: { keyId: KEY_ID, keySecret: KEY_SECRET, webhookSecret: HOOK_SECRET, fetch: razorpay.fetch } },
    logger: false,
  });
  call = caller(app);
  admin = asAdmin(call, await signIn(call, 'owner'));
});
after(async () => {
  await app?.close();
  await shopUnderTest?.stop();
});

/* ---------- helpers ---------- */

const row = async (id) => (await db.query('SELECT * FROM orders WHERE id = $1', [id])).rows[0];
const logged = async (action, number) => (await db.query('SELECT summary FROM audit_log WHERE action = $1 AND target = $2', [action, `order:${number}`])).rows;

/** a saved order, and what the browser that placed it knows */
async function newOrder(over = {}) {
  const body = customer({ items: [line(onSale(jerseys[0]))], ...over });
  const placed = await ok(call('POST', '/api/orders', { body }), 201);
  const id = (await db.query('SELECT id FROM orders WHERE order_number = $1', [placed.orderNumber])).rows[0].id;
  return { id, number: placed.orderNumber, paise: Math.round(placed.total * 100), who: { clientRef: body.clientRef, phone: body.phone } };
}
/** an order whose payment window has been opened */
async function opened(over) {
  const order = await newOrder(over);
  const started = await ok(call('POST', '/api/payments/start', { body: order.who }));
  return { ...order, rzp: started.razorpayOrderId };
}
const start = (who) => call('POST', '/api/payments/start', { body: who });
const verify = (who, razorpayOrderId, paymentId, signature = sign(KEY_SECRET, `${razorpayOrderId}|${paymentId}`)) =>
  call('POST', '/api/payments/verify', { body: { ...who, razorpayOrderId, paymentId, signature } });
function webhook(payment, { event = 'payment.captured', secret = HOOK_SECRET, signature, changed } = {}) {
  const signedText = JSON.stringify({ event, payload: { payment: { entity: payment } } });
  const headers = { 'content-type': 'application/json' };
  if (signature !== null) headers['x-razorpay-signature'] = signature ?? sign(secret, signedText);
  return call('POST', '/api/payments/webhook', { payload: changed ?? signedText, headers });
}

/* ---------- tests ---------- */

describe('without Razorpay keys', () => {
  test('the shop offers no online payment, and has no payment addresses', async () => {
    const { call: plain, admin: plainAdmin } = shopUnderTest;
    assert.equal((await catalog(plain)).payOnline, undefined);
    for (const url of ['/api/payments/start', '/api/payments/verify', '/api/payments/webhook']) {
      assert.equal((await plain('POST', url, { body: {} })).statusCode, 404, url);
    }
    const page = await plain('GET', '/checkout.html');
    assert.doesNotMatch(page.headers['content-security-policy'], /razorpay/);
    assert.match(page.headers['permissions-policy'], /payment=\(\)/);
    const order = await ok(plain('POST', '/api/orders', { body: customer({ items: [line(onSale(jerseys[1]))] }) }), 201);
    const id = (await ok(plainAdmin('GET', `/orders?q=${order.orderNumber}`))).orders[0].id;
    assert.equal((await plainAdmin('POST', `/orders/${id}/payment-check`)).json().error, 'PAYMENTS_OFF');
  });

  test('a half-made or muddled setup stops the server, without showing the keys', () => {
    const base = { DATABASE_URL: 'postgres://shop:a-real-password@db.example/shop' };
    const id = 'rzp_test_FakeShopKey0001';
    assert.equal(loadEnv(base).razorpay, null);
    assert.deepEqual(loadEnv({ ...base, RAZORPAY_KEY_ID: id, RAZORPAY_KEY_SECRET: KEY_SECRET }).razorpay, { keyId: id, keySecret: KEY_SECRET, webhookSecret: '' });
    const wrong = [
      { RAZORPAY_KEY_ID: id },
      { RAZORPAY_KEY_SECRET: KEY_SECRET },
      { RAZORPAY_WEBHOOK_SECRET: HOOK_SECRET },
      { RAZORPAY_KEY_ID: KEY_SECRET, RAZORPAY_KEY_SECRET: id }, // swapped
      { RAZORPAY_KEY_ID: id, RAZORPAY_KEY_SECRET: KEY_SECRET, RAZORPAY_WEBHOOK_SECRET: KEY_SECRET },
      { RAZORPAY_KEY_ID: id, RAZORPAY_KEY_SECRET: KEY_SECRET, RAZORPAY_WEBHOOK_SECRET: 'short' },
    ];
    for (const settings of wrong) {
      assert.throws(() => loadEnv({ ...base, ...settings }), (err) => /RAZORPAY/.test(err.message) && !err.message.includes(KEY_SECRET), JSON.stringify(Object.keys(settings)));
    }
  });
});

describe('the key secret stays on the server', () => {
  test('no page, answer or error message carries either secret', async () => {
    const order = await opened();
    const payment = razorpay.pay(order.rzp);
    const answers = [
      await start(order.who),
      await verify(order.who, order.rzp, payment.id),
      await verify(order.who, order.rzp, payment.id, '0'.repeat(64)),
      await call('GET', '/assets/js/data.js'),
      await call('GET', '/assets/js/pages.js'),
      await call('GET', '/checkout.html'),
      await admin('GET', `/orders/${order.id}`),
      await webhook(payment, { signature: 'nonsense' }),
    ];
    razorpay.down = true;
    answers.push(await start((await newOrder()).who));
    razorpay.down = false;
    const secrets = [KEY_SECRET, HOOK_SECRET, Buffer.from(`${KEY_ID}:${KEY_SECRET}`).toString('base64')];
    for (const res of answers) {
      for (const secret of secrets) assert.ok(!res.body.includes(secret) && !JSON.stringify(res.headers).includes(secret));
    }
    assert.deepEqual(answers.at(-1).json(), { error: 'PAYMENT_UNAVAILABLE', message: 'We couldn’t reach the payment service. Please try again in a moment.' });

    const gateway = createGateway({ keyId: KEY_ID, keySecret: KEY_SECRET, fetch: async () => { throw new TypeError(`sent ${KEY_SECRET}`); } });
    assert.ok(!JSON.stringify(gateway).includes(KEY_SECRET));
    await assert.rejects(gateway.fetchPayment('pay_Abcdefgh123'), (err) => err.name === 'GatewayError' && !err.message.includes(KEY_SECRET));
  });

  test('an id cannot change which Razorpay address is called, and redirects are not followed', async () => {
    const asked = [];
    const gateway = createGateway({ keyId: KEY_ID, keySecret: KEY_SECRET, fetch: async (url) => asked.push(url) });
    for (const id of ['pay_x/../../orders', '../orders', 'pay_abcdefgh?x=1', 'order_Abcdefgh123', '', undefined]) {
      await assert.rejects(gateway.fetchPayment(id), /not a Razorpay id/, String(id));
      await assert.rejects(gateway.capturePayment(id, 100), /not a Razorpay id/);
    }
    await assert.rejects(gateway.paymentsOfOrder('order_x/../payments'), /not a Razorpay id/);
    assert.equal(asked.length, 0);
    assert.ok(razorpay.requests.every((r) => r.redirect === 'error'));
  });
});

describe('only the checkout page may run Razorpay', () => {
  test('its page rules are loosened, and no other page’s', async () => {
    assert.equal((await catalog(call)).payOnline, true);
    const checkout = (await call('GET', '/checkout.html')).headers;
    assert.match(checkout['content-security-policy'], /script-src 'self' https:\/\/checkout\.razorpay\.com https:\/\/cdn\.razorpay\.com;/);
    assert.match(checkout['content-security-policy'], /frame-src https:\/\/api\.razorpay\.com https:\/\/checkout\.razorpay\.com;/);
    assert.match(checkout['content-security-policy'], /frame-ancestors 'none'/);
    assert.match(checkout['content-security-policy'], /script-src-attr 'none'/);
    assert.doesNotMatch(checkout['content-security-policy'], /\*|unsafe-eval|script-src [^;]*unsafe-inline/);
    assert.match(checkout['permissions-policy'], /payment=\(self "https:\/\/api\.razorpay\.com"/);
    for (const url of ['/', '/shop.html', '/cart.html', '/product.html', '/track.html', '/admin/']) {
      const headers = (await call('GET', url)).headers;
      assert.doesNotMatch(headers['content-security-policy'], /razorpay/, url);
      assert.match(headers['permissions-policy'], /payment=\(\)/, url);
    }
  });
});

describe('starting a payment', () => {
  test('the amount comes from the saved order, and no customer details go to Razorpay', async () => {
    const order = await newOrder();
    const res = await ok(call('POST', '/api/payments/start', { body: { ...order.who, amount: 100, currency: 'USD' } }));
    assert.deepEqual(res, { paid: false, keyId: KEY_ID, razorpayOrderId: res.razorpayOrderId, amount: order.paise, currency: 'INR', orderNumber: order.number });
    const sent = razorpay.requests.filter((r) => r.method === 'POST' && r.url.endsWith('/orders')).at(-1).body;
    assert.equal(sent.amount, order.paise);
    assert.equal(sent.currency, 'INR');
    assert.equal(sent.payment.capture, 'automatic');
    assert.deepEqual(sent.notes, { order_number: order.number });
    assert.doesNotMatch(JSON.stringify(sent), /Test Customer|Test Road|9876543210|682001/);
  });

  /* Delivery outside India is paid on WhatsApp. The checkout page never sends such an order here, and
     the server would refuse it if something did. */
  test('an order for outside India cannot be saved, so Razorpay can never be asked to charge it', async () => {
    const before = razorpay.requests.length;
    const abroad = [
      { area: 'international', phone: '+971501234567', pincode: '', city: 'Dubai' },
      { area: 'international' },
      { phone: '+971501234567' },
      { phone: '0501234567' },
      { pincode: '' },
    ];
    for (const change of abroad) {
      const body = customer({ items: [line(onSale(jerseys[0]))], ...change });
      assert.equal((await call('POST', '/api/orders', { body })).statusCode, 400, JSON.stringify(change));
      assert.equal((await start({ clientRef: body.clientRef, phone: body.phone })).statusCode, 404);
      const { items, ...rest } = body;
      assert.equal((await call('POST', '/api/wildcard/orders', { body: { ...rest, size: 'M' } })).statusCode, 400);
    }
    assert.equal(razorpay.requests.length, before);
  });

  test('only the browser that placed the order can pay for it, and order references cannot be probed', async () => {
    const order = await newOrder();
    const before = razorpay.requests.length;
    const wrongPhone = await start({ ...order.who, phone: '9000000000' });
    const noOrder = await start({ clientRef: crypto.randomUUID(), phone: order.who.phone });
    assert.equal(wrongPhone.statusCode, 404);
    assert.equal(wrongPhone.body, noOrder.body);
    assert.equal(razorpay.requests.length, before);
  });

  test('pressing Pay again, even twice at once, uses one Razorpay order', async () => {
    const order = await newOrder();
    const [a, b] = await Promise.all([ok(start(order.who)), ok(start(order.who))]);
    assert.equal(a.razorpayOrderId, b.razorpayOrderId);
    assert.equal((await ok(start(order.who))).razorpayOrderId, a.razorpayOrderId);
    assert.equal((await row(order.id)).razorpay_order_id, a.razorpayOrderId);
  });

  test('if the page never reported a payment, pressing Pay again finds it instead of charging twice', async () => {
    const order = await opened();
    const payment = razorpay.pay(order.rzp);
    const again = await ok(start(order.who));
    assert.equal(again.paid, true);
    assert.equal(again.paymentId, payment.id);
    assert.equal(again.razorpayOrderId, undefined);
    assert.equal((await row(order.id)).payment_status, 'paid');
  });
});

describe('proving a payment', () => {
  test('a real payment marks the order paid, and only once', async () => {
    const order = await opened();
    const payment = razorpay.pay(order.rzp, { method: 'card' });
    const [first, second] = await Promise.all([ok(verify(order.who, order.rzp, payment.id)), ok(verify(order.who, order.rzp, payment.id))]);
    assert.equal(first.paid, true);
    assert.equal(second.paid, true);
    assert.equal(first.orderNumber, order.number);
    const saved = await row(order.id);
    assert.deepEqual([saved.payment_status, saved.razorpay_payment_id, saved.payment_method, saved.status], ['paid', payment.id, 'card', 'pending']);
    assert.equal((await logged('payment.received', order.number)).length, 1);
    const seen = await ok(admin('GET', `/orders/${order.id}`));
    assert.equal(seen.online.id, payment.id);
    const tracked = await ok(call('POST', '/api/orders/track', { body: { orderNumber: order.number, phone: order.who.phone } }));
    assert.equal(tracked.payment, 'paid');
  });

  test('a made-up or altered signature is refused', async () => {
    const order = await opened();
    const payment = razorpay.pay(order.rzp);
    const forged = [
      '0'.repeat(64),
      sign('guessed-secret', `${order.rzp}|${payment.id}`),
      sign(HOOK_SECRET, `${order.rzp}|${payment.id}`),
      sign(KEY_SECRET, `${order.rzp}|pay_Fake9999999999`),
    ];
    for (const signature of forged) {
      const res = await verify(order.who, order.rzp, payment.id, signature);
      assert.equal(res.json().error, 'PAYMENT_NOT_VERIFIED', res.body);
    }
    for (const signature of ['', 'zz', 'g'.repeat(64)]) assert.equal((await verify(order.who, order.rzp, payment.id, signature)).statusCode, 400);
    assert.equal((await row(order.id)).payment_status, 'unpaid');
  });

  test('the proof of paying for one order cannot pay for another', async () => {
    const mine = await opened();
    const other = await opened({ items: [line(onSale(jerseys[2]), 3)] });
    const payment = razorpay.pay(mine.rzp);
    const real = sign(KEY_SECRET, `${mine.rzp}|${payment.id}`);
    // as it is, naming the order it belongs to
    assert.equal((await verify(other.who, mine.rzp, payment.id, real)).statusCode, 400);
    // naming the order to be cheated
    assert.equal((await verify(other.who, other.rzp, payment.id, real)).statusCode, 400);
    // even with a signature that fits, Razorpay says the payment belongs elsewhere
    assert.equal((await verify(other.who, other.rzp, payment.id)).statusCode, 400);
    assert.equal((await row(other.id)).payment_status, 'unpaid');
    assert.equal((await webhook(payment)).statusCode, 200);
    assert.equal((await row(other.id)).payment_status, 'unpaid');
    assert.equal((await row(mine.id)).payment_status, 'paid');
  });

  test('a payment of the wrong amount or currency is not accepted, and the admin is told once', async () => {
    for (const wrong of [{ amount: 100 }, { currency: 'USD' }]) {
      const order = await opened();
      const payment = razorpay.pay(order.rzp, wrong);
      assert.equal((await ok(verify(order.who, order.rzp, payment.id))).paid, false);
      await webhook(payment);
      await webhook(payment);
      assert.equal((await row(order.id)).payment_status, 'unpaid');
      assert.equal((await logged('payment.mismatch', order.number)).length, 1);
      assert.match((await ok(admin('GET', `/orders/${order.id}`))).online.alerts[0], /Not marked paid/);
    }
  });

  test('money that is only held is taken by the server', async () => {
    const order = await opened();
    const payment = razorpay.pay(order.rzp, { status: 'authorized' });
    assert.equal((await ok(verify(order.who, order.rzp, payment.id))).paid, true);
    assert.equal(razorpay.payments.get(payment.id).status, 'captured');
    assert.equal((await row(order.id)).payment_status, 'paid');
  });

  test('a failed payment changes nothing, and the customer can try again', async () => {
    const order = await opened();
    await webhook(razorpay.pay(order.rzp, { status: 'failed' }), { event: 'payment.failed' });
    const again = await ok(start(order.who));
    assert.deepEqual([again.paid, again.razorpayOrderId], [false, order.rzp]);
    const saved = await row(order.id);
    assert.deepEqual([saved.payment_status, saved.razorpay_payment_id], ['unpaid', null]);
  });

  test('a surprise jersey stays a surprise when paid online', async () => {
    const settings = (await ok(admin('GET', '/wildcard'))).settings;
    await ok(admin('PUT', '/wildcard', { mode: 'open', price: 499, dailyLimit: 5, pool: 'all', version: settings.version }));
    const { sizes } = await ok(call('GET', '/api/wildcard'));
    const body = customer({ phone: '9811111111', size: sizes[0] });
    const placed = await ok(call('POST', '/api/wildcard/orders', { body }), 201);
    const who = { clientRef: body.clientRef, phone: body.phone };
    const started = await ok(start(who));
    const jersey = (await db.query('SELECT i.product_title FROM order_items i JOIN orders o ON o.id = i.order_id WHERE o.order_number = $1', [placed.orderNumber])).rows[0].product_title;
    assert.ok(!JSON.stringify(razorpay.requests).includes(jersey), 'Razorpay is not told the jersey');
    const done = await verify(who, started.razorpayOrderId, razorpay.pay(started.razorpayOrderId).id);
    assert.equal(done.json().paid, true);
    assert.ok(!done.body.includes(jersey) && !JSON.stringify(started).includes(jersey));
    assert.ok(!(await start(who)).body.includes(jersey));
  });
});

describe('webhooks', () => {
  test('one without the right signature is refused before anything is looked up', async () => {
    const order = await opened();
    const payment = razorpay.pay(order.rzp);
    const before = razorpay.requests.length;
    const attempts = [
      { signature: null },
      { signature: 'abc' },
      { secret: KEY_SECRET },
      { secret: 'guessed-webhook-secret' },
      { changed: JSON.stringify({ event: 'payment.captured', payload: { payment: { entity: { ...payment, amount: 1 } } } }) },
    ];
    for (const attempt of attempts) assert.equal((await webhook(payment, attempt)).statusCode, 401, JSON.stringify(attempt));
    assert.equal(razorpay.requests.length, before);
    assert.equal((await row(order.id)).payment_status, 'unpaid');
  });

  test('a signed one marks the order paid, and repeats count once', async () => {
    const order = await opened();
    const payment = razorpay.pay(order.rzp);
    const answers = await Promise.all([webhook(payment), webhook(payment, { event: 'order.paid' }), webhook(payment)]);
    for (const res of answers) assert.equal(res.statusCode, 200, res.body);
    await webhook(payment);
    assert.equal((await row(order.id)).payment_status, 'paid');
    assert.equal((await logged('payment.received', order.number)).length, 1);
    assert.equal((await logged('payment.extra', order.number)).length, 0);
  });

  test('what it claims is checked with Razorpay itself', async () => {
    const order = await opened();
    const failed = razorpay.pay(order.rzp, { status: 'failed' });
    // correctly signed, but saying something that is not true (as if the webhook secret had leaked)
    await webhook({ ...failed, status: 'captured', captured: true });
    await webhook({ id: 'pay_Invented000001', order_id: order.rzp, amount: order.paise, currency: 'INR', status: 'captured' });
    assert.equal((await row(order.id)).payment_status, 'unpaid');
  });

  test('payments for other things on the same Razorpay account are ignored', async () => {
    const elsewhere = razorpay.pay('order_SomethingElse1', { amount: 5000 });
    assert.equal((await webhook(elsewhere)).statusCode, 200);
    assert.equal((await webhook(razorpay.pay(null, { amount: 5000 }))).statusCode, 200);
    for (const event of [{}, { event: 'payment.captured' }, null, { event: 'settlement.processed', payload: {} }]) {
      const text = JSON.stringify(event);
      const res = await call('POST', '/api/payments/webhook', { payload: text, headers: { 'content-type': 'application/json', 'x-razorpay-signature': sign(HOOK_SECRET, text) } });
      assert.equal(res.statusCode, 200, `${text}: ${res.body}`);
    }
  });

  test('if Razorpay cannot be asked, it answers with an error so the webhook is sent again', async () => {
    const order = await opened();
    const payment = razorpay.pay(order.rzp);
    razorpay.down = true;
    assert.equal((await webhook(payment)).statusCode, 502);
    razorpay.down = false;
    assert.equal((await webhook(payment)).statusCode, 200);
    assert.equal((await row(order.id)).payment_status, 'paid');
  });
});

describe('refunds, cancellations and double payments', () => {
  test('a full refund shows as refunded, and an old “captured” message cannot undo it', async () => {
    const order = await opened();
    const payment = razorpay.pay(order.rzp);
    await webhook(payment);
    razorpay.refund(payment.id, order.paise);
    await webhook(payment, { event: 'refund.processed' });
    await webhook(payment);
    const saved = await row(order.id);
    assert.deepEqual([saved.payment_status, saved.refunded_paise], ['refunded', order.paise]);
    assert.equal((await logged('payment.refund', order.number)).length, 1);
    assert.equal((await start(order.who)).json().error, 'ORDER_REFUNDED');
  });

  test('a partial refund stays paid and is noted once', async () => {
    const order = await opened();
    const payment = razorpay.pay(order.rzp);
    await webhook(payment);
    razorpay.refund(payment.id, 4900);
    await webhook(payment, { event: 'refund.processed' });
    await webhook(payment, { event: 'refund.processed' });
    const saved = await row(order.id);
    assert.deepEqual([saved.payment_status, saved.refunded_paise], ['paid', 4900]);
    assert.equal((await logged('payment.refund', order.number)).length, 1);
  });

  test('money that was only held and then released is not counted', async () => {
    const order = await opened();
    await webhook(razorpay.pay(order.rzp, { status: 'refunded', captured: false }), { event: 'refund.processed' });
    const saved = await row(order.id);
    assert.deepEqual([saved.payment_status, saved.razorpay_payment_id], ['unpaid', null]);
  });

  test('a cancelled order cannot be paid; held money is left to go back, taken money shows as a refund due', async () => {
    const order = await opened();
    await ok(admin('PATCH', `/orders/${order.id}`, { status: 'cancelled' }));
    assert.equal((await start(order.who)).json().error, 'ORDER_CANCELLED');
    const held = razorpay.pay(order.rzp, { status: 'authorized' });
    const captures = razorpay.count('POST', '/capture');
    await webhook(held, { event: 'payment.authorized' });
    assert.equal(razorpay.count('POST', '/capture'), captures);
    assert.equal((await row(order.id)).payment_status, 'unpaid');
    await webhook(razorpay.pay(order.rzp));
    assert.equal((await row(order.id)).payment_status, 'paid');
    const due = await ok(admin('GET', '/orders?view=refund'));
    assert.ok(due.orders.some((o) => o.orderNumber === order.number));
  });

  test('a second payment for the same order is flagged for a refund', async () => {
    const order = await opened();
    const first = razorpay.pay(order.rzp);
    await webhook(first);
    const second = razorpay.pay(order.rzp);
    await webhook(second);
    await webhook(second);
    assert.equal((await row(order.id)).razorpay_payment_id, first.id);
    assert.equal((await logged('payment.extra', order.number)).length, 1);
    assert.match((await ok(admin('GET', `/orders/${order.id}`))).online.alerts[0], /second payment/);
    assert.equal((await ok(admin('GET', '/audit?area=payment'))).entries.length > 0, true);
  });

  test('an order marked paid by hand and then paid online is flagged', async () => {
    const order = await opened();
    await ok(admin('PATCH', `/orders/${order.id}`, { paymentStatus: 'paid' }));
    await webhook(razorpay.pay(order.rzp));
    assert.equal((await logged('payment.extra', order.number)).length, 1);
  });

  test('a payment Razorpay confirmed cannot be marked unpaid by hand', async () => {
    const order = await opened();
    await webhook(razorpay.pay(order.rzp));
    const res = await admin('PATCH', `/orders/${order.id}`, { paymentStatus: 'unpaid' });
    assert.equal(res.json().error, 'PAID_ONLINE');
    await ok(admin('PATCH', `/orders/${order.id}`, { paymentStatus: 'refunded' }));
  });

  test('an admin can ask Razorpay about a payment nobody reported', async () => {
    const order = await opened();
    razorpay.pay(order.rzp, { status: 'failed' });
    const payment = razorpay.pay(order.rzp);
    const checked = await ok(admin('POST', `/orders/${order.id}/payment-check`));
    assert.deepEqual([checked.paymentStatus, checked.online.id, checked.attempts], ['paid', payment.id, 2]);
    const never = await newOrder();
    assert.equal((await admin('POST', `/orders/${never.id}/payment-check`)).json().error, 'NO_ONLINE_PAYMENT');
    // not signed in
    assert.equal((await call('POST', `/api/admin/orders/${order.id}/payment-check`, { headers: { 'x-jo-admin': '1' } })).statusCode, 401);
  });
});
