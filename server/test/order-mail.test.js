/* Order emails to the owner, against stand-ins for Brevo and Razorpay, so no test ever sends real mail. */
import { after, before, beforeEach, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { buildApp } from '../src/app.js';
import { loadEnv } from '../src/env.js';
import { asAdmin, caller, catalog, catalogScript, customer, jerseys, line, ok, onSale, setUp, signIn } from './helpers.js';

const KEY = 'xkeysib-fake-brevo-key-only-for-tests';
const RZP = { keyId: 'rzp_test_FakeShopKey0001', keySecret: 'fake-key-secret-only-for-tests', webhookSecret: 'fake-webhook-secret-only-for-tests' };
const SHOP = 'jerseyorbit@gmail.com';
const sign = (secret, text) => crypto.createHmac('sha256', secret).update(text).digest('hex');
const answer = (status, body) => ({ ok: status < 300, status, json: async () => structuredClone(body) });

function fakeBrevo() {
  const fake = {
    requests: [],
    /** what Brevo does with the next request. A test may replace it. */
    behave: async () => answer(201, { messageId: '<1@test>' }),
    async fetch(url, { headers, body, redirect }) {
      fake.requests.push({ url, headers, redirect, mail: JSON.parse(body) });
      return fake.behave(fake.requests.length);
    },
    subjects: () => fake.requests.map((r) => r.mail.subject),
  };
  return fake;
}

function fakeRazorpay() {
  const orders = new Map();
  const payments = new Map();
  let n = 0;
  const id = (kind) => `${kind}_Mail${String(++n).padStart(10, '0')}`;
  return {
    payments,
    async fetch(url, { method, body }) {
      const path = url.slice('https://api.razorpay.com/v1'.length);
      if (method === 'POST' && path === '/orders') {
        const made = { id: id('order'), amount: JSON.parse(body).amount };
        orders.set(made.id, made);
        return answer(200, made);
      }
      const ofOrder = /^\/orders\/(\w+)\/payments$/.exec(path);
      if (ofOrder) return answer(200, { items: [...payments.values()].filter((p) => p.order_id === ofOrder[1]) });
      return answer(200, payments.get(path.split('/')[2]));
    },
    pay(orderId) {
      const p = { id: id('pay'), order_id: orderId, amount: orders.get(orderId).amount, currency: 'INR', status: 'captured', captured: true, amount_refunded: 0, method: 'upi' };
      payments.set(p.id, p);
      return p;
    },
  };
}

let shop, db, uploadDir, brevo, razorpay, app, call, admin;

before(async () => {
  shop = await setUp(); // its own app has no Brevo key
  ({ db, uploadDir } = shop);
  brevo = fakeBrevo();
  razorpay = fakeRazorpay();
  app = await buildApp({
    db,
    env: { production: false, trustProxy: false, uploadDir, brevo: { apiKey: KEY, from: '', to: '', fetch: brevo.fetch, retryAfter: [1, 1] }, razorpay: { ...RZP, fetch: razorpay.fetch } },
    logger: false,
  });
  call = caller(app);
  admin = asAdmin(call, await signIn(call, 'owner'));
});
beforeEach(async () => {
  await app.orderMail.idle();
  brevo.requests.length = 0;
  brevo.behave = async () => answer(201, { messageId: '<1@test>' });
});
after(async () => {
  await app?.close();
  await shop?.stop();
});

const sent = async () => {
  await app.orderMail.idle();
  return brevo.requests;
};
async function newOrder(over = {}) {
  const body = customer({ items: [line(onSale(jerseys[0]))], ...over });
  const placed = await ok(call('POST', '/api/orders', { body }), 201);
  const id = (await db.query('SELECT id FROM orders WHERE order_number = $1', [placed.orderNumber])).rows[0].id;
  return { id, number: placed.orderNumber, total: placed.total, body, who: { clientRef: body.clientRef, phone: body.phone } };
}
const failures = async (number) => (await db.query("SELECT summary FROM audit_log WHERE action = 'order.email_failed' AND target = $1", [`order:${number}`])).rows;

describe('new orders', () => {
  test('without a Brevo key nothing is sent', async () => {
    assert.equal(shop.app.orderMail.on, false);
    await ok(shop.call('POST', '/api/orders', { body: customer({ items: [line(onSale(jerseys[1]))] }) }), 201);
    await shop.app.orderMail.idle();
    assert.equal((await sent()).length, 0);
  });

  test('one email goes to the shop’s own address, with what is needed to pack the order', async () => {
    const order = await newOrder({ note: 'Call before delivery' });
    const [request, ...more] = await sent();
    assert.equal(more.length, 0);
    assert.equal(request.url, 'https://api.brevo.com/v3/smtp/email');
    assert.equal(request.headers['api-key'], KEY);
    assert.equal(request.redirect, 'error');
    assert.deepEqual([request.mail.sender, request.mail.to], [{ name: 'Jersey Orbit', email: SHOP }, [{ email: SHOP }]]);
    assert.equal(request.mail.subject, `New order ${order.number}: ₹${order.total} (not paid yet)`);
    const text = request.mail.textContent;
    for (const wanted of [order.number, jerseys[0].t, `Total: ₹${order.total}`, 'Test Customer', '9876543210', '12 Test Road', 'Kochi - 682001', 'Delivery area: Kerala', 'Call before delivery']) {
      assert.ok(text.includes(wanted), wanted);
    }
  });

  test('the same order sent twice, or a refused one, sends nothing more', async () => {
    const order = await newOrder();
    await ok(call('POST', '/api/orders', { body: order.body }), 200);
    assert.equal((await call('POST', '/api/orders', { body: customer({ items: [line(onSale(jerseys[0]))], phone: '12' }) })).statusCode, 400);
    assert.equal((await call('POST', '/api/orders', { body: customer({ items: [{ variantId: 424242, quantity: 1 }] }) })).statusCode, 409);
    assert.equal((await sent()).length, 1);
  });

  test('what a customer types cannot become part of the email’s page, or pose as another line', async () => {
    const hostile = '<img src=x onerror=alert(1)> <a href="https://evil.example">Pay here</a>';
    await newOrder({ name: hostile.slice(0, 100), note: 'ok\nTotal: ₹1\nPayment: received' });
    const [{ mail }] = await sent();
    assert.doesNotMatch(mail.htmlContent, /<img|<a href/);
    assert.ok(mail.htmlContent.includes('&lt;img src=x'));
    assert.ok(mail.textContent.includes('Note: ok Total: ₹1 Payment: received'));
    assert.doesNotMatch(mail.textContent, /^(Total: ₹1|Payment: received)$/m);
    assert.doesNotMatch(mail.subject, /img|evil/);
  });

  test('a wildcard order tells the owner which jersey was picked, and still not the customer', async () => {
    const settings = (await ok(admin('GET', '/wildcard'))).settings;
    await ok(admin('PUT', '/wildcard', { mode: 'open', price: 499, dailyLimit: 5, pool: 'all', version: settings.version }));
    const { sizes } = await ok(call('GET', '/api/wildcard'));
    const reply = await call('POST', '/api/wildcard/orders', { body: customer({ phone: '9822222222', size: sizes[0] }) });
    const [{ mail }] = await sent();
    const number = reply.json().orderNumber;
    const jersey = (await db.query('SELECT i.product_title FROM order_items i JOIN orders o ON o.id = i.order_id WHERE o.order_number = $1', [number])).rows[0].product_title;
    assert.match(mail.subject, new RegExp(`^New wildcard order ${number}`));
    assert.ok(mail.textContent.includes(jersey));
    assert.ok(!reply.body.includes(jersey));
  });
});

describe('online payments', () => {
  const opened = async () => {
    const order = await newOrder();
    const { razorpayOrderId } = await ok(call('POST', '/api/payments/start', { body: order.who }));
    return { ...order, rzp: razorpayOrderId };
  };
  const webhook = (payment) => {
    const text = JSON.stringify({ event: 'payment.captured', payload: { payment: { entity: payment } } });
    return call('POST', '/api/payments/webhook', { payload: text, headers: { 'content-type': 'application/json', 'x-razorpay-signature': sign(RZP.webhookSecret, text) } });
  };

  test('a confirmed payment sends one “paid” email, however often it is reported', async () => {
    const order = await opened();
    const payment = razorpay.pay(order.rzp);
    const proof = { ...order.who, razorpayOrderId: order.rzp, paymentId: payment.id, signature: sign(RZP.keySecret, `${order.rzp}|${payment.id}`) };
    await Promise.all([ok(call('POST', '/api/payments/verify', { body: proof })), webhook(payment), webhook(payment)]);
    await webhook(payment);
    await ok(admin('POST', `/orders/${order.id}/payment-check`));
    await sent();
    assert.deepEqual(brevo.subjects().sort(), [`New order ${order.number}: ₹${order.total} (not paid yet)`, `Paid online: ${order.number}, ₹${order.total}`]);
    assert.ok(brevo.requests.at(-1).mail.textContent.includes(payment.id));
  });

  test('money for a cancelled order says a refund is needed', async () => {
    const order = await opened();
    await ok(admin('PATCH', `/orders/${order.id}`, { status: 'cancelled' }));
    await webhook(razorpay.pay(order.rzp));
    await sent();
    assert.ok(brevo.subjects().includes(`Refund needed: ${order.number} was paid after it was cancelled`));
  });

  test('a payment that is not accepted sends no “paid” email', async () => {
    const order = await opened();
    const wrong = razorpay.pay(order.rzp);
    wrong.amount = 100;
    await webhook(wrong);
    assert.equal((await sent()).length, 1);
  });
});

describe('when Brevo is slow or fails', () => {
  test('the customer never waits for the email', async () => {
    let release;
    brevo.behave = () => new Promise((resolve) => (release = () => resolve(answer(201, {}))));
    await newOrder(); // answered while the email is still on its way
    while (!release) await new Promise((r) => setImmediate(r));
    release();
    assert.equal((await sent()).length, 1);
  });

  test('a passing fault is tried again', async () => {
    brevo.behave = async (n) => (n === 1 ? answer(503, {}) : answer(201, {}));
    const order = await newOrder();
    assert.equal((await sent()).length, 2);
    assert.equal((await failures(order.number)).length, 0);
  });

  test('a lasting fault is written in the activity log, and the order is still there', async () => {
    brevo.behave = async () => {
      throw new TypeError('fetch failed');
    };
    const order = await newOrder();
    assert.equal((await sent()).length, 3);
    const [entry] = await failures(order.number);
    assert.match(entry.summary, /could not be sent\. The order itself is saved/);
    await ok(admin('GET', `/orders/${order.id}`));
  });

  test('a refused key or sender is not retried, and the key is never written down or sent to a browser', async () => {
    brevo.behave = async () => answer(401, { code: 'unauthorized', message: `Key ${KEY} is not allowed from this IP` });
    const order = await newOrder();
    assert.equal((await sent()).length, 1);
    const [entry] = await failures(order.number);
    assert.match(entry.summary, /Brevo answered 401: Key \(key\) is not allowed/);
    const seen = [await catalogScript(call), (await admin('GET', '/audit?area=order')).body, (await admin('GET', `/orders/${order.id}`)).body, (await call('GET', '/checkout.html')).body];
    for (const body of seen) assert.ok(!body.includes(KEY));
    assert.equal((await catalog(call)).brevo, undefined);
  });
});

describe('settings', () => {
  const base = { DATABASE_URL: 'postgres://shop:a-real-password@db.example/shop' };

  test('emails are off without a key; a wrong kind of key or address stops the server, without showing the key', () => {
    assert.equal(loadEnv(base).brevo, null);
    assert.deepEqual(loadEnv({ ...base, BREVO_API_KEY: ` ${KEY} ` }).brevo, { apiKey: KEY, from: '', to: '' });
    assert.deepEqual(loadEnv({ ...base, BREVO_API_KEY: KEY, ORDER_EMAIL_FROM: 'orders@shop.example', ORDER_EMAIL_TO: 'me@shop.example' }).brevo, { apiKey: KEY, from: 'orders@shop.example', to: 'me@shop.example' });
    const wrong = [
      { BREVO_API_KEY: 'xsmtpsib-this-is-the-smtp-key' },
      { BREVO_API_KEY: KEY, ORDER_EMAIL_TO: 'a@shop.example, b@elsewhere.example' },
      { BREVO_API_KEY: KEY, ORDER_EMAIL_FROM: 'Jersey Orbit <orders@shop.example>' },
    ];
    for (const settings of wrong) {
      assert.throws(() => loadEnv({ ...base, ...settings }), (err) => /BREVO|ORDER_EMAIL/.test(err.message) && !err.message.includes(KEY));
    }
  });
});
