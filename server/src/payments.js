/* Online payments. Money is recorded in one place only, applyPayment(), and only from what Razorpay
   itself answers when this server asks it. What a browser or a webhook says is used just to know which
   payment to ask about. */
import { record } from './audit.js';
import { AppError, notFound } from './errors.js';
import { getOrder, normalizePhone, receipt } from './orders.js';
import { ORDER_ID, PAYMENT_ID } from './razorpay.js';

const GATEWAY = { username: 'razorpay' }; // who the activity log says did it
const rupees = (paise) => `₹${(paise / 100).toLocaleString('en-IN')}`;

const notVerified = () =>
  new AppError(400, 'PAYMENT_NOT_VERIFIED', 'We couldn’t verify this payment. If money left your account, don’t pay again: message us on WhatsApp.');

const orderById = async (q, id, lock = '') => (await q.query(`SELECT * FROM orders WHERE id = $1 ${lock}`, [id])).rows[0];

/* The browser that placed an order holds its random reference, which nobody else is told. That and the
   phone number on the order are what let someone pay for it. */
async function ownOrder(q, { clientRef, phone }) {
  const { rows } = await q.query('SELECT * FROM orders WHERE client_ref = $1 AND phone = $2 AND erased_at IS NULL', [clientRef, normalizePhone(phone)]);
  if (!rows[0]) throw new AppError(404, 'ORDER_NOT_FOUND', 'We couldn’t find this order. Please reload the page and try again.');
  return rows[0];
}

/** something a person has to look at. Razorpay repeats its messages, so each is written down once. */
async function alertOnce(q, order, action, paymentId, summary) {
  const target = `order:${order.order_number}`;
  const seen = await q.query("SELECT 1 FROM audit_log WHERE action = $1 AND target = $2 AND details->>'paymentId' = $3", [action, target, paymentId]);
  if (!seen.rowCount) await record(q, GATEWAY, action, { target, summary: `${order.order_number}: ${summary}`, details: { paymentId } });
}

/* ---------- the one place money is recorded ---------- */

/** `payment` must come straight from Razorpay's API, and belong to `order`'s Razorpay order */
async function applyPayment(db, gateway, order, payment) {
  if (payment.order_id !== order.razorpay_order_id) return 'ignored';
  if (payment.currency !== 'INR' || payment.amount !== order.total_paise) {
    await alertOnce(db, order, 'payment.mismatch', payment.id,
      `payment ${payment.id} is ${payment.amount / 100} ${payment.currency}, not the order total ${rupees(order.total_paise)}. Not marked paid: check it in the Razorpay dashboard.`);
    return 'mismatch';
  }

  /* Held but not yet taken. For a cancelled or already paid order it is left alone, and Razorpay gives
     money that is never taken back to the customer by itself. */
  if (payment.status === 'authorized' && order.status !== 'cancelled' && order.payment_status === 'unpaid') {
    try {
      payment = await gateway.capturePayment(payment.id, order.total_paise);
    } catch (err) {
      payment = await gateway.fetchPayment(payment.id); // Razorpay may have taken it first
      if (payment.status !== 'captured') throw err;
    }
  }
  // "refunded" also covers money that was only held and then released, which never reached the shop
  if (!(payment.status === 'captured' || (payment.status === 'refunded' && payment.captured === true))) return payment.status;

  let firstTime = false;
  const result = await db.tx(async (c) => {
    // the row lock makes the browser's report and the webhook, arriving together, count once
    const row = await orderById(c, order.id, 'FOR UPDATE');
    const refunded = payment.status === 'refunded' ? payment.amount : payment.amount_refunded || 0;
    const target = `order:${row.order_number}`;

    if (row.razorpay_payment_id && row.razorpay_payment_id !== payment.id) {
      if (refunded < payment.amount) {
        await alertOnce(c, row, 'payment.extra', payment.id, `a second payment, ${payment.id} (${rupees(payment.amount)}), arrived. Refund it in the Razorpay dashboard.`);
      }
      return 'extra';
    }

    if (!row.razorpay_payment_id) {
      firstTime = true;
      await c.query(
        `UPDATE orders SET razorpay_payment_id = $2, payment_method = $3, paid_online_at = now(),
                payment_status = CASE WHEN payment_status = 'unpaid' THEN 'paid' ELSE payment_status END
          WHERE id = $1`,
        [row.id, payment.id, String(payment.method || '').slice(0, 30)]
      );
      await record(c, GATEWAY, 'payment.received', {
        target,
        summary: `${row.order_number}: ${rupees(payment.amount)} paid online (${payment.id})${row.status === 'cancelled' ? '. The order is cancelled: refund it.' : ''}`,
        details: { paymentId: payment.id },
      });
      if (row.payment_status !== 'unpaid') {
        await alertOnce(c, row, 'payment.extra', payment.id, `paid online (${payment.id}) after it was already marked ${row.payment_status} by hand. Check the customer has not paid twice.`);
      }
    }

    // refunds are made in the Razorpay dashboard. Only a bigger refunded amount than before is news.
    if (refunded > row.refunded_paise) {
      const full = refunded >= row.total_paise;
      await c.query("UPDATE orders SET refunded_paise = $2, payment_status = CASE WHEN $3 THEN 'refunded' ELSE payment_status END WHERE id = $1", [row.id, refunded, full]);
      await record(c, GATEWAY, 'payment.refund', {
        target,
        summary: `${row.order_number}: ${full ? 'fully refunded' : `${rupees(refunded)} of ${rupees(row.total_paise)} refunded`} through Razorpay`,
        details: { paymentId: payment.id },
      });
      return full ? 'refunded' : 'paid';
    }
    return 'paid';
  });
  // told once, and only after the money is saved (used for the owner's "paid" email)
  if (firstTime && result === 'paid') gateway.onPaid?.(order.id);
  return result;
}

