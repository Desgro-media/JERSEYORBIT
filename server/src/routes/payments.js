/* Online payment routes. They exist only when the Razorpay keys are set (see app.js). */
import { invalid } from '../errors.js';
import { handleWebhook, startPayment, verifyPayment } from '../payments.js';
import { ORDER_ID, PAYMENT_ID, SIGNATURE } from '../razorpay.js';

const text = (maxLength) => ({ type: 'string', maxLength });
const matching = (pattern) => ({ type: 'string', maxLength: 64, pattern: pattern.source });
const body = (properties) => ({ type: 'object', additionalProperties: false, properties, required: Object.keys(properties) });

// there is no field for an amount: the server takes it from the saved order
const whose = { clientRef: { type: 'string', format: 'uuid' }, phone: text(20) };
const startBody = body(whose);
const verifyBody = body({ ...whose, razorpayOrderId: matching(ORDER_ID), paymentId: matching(PAYMENT_ID), signature: matching(SIGNATURE) });

const limit = (max, timeWindow) => ({ rateLimit: { max, timeWindow } });

export default async function paymentRoutes(app, { db, gateway }) {
  app.post('/api/payments/start', { schema: { body: startBody }, config: limit(20, '10 minutes') }, async (request) =>
    startPayment(db, gateway, request.body)
  );

  app.post('/api/payments/verify', { schema: { body: verifyBody }, config: limit(30, '10 minutes') }, async (request) => {
    const result = await verifyPayment(db, gateway, request.body);
    if (result.paid) request.log.info({ order: result.orderNumber }, 'online payment confirmed');
    return result;
  });

  if (gateway.takesWebhooks) await app.register(webhookRoute, { db, gateway });
}

/* In a scope of its own: the signature covers the exact bytes Razorpay sent, so here the body is
   not parsed until the signature has been checked. */
async function webhookRoute(app, { db, gateway }) {
  app.removeAllContentTypeParsers();
  app.addContentTypeParser('application/json', { parseAs: 'buffer' }, (request, raw, done) => done(null, raw));

  app.post('/api/payments/webhook', { config: limit(300, '1 minute') }, async (request, reply) => {
    if (!gateway.validWebhook(request.body, request.headers['x-razorpay-signature'])) {
      request.log.warn({ ip: request.ip }, 'webhook with a wrong signature refused');
      return reply.code(401).send({ error: 'BAD_SIGNATURE', message: 'The signature does not match.' });
    }
    let event;
    try {
      event = JSON.parse(request.body);
    } catch {
      throw invalid('The request could not be read.');
    }
    const result = await handleWebhook(db, gateway, event);
    request.log.info({ event: String(event?.event).slice(0, 60), result }, 'razorpay webhook');
    return { ok: true };
  });
}
