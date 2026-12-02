/* Emails the shop's owner about orders, through Brevo's transactional email API.
   An email is never allowed to hold up or lose an order: it is sent after the order is saved, tried a
   few times, and a failure is written to the log and the activity log. */
import { record } from './audit.js';

const API = 'https://api.brevo.com/v3/smtp/email'; // fixed, so no setting can send the key elsewhere
const TIMEOUT_MS = 10_000;
const RETRY_AFTER_MS = [3_000, 20_000];
const SHUTDOWN_WAIT_MS = 8_000;

const rupees = (paise) => `₹${(paise / 100).toLocaleString('en-IN')}`;
const escapeHtml = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
// what a customer typed goes on one line, so it cannot pose as another part of the email
const oneLine = (s) => String(s).replace(/\s+/g, ' ').trim();

class MailError extends Error {
  constructor(message, retry) {
    super(message);
    this.retry = retry;
  }
}

/** returns a function that sends one email, or throws MailError. The key never leaves this closure. */
export function createBrevo({ apiKey, fetch = globalThis.fetch }) {
  return async function send({ from, to, subject, text }) {
    let res;
    try {
      res = await fetch(API, {
        method: 'POST',
        headers: { 'api-key': apiKey, 'content-type': 'application/json', accept: 'application/json' },
        body: JSON.stringify({
          sender: { name: 'Jersey Orbit', email: from },
          to: [{ email: to }],
          subject,
          textContent: text,
          // the same words, escaped: nothing a customer typed can become part of the page
          htmlContent: `<!doctype html><html><body><div style="font:15px/1.55 Arial,sans-serif;white-space:pre-wrap">${escapeHtml(text)}</div></body></html>`,
        }),
        redirect: 'error',
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
    } catch (err) {
      throw new MailError(`Brevo did not answer (${err.name})`, true);
    }
    if (res.ok) return;
    const data = await res.json().catch(() => null);
    const reason = String(data?.message || data?.code || 'no reason given').replaceAll(apiKey, '(key)').slice(0, 300);
    // "too busy" and server faults may pass. A refused key, sender or address will not.
    throw new MailError(`Brevo answered ${res.status}: ${reason}`, res.status === 429 || res.status >= 500);
  };
}

/* ---------- what the emails say ---------- */

async function orderWith(db, column, value) {
  const order = (await db.query(`SELECT * FROM orders WHERE ${column} = $1`, [value])).rows[0];
  if (!order) return null;
  const items = (await db.query('SELECT product_title, size, quantity, unit_price_paise FROM order_items WHERE order_id = $1 ORDER BY id', [order.id])).rows;
  return { order, items };
}

function details({ order, items }) {
  const wildcard = order.wildcard_date !== null;
  return [
    wildcard ? 'Orbit Wildcard. Jersey picked (keep it a surprise: the customer has not been told):' : 'Items:',
    ...items.map((i) => `- ${i.product_title} (${i.size}) x ${i.quantity} = ${rupees(i.unit_price_paise * i.quantity)}`),
    '',
    `Subtotal: ${rupees(order.subtotal_paise)}`,
    `Shipping: ${order.shipping_paise ? rupees(order.shipping_paise) : 'Free'}`,
    `Total: ${rupees(order.total_paise)}`,
    '',
    'Customer (typed by the customer, so be careful with any links in it):',
    `Name: ${oneLine(order.customer_name)}`,
    `Phone: ${order.phone}`,
    `Address: ${oneLine(order.address)}`,
    `Town/City: ${oneLine(order.city)} - ${order.pincode}`,
    `Delivery area: ${order.delivery_area === 'kerala' ? 'Kerala' : 'Rest of India'}`,
    order.customer_note ? `Note: ${oneLine(order.customer_note)}` : null,
  ].filter((line) => line !== null);
}

export function newOrderEmail(found) {
  const { order } = found;
  const kind = order.wildcard_date !== null ? 'wildcard order' : 'order';
  return {
    subject: `New ${kind} ${order.order_number}: ${rupees(order.total_paise)} (not paid yet)`,
    text: [
      `New ${kind} on Jersey Orbit: ${order.order_number}`,
      '',
      'Payment: not received yet. If the customer pays online, a second email will tell you.',
      'Otherwise wait for their WhatsApp message and payment.',
      '',
      ...details(found),
      '',
      'Check the order in the admin panel before sending anything.',
    ].join('\n'),
  };
}

export function paidEmail(found) {
  const { order } = found;
  const cancelled = order.status === 'cancelled';
  return {
    subject: cancelled
      ? `Refund needed: ${order.order_number} was paid after it was cancelled`
      : `Paid online: ${order.order_number}, ${rupees(order.total_paise)}`,
    text: [
      `Razorpay confirmed ${rupees(order.total_paise)} for order ${order.order_number}.`,
      `Payment ID: ${order.razorpay_payment_id}`,
      '',
      cancelled ? 'This order is cancelled. Send the money back from the Razorpay dashboard.' : 'Pack the order, then press Confirm order in the admin panel.',
      '',
      ...details(found),
    ].join('\n'),
  };
}

/* ---------- sending ---------- */

/**
 * `settings` is env.brevo, or null to send nothing. `shopEmail` is the sender and the recipient unless
 * the settings name others. `placed` and `paid` return at once; `idle()` waits for the sending.
 * `keepAlive` is for a host that stops the app once it has answered (Vercel's waitUntil).
 */
export function createOrderMail({ db, settings, shopEmail, log, keepAlive }) {
  if (!settings) return { on: false, placed() {}, paid() {}, idle: async () => {} };
  const send = createBrevo(settings);
  const from = settings.from || shopEmail;
  const to = settings.to || shopEmail;
  const retryAfter = settings.retryAfter || RETRY_AFTER_MS;
  const sending = new Set();

  async function deliver(compose, found) {
    const number = found.order.order_number;
    const message = { from, to, ...compose(found) };
    for (let attempt = 0; ; attempt++) {
      try {
        await send(message);
        log.info({ order: number }, 'order email sent');
        return;
      } catch (err) {
        if (err.retry && attempt < retryAfter.length) {
          await new Promise((resolve) => setTimeout(resolve, retryAfter[attempt]));
          continue;
        }
        log.error({ order: number, reason: err.message }, 'order email not sent');
        await record(db, { username: 'email' }, 'order.email_failed', {
          target: `order:${number}`,
          summary: `${number}: an order email to the owner could not be sent. The order itself is saved. ${err.message}`,
        });
        return;
      }
    }
  }

  function queue(compose, column, value) {
    const job = orderWith(db, column, value)
      .then((found) => found && deliver(compose, found))
      .catch((err) => log.error({ reason: err.message }, 'order email failed'))
      .finally(() => sending.delete(job));
    sending.add(job);
    keepAlive?.(job); // a host that freezes the app after the answer must wait for the email
  }

  return {
    on: true,
    from,
    to,
    /** a customer has just placed this order */
    placed: (orderNumber) => queue(newOrderEmail, 'order_number', orderNumber),
    /** Razorpay has just confirmed, for the first time, the money for this order */
    paid: (orderId) => queue(paidEmail, 'id', orderId),
    /** resolves when nothing is being sent, or after a few seconds, so shutting down never hangs */
    async idle(limit = SHUTDOWN_WAIT_MS) {
      let timer;
      await Promise.race([Promise.allSettled([...sending]), new Promise((resolve) => (timer = setTimeout(resolve, limit)))]);
      clearTimeout(timer);
    },
  };
}