/** ask Razorpay about every payment tried on this order, and record what it says */
async function syncOrder(db, gateway, order) {
  const payments = await gateway.paymentsOfOrder(order.razorpay_order_id);
  const rank = (p) => (p.status === 'captured' ? 0 : p.status === 'refunded' ? 1 : 2);
  const results = [];
  for (const payment of [...payments].sort((a, b) => rank(a) - rank(b))) {
    results.push(await applyPayment(db, gateway, await orderById(db, order.id), payment));
  }
  return results;
}

/* ---------- the shop ---------- */

/** what the payment window needs. The amount is the saved order's total, never one sent by the browser. */
export async function startPayment(db, gateway, input) {
  let order = await ownOrder(db, input);
  if (order.status === 'cancelled') throw new AppError(409, 'ORDER_CANCELLED', 'This order was cancelled, so it can’t be paid.');
  if (order.razorpay_order_id && order.payment_status === 'unpaid') {
    // money may have arrived without anyone telling us (page closed, slow UPI app): ask before charging again
    await syncOrder(db, gateway, order);
    order = await orderById(db, order.id);
  }
  if (order.payment_status === 'refunded') throw new AppError(409, 'ORDER_REFUNDED', 'This order was refunded. Please place a new one.');
  if (order.payment_status === 'paid') return { paid: true, paymentId: order.razorpay_payment_id, ...(await receipt(db, order)) };

  if (!order.razorpay_order_id) {
    const made = await gateway.createOrder({ amount: order.total_paise, receipt: order.order_number });
    if (!ORDER_ID.test(made.id) || made.amount !== order.total_paise) throw new Error('Razorpay made an order that does not match ours.');
    // two clicks at once: the first one saved wins, and both use it
    await db.query('UPDATE orders SET razorpay_order_id = $2 WHERE id = $1 AND razorpay_order_id IS NULL', [order.id, made.id]);
    order = await orderById(db, order.id);
  }
  return {
    paid: false,
    keyId: gateway.keyId,
    razorpayOrderId: order.razorpay_order_id,
    amount: order.total_paise,
    currency: 'INR',
    orderNumber: order.order_number,
  };
}

/** the browser reports a finished payment */
export async function verifyPayment(db, gateway, input) {
  const order = await ownOrder(db, input);
  // signed over the id saved here, so the proof of paying for one order cannot be used on another
  if (!order.razorpay_order_id || input.razorpayOrderId !== order.razorpay_order_id || !gateway.validCheckout(order.razorpay_order_id, input.paymentId, input.signature)) {
    throw notVerified();
  }
  const payment = await gateway.fetchPayment(input.paymentId);
  if (payment.order_id !== order.razorpay_order_id) throw notVerified();
  await applyPayment(db, gateway, order, payment);
  const now = await orderById(db, order.id);
  return { paid: now.payment_status === 'paid' && now.razorpay_payment_id === input.paymentId, paymentId: input.paymentId, ...(await receipt(db, now)) };
}

/** a signed webhook. It only says which payment to look up. */
export async function handleWebhook(db, gateway, event) {
  const paymentId = event?.payload?.payment?.entity?.id || event?.payload?.refund?.entity?.payment_id;
  if (!/^(payment|order|refund)\./.test(event?.event) || !PAYMENT_ID.test(paymentId)) return 'ignored';
  let payment;
  try {
    payment = await gateway.fetchPayment(paymentId);
  } catch (err) {
    if (err.status === 400 || err.status === 404) return 'unknown payment'; // asking again would not help
    throw err; // anything else answers with an error, so Razorpay sends the webhook again later
  }
  if (!payment.order_id) return 'ignored';
  const order = (await db.query('SELECT * FROM orders WHERE razorpay_order_id = $1', [payment.order_id])).rows[0];
  // the same Razorpay account may take payments elsewhere (payment links, say)
  return order ? applyPayment(db, gateway, order, payment) : 'ignored';
}

/* ---------- admin ---------- */

export async function checkPayment(db, gateway, id, by) {
  const order = await orderById(db, id);
  if (!order) throw notFound('Order');
  if (!order.razorpay_order_id) throw new AppError(409, 'NO_ONLINE_PAYMENT', 'Online payment was never started for this order, so Razorpay has nothing to check.');
  const results = await syncOrder(db, gateway, order);
  await record(db, by, 'payment.check', { target: `order:${order.order_number}`, summary: `${order.order_number}: checked the payment with Razorpay` });
  return { order: await getOrder(db, id), attempts: results.length };
}
