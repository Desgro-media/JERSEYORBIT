/* The Razorpay payment gateway: the few API calls the shop needs, and its two signature checks.
   The key secret and webhook secret never leave this file's closure. The browser gets only the key id,
   which Razorpay's payment window needs and which cannot read or move money on its own. */
import crypto from 'node:crypto';

const API = 'https://api.razorpay.com/v1'; // fixed, so no setting can send the secret anywhere else
const TIMEOUT_MS = 10_000;
// how long after an order is created Razorpay still takes a late payment by itself (12 minutes to 5 days)
const AUTO_CAPTURE_MINUTES = 720;

export const ORDER_ID = /^order_[A-Za-z0-9]{8,40}$/;
export const PAYMENT_ID = /^pay_[A-Za-z0-9]{8,40}$/;
export const SIGNATURE = /^[0-9a-f]{64}$/;

/** a failure talking to Razorpay. Its message goes to the log only, and never holds a key. */
export class GatewayError extends Error {
  constructor(message, status) {
    super(message);
    this.name = 'GatewayError';
    this.status = status;
  }
}

/** is `given` the signature of `message`? Compared in constant time. */
export function signatureMatches(secret, message, given) {
  if (typeof given !== 'string' || !SIGNATURE.test(given)) return false;
  return crypto.timingSafeEqual(Buffer.from(given, 'hex'), crypto.createHmac('sha256', secret).update(message).digest());
}

/** an id goes into the address of a request, so nothing but a real-looking id may */
function checked(pattern, id) {
  if (!pattern.test(id)) throw new GatewayError('That is not a Razorpay id.', 400);
  return id;
}

export function createGateway({ keyId, keySecret, webhookSecret = '', fetch = globalThis.fetch }) {
  const authorization = `Basic ${Buffer.from(`${keyId}:${keySecret}`).toString('base64')}`;

  async function request(method, path, body) {
    let res;
    let data;
    try {
      res = await fetch(API + path, {
        method,
        headers: { authorization, ...(body && { 'content-type': 'application/json' }) },
        body: body && JSON.stringify(body),
        redirect: 'error',
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
      data = await res.json();
    } catch (err) {
      throw new GatewayError(`Razorpay ${method} ${path} did not answer (${err.name})`);
    }
    if (!res.ok) throw new GatewayError(`Razorpay ${method} ${path} gave ${res.status}: ${data?.error?.description || 'no reason'}`, res.status);
    return data;
  }

  return {
    keyId,
    live: keyId.startsWith('rzp_live_'),
    takesWebhooks: !!webhookSecret,

    /* `amount` is in paise. Only the order number goes along: no name, phone or address. */
    createOrder: ({ amount, receipt }) =>
      request('POST', '/orders', {
        amount,
        currency: 'INR',
        receipt,
        notes: { order_number: receipt },
        payment: { capture: 'automatic', capture_options: { automatic_expiry_period: AUTO_CAPTURE_MINUTES, refund_speed: 'normal' } },
      }),
    fetchPayment: async (paymentId) => request('GET', `/payments/${checked(PAYMENT_ID, paymentId)}`),
    capturePayment: async (paymentId, amount) => request('POST', `/payments/${checked(PAYMENT_ID, paymentId)}/capture`, { amount, currency: 'INR' }),
    paymentsOfOrder: async (orderId) => (await request('GET', `/orders/${checked(ORDER_ID, orderId)}/payments`)).items || [],

    /** what the payment window hands the browser, signed with the key secret */
    validCheckout: (orderId, paymentId, signature) => signatureMatches(keySecret, `${orderId}|${paymentId}`, signature),
    /** a webhook, signed with the webhook secret over the exact bytes received */
    validWebhook: (rawBody, signature) => !!webhookSecret && Buffer.isBuffer(rawBody) && signatureMatches(webhookSecret, rawBody, signature),
  };
}
