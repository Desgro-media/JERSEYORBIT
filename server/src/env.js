/* Paths and settings read from environment variables. */
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { APP_ROLE } from './db-roles.js';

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
    throw new Error('RAZORPAY_KEY_ID should be only the key id, starting with rzp_live_ or rzp_test_, with no quotes or other text around it. Check that the key and the secret are not swapped.');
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

/* The website's own database login, from a password alone: the same address as the owner's, with the website's
   login name. This is how Vercel can be set up without ever typing an address, because the Neon integration
   owns DATABASE_URL there. The same password is given to the login when the database is prepared (deploy-setup.js). */
function appLoginUrl(address, password) {
  if (password.length < 16) throw new Error('APP_DB_PASSWORD must be at least 16 characters.');
  const url = new URL(address);
  url.username = APP_ROLE;
  url.password = password;
  return url.toString();
}

export function loadEnv(env = process.env) {
  // Neon's Vercel integration names its addresses DATABASE_URL / DATABASE_URL_UNPOOLED, or POSTGRES_URL / POSTGRES_URL_NON_POOLING
  const pooled = env.DATABASE_URL || env.POSTGRES_URL;
  const direct = env.DATABASE_OWNER_URL || env.DATABASE_URL_UNPOOLED || env.POSTGRES_URL_NON_POOLING;
  const appPassword = (env.APP_DB_PASSWORD || '').trim();
  // The website's own login can be given whole (APP_DATABASE_URL) or by password (APP_DB_PASSWORD)
  const databaseUrl = env.APP_DATABASE_URL || (appPassword && pooled ? appLoginUrl(pooled, appPassword) : pooled);
  if (!databaseUrl) throw new Error('DATABASE_URL is not set. Copy server/.env.example to server/.env.');
  // Live mode unless clearly told otherwise: a live server that forgets NODE_ENV must still be safe.
  const production = !['development', 'test'].includes(env.NODE_ENV);
  const ownerUrl = direct || pooled || databaseUrl; // for migrations; Neon's direct address is the one for that
  if (production && [databaseUrl, ownerUrl].some((url) => url.includes(':jerseyorbit_local@'))) {
    throw new Error(
      'DATABASE_URL uses the local development password. On your own computer, set NODE_ENV=development in server/.env. On a live server, use your own database.'
    );
  }
  // Vercel sets VERCEL=1 for everything it runs. It runs the app as many short-lived copies with no disk.
  const vercel = env.VERCEL === '1';
  return {
    production,
    vercel,
    databaseUrl,
    ownerUrl, // for migrations and the command-line tools
    port: Number(env.PORT) || 4000,
    host: env.HOST || '127.0.0.1',
    // Vercel puts the visitor's real address in x-forwarded-for and replaces anything the visitor sent, and
    // nothing reaches the app except through Vercel, so there it can be trusted without listing addresses.
    trustProxy: readTrustProxy(env.TRUST_PROXY) || vercel,
    // counters in the database, so every copy of the app counts the same visitor's requests
    sharedRateLimits: vercel || env.RATE_LIMIT_STORE === 'database',
    uploadDir: readUploadDir(env.UPLOAD_DIR),
    blobToken: (env.BLOB_READ_WRITE_TOKEN || '').trim() || null,
    razorpay: readRazorpay(env),
    brevo: readBrevo(env),
  };
}
