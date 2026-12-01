/* Paths and settings read from environment variables. */
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const SERVER_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
export const ROOT = path.resolve(SERVER_DIR, '..'); // the storefront
export const MIGRATIONS_DIR = path.join(SERVER_DIR, 'migrations');
export const ADMIN_DIR = path.join(SERVER_DIR, 'admin');

/* Which proxies may tell us a visitor's real IP address (rate limits depend on it). It must name
   addresses: Fastify ignores a hop count, and "true" would let any visitor fake their address. */
function readTrustProxy(raw = '') {
  const value = raw.trim();
  if (!value || value === '0' || value === 'false') return false;
  if (/^(\d+|true)$/i.test(value)) {
    throw new Error('TRUST_PROXY must list proxy addresses or ranges, for example "loopback,uniquelocal". See server/.env.example.');
  }
  return value;
}

/* The upload folder is served to everyone, so it must not be (or contain) the app's own folders. */
function readUploadDir(raw) {
  const dir = path.resolve(SERVER_DIR, raw || 'uploads');
  const fromUploads = path.relative(dir, SERVER_DIR);
  const holdsTheApp = !fromUploads.startsWith('..') && !path.isAbsolute(fromUploads);
  if (holdsTheApp) throw new Error('UPLOAD_DIR must be a folder of its own for photos, not one that contains the app.');
  return dir;
}

/* Online payments are on only when both Razorpay keys are set. A half or muddled setup stops the server
   with a reason, rather than quietly taking orders without payment. The messages never show a value. */
function readRazorpay(env) {
  const keyId = (env.RAZORPAY_KEY_ID || '').trim();
  const keySecret = (env.RAZORPAY_KEY_SECRET || '').trim();
  const webhookSecret = (env.RAZORPAY_WEBHOOK_SECRET || '').trim();
  if (!keyId && !keySecret) {
    if (webhookSecret) throw new Error('RAZORPAY_WEBHOOK_SECRET is set, but RAZORPAY_KEY_ID and RAZORPAY_KEY_SECRET are not.');
    return null;
  }
  if (!keyId || !keySecret) throw new Error('Set both RAZORPAY_KEY_ID and RAZORPAY_KEY_SECRET, or neither.');
  if (!/^rzp_(live|test)_[A-Za-z0-9]{10,}$/.test(keyId)) {
    throw new Error('RAZORPAY_KEY_ID should start with rzp_live_ or rzp_test_. Check that the key and the secret are not swapped.');
  }
  if (webhookSecret && (webhookSecret === keySecret || webhookSecret.length < 16)) {
    throw new Error('RAZORPAY_WEBHOOK_SECRET must be a secret of its own, at least 16 characters long, and not the key secret.');
  }
  return { keyId, keySecret, webhookSecret };
}

/* Order emails are on only when the Brevo API key is set. The sender and recipient default to the shop's
   email address in config.js. */
function readBrevo(env) {
  const apiKey = (env.BREVO_API_KEY || '').trim();
  if (!apiKey) return null;
  if (apiKey.startsWith('xsmtpsib-')) {
    throw new Error('BREVO_API_KEY holds an SMTP key. Create an API key instead, in the API keys tab in Brevo.');
  }
  const address = (name) => {
    const value = (env[name] || '').trim();
    if (value && !/^[^\s@<>,;"]+@[^\s@<>,;"]+\.[^\s@<>,;"]{2,}$/.test(value)) throw new Error(`${name} must be a single email address.`);
    return value;
  };
  return { apiKey, from: address('ORDER_EMAIL_FROM'), to: address('ORDER_EMAIL_TO') };
}

export function loadEnv(env = process.env) {
  if (!env.DATABASE_URL) throw new Error('DATABASE_URL is not set. Copy server/.env.example to server/.env.');
  // Live mode unless clearly told otherwise: a live server that forgets NODE_ENV must still be safe.
  const production = !['development', 'test'].includes(env.NODE_ENV);
  const ownerUrl = env.DATABASE_OWNER_URL || env.DATABASE_URL;
  if (production && [env.DATABASE_URL, ownerUrl].some((url) => url.includes(':jerseyorbit_local@'))) {
    throw new Error(
      'DATABASE_URL uses the local development password. On your own computer, set NODE_ENV=development in server/.env. On a live server, use your own database.'
    );
  }
  return {
    production,
    databaseUrl: env.DATABASE_URL,
    ownerUrl, // for migrations and the command-line tools
    port: Number(env.PORT) || 4000,
    host: env.HOST || '127.0.0.1',
    trustProxy: readTrustProxy(env.TRUST_PROXY),
    uploadDir: readUploadDir(env.UPLOAD_DIR),
    razorpay: readRazorpay(env),
    brevo: readBrevo(env),
  };
}
