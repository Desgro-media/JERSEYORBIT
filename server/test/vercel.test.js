/* Running the shop on Vercel: photos in a Blob store, request counters in the database, the settings Vercel
   gives, and the app starting once per copy. Vercel and Blob are replaced by stand-ins. */
import { after, before, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import fs from 'node:fs/promises';
import path from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { promisify } from 'node:util';
import sharp from 'sharp';
import { buildApp } from '../src/app.js';
import { ROOT } from '../src/env.js';
import { createDb } from '../src/db.js';
import { setUpAppRole } from '../src/db-roles.js';
import { loadEnv } from '../src/env.js';
import { createOrderMail } from '../src/order-mail.js';
import { createRateStore } from '../src/rate-store.js';
import { blobStorage, chooseStorage, diskStorage, missingStorage } from '../src/storage.js';
import handler, { startApp } from '../src/vercel.js';
import { TEST_URL, asAdmin, caller, jerseys, jpeg, multipart, setUp, uploadPhoto } from './helpers.js';

let shop, db, uploadDir;
before(async () => {
  shop = await setUp();
  ({ db, uploadDir } = shop);
});
after(() => shop?.stop());

const baseEnv = () => ({ production: false, trustProxy: false, uploadDir });
const SETTINGS = { DATABASE_URL: 'postgres://shop:a-real-password@db.example/shop' };

/* ---------- a Blob store that lives in memory ---------- */

function fakeBlob() {
  const files = new Map();
  const puts = [];
  const host = 'https://store1234.public.blob.vercel-storage.com/';
  class BlobNotFoundError extends Error {}
  return {
    files,
    puts,
    blob: {
      BlobNotFoundError,
      async put(pathname, body, options) {
        puts.push({ pathname, options });
        files.set(pathname, Buffer.from(body));
        return { url: host + pathname, pathname };
      },
      async del(pathnames, options) {
        puts.push({ deleted: pathnames, options });
        for (const pathname of pathnames) files.delete(pathname);
      },
      async head(pathname) {
        if (!files.has(pathname)) throw new BlobNotFoundError('not found');
        return { url: host + pathname };
      },
    },
    async fetch(url, options) {
      assert.equal(options.redirect, 'error');
      assert.ok(url.startsWith(host), url);
      const file = files.get(url.slice(host.length));
      return file ? new Response(file, { status: 200, headers: { 'content-length': String(file.length) } }) : new Response('gone', { status: 404 });
    },
  };
}

describe('photos in a Blob store', () => {
  let store, app, call, admin;
  before(async () => {
    store = fakeBlob();
    app = await buildApp({ db, env: { ...baseEnv(), storage: blobStorage('vercel_blob_rw_test_secret', { blob: store.blob, fetch: store.fetch }) }, logger: false });
    call = caller(app);
    admin = asAdmin(call, shop.cookie);
  });
  after(() => app?.close());

  test('an uploaded photo is stored in the Blob store, not on disk, and is shown under the shop’s own address', async () => {
    const product = await uploadPhoto(admin, jerseys[0].id);
    const photo = product.images.at(-1);
    const names = [photo.small, photo.large].map((url) => url.replace(/^uploads\//, ''));
    for (const name of names) assert.ok(store.files.has(`uploads/${name}`), name);
    assert.deepEqual((await fs.readdir(uploadDir)).filter((n) => names.includes(n)), [], 'nothing was written to the disk');
    const stored = store.puts.find((p) => p.pathname === `uploads/${names[0]}`);
    assert.equal(stored.options.access, 'public');
    assert.equal(stored.options.token, 'vercel_blob_rw_test_secret');
    assert.equal(stored.options.contentType, 'image/webp');
    assert.equal(stored.options.addRandomSuffix, false);

    const res = await call('GET', `/${photo.small}`);
    assert.equal(res.statusCode, 200);
    assert.match(res.headers['content-type'], /^image\/webp/);
    assert.match(res.headers['cache-control'], /immutable/);
    assert.deepEqual(res.rawPayload, store.files.get(`uploads/${names[0]}`));
    assert.equal((await sharp(res.rawPayload).metadata()).width, 480);
  });

  test('it hands out only photos by the names the server makes, and says 404 for anything else', async () => {
    store.files.set('uploads/notes.txt', Buffer.from('private'));
    for (const name of ['notes.txt', '..%2Fnotes.txt', '00000000-0000-4000-8000-000000000000-480.webp', 'x-480.webp']) {
      const res = await call('GET', `/uploads/${name}`);
      assert.equal(res.statusCode, 404, name);
      assert.doesNotMatch(res.body, /private/);
    }
  });

  test('deleting a photo removes it from the store, and a store that cannot be reached does not fail the deletion', async () => {
    const product = await uploadPhoto(admin, jerseys[1].id);
    const photo = product.images.at(-1);
    const small = `uploads/${photo.small.replace(/^uploads\//, '')}`;
    assert.ok(store.files.has(small));
    const gone = await admin('DELETE', `/products/${jerseys[1].id}/images/${photo.id}`);
    assert.equal(gone.statusCode, 200, gone.body);
    assert.ok(!store.files.has(small));

    const other = await uploadPhoto(admin, jerseys[1].id);
    store.blob.del = async () => {
      throw new Error('the store is unreachable');
    };
    const again = await admin('DELETE', `/products/${jerseys[1].id}/images/${other.images.at(-1).id}`);
    assert.equal(again.statusCode, 200, 'the product was changed, so the answer is a success');
  });

  test('if the store refuses a photo, nothing half-saved is left and the upload fails plainly', async () => {
    const failing = fakeBlob();
    let puts = 0;
    const put = failing.blob.put;
    failing.blob.put = async (...args) => {
      if (++puts === 2) throw new Error('second photo refused');
      return put(...args);
    };
    const other = await buildApp({ db, env: { ...baseEnv(), storage: blobStorage('tok', { blob: failing.blob, fetch: failing.fetch }) }, logger: false });
    const { headers, payload } = multipart(await jpeg());
    const res = await asAdmin(caller(other), shop.cookie)('POST', `/products/${jerseys[2].id}/images`, undefined, { headers, payload });
    assert.equal(res.statusCode, 500);
    assert.doesNotMatch(res.body, /refused|blob/i);
    assert.equal(failing.files.size, 0, 'the first size was removed again');
    await other.close();
  });
});

describe('the shop on Vercel without a Blob store', () => {
  let app, call, admin;
  before(async () => {
    app = await buildApp({ db, env: { ...baseEnv(), vercel: true }, logger: false });
    call = caller(app);
    admin = asAdmin(call, shop.cookie);
  });
  after(() => app?.close());

  test('the shop still works, and an upload says what is missing', async () => {
    assert.equal((await call('GET', '/api/health')).statusCode, 200);
    const { headers, payload } = multipart(await jpeg());
    const res = await admin('POST', `/products/${jerseys[3].id}/images`, undefined, { headers, payload });
    assert.equal(res.statusCode, 503);
    assert.equal(res.json().error, 'PHOTOS_UNAVAILABLE');
    assert.match(res.json().message, /Blob store/);
  });

  test('Vercel serves the pages and assets, so the app answers only what needs it', async () => {
    for (const url of ['/', '/shop.html', '/product.html', '/cart.html', '/assets/css/main.css', '/assets/js/core.js']) {
      assert.equal((await call('GET', url)).statusCode, 404, url);
    }
    const data = await call('GET', '/assets/js/data.js');
    assert.equal(data.statusCode, 200);
    assert.match(data.headers['content-type'], /javascript/);
    const checkout = await call('GET', '/checkout.html');
    assert.equal(checkout.statusCode, 200);
    assert.match(checkout.body, /data-page="checkout"/);
    assert.equal((await call('GET', '/admin/')).statusCode, 200);
    const missing = await call('GET', '/no-such-page.html');
    assert.equal(missing.statusCode, 404);
    assert.match(missing.body, /<base href="\/">/);
  });
});

describe('which storage is used', () => {
  test('Blob when its token is set, a folder on a normal host, none on Vercel without a token', () => {
    assert.equal(chooseStorage({ blobToken: 'vercel_blob_rw_a_b', uploadDir }).kind, 'blob');
    assert.equal(chooseStorage({ blobToken: 'vercel_blob_rw_a_b', vercel: true }).kind, 'blob');
    assert.equal(chooseStorage({ uploadDir }).kind, 'disk');
    assert.equal(chooseStorage({ vercel: true, uploadDir }), missingStorage);
    const custom = diskStorage(uploadDir);
    assert.equal(chooseStorage({ storage: custom }), custom);
  });
});

describe('request counters shared through the database', () => {
  const track = (call, ip) => call('POST', '/api/orders/track', { body: { orderNumber: 'JO-0', phone: '9876543210' }, ip });
  let apps;
  before(async () => {
    await db.query('DELETE FROM rate_limits');
    apps = await Promise.all([1, 2].map(() => buildApp({ db, env: { ...baseEnv(), sharedRateLimits: true }, logger: false })));
  });
  after(() => Promise.all(apps.map((a) => a.close())));

  test('two copies of the app count one visitor together, so the limit holds however requests are spread', async () => {
    const [first, second] = apps.map(caller);
    const ip = '203.0.113.9';
    for (let i = 0; i < 15; i++) assert.notEqual((await track(i % 2 ? first : second, ip)).statusCode, 429, `request ${i + 1}`);
    const blocked = await track(first, ip);
    assert.equal(blocked.statusCode, 429);
    assert.equal(blocked.json().error, 'RATE_LIMITED');
    assert.equal((await track(second, ip)).statusCode, 429, 'the other copy refuses them too');
    assert.notEqual((await track(second, '203.0.113.10')).statusCode, 429, 'another visitor is not affected');
  });

  test('without the shared counters each copy counts alone (the setting that is only for one copy)', async () => {
    const local = await Promise.all([1, 2].map(() => buildApp({ db, env: baseEnv(), logger: false })));
    const [first, second] = local.map(caller);
    for (let i = 0; i < 16; i++) assert.notEqual((await track(i % 2 ? first : second, '203.0.113.50')).statusCode, 429);
    await Promise.all(local.map((a) => a.close()));
  });

  test('no address is kept: the table holds only hashes', async () => {
    const { rows } = await db.query('SELECT key FROM rate_limits');
    assert.ok(rows.length >= 2);
    for (const { key } of rows) assert.match(key, /^[0-9a-f]{64}$/);
  });

  test('a window ends and starts again, each route counts on its own, and parallel requests are all counted', async () => {
    const Store = createRateStore(db);
    const store = new Store({ routeInfo: { method: 'POST', url: '/x' } });
    const incr = (s, key, window) => new Promise((resolve, reject) => s.incr(key, (err, value) => (err ? reject(err) : resolve(value)), window));
    assert.equal((await incr(store, 'k', 150)).current, 1);
    const second = await incr(store, 'k', 150);
    assert.equal(second.current, 2);
    assert.ok(second.ttl > 0 && second.ttl <= 150);
    assert.equal((await incr(store.child({ routeInfo: { method: 'GET', url: '/y' } }), 'k', 150)).current, 1, 'another route');
    await sleep(200);
    assert.equal((await incr(store, 'k', 150)).current, 1, 'a new window');
    const counts = await Promise.all(Array.from({ length: 20 }, () => incr(store, 'busy', 5000)));
    assert.deepEqual(counts.map((c) => c.current).sort((a, b) => a - b), Array.from({ length: 20 }, (_, i) => i + 1));
  });

  test('a database error is passed on to the rate limiter, not thrown', async () => {
    const Store = createRateStore({ query: async () => Promise.reject(new Error('down')) });
    const store = new Store({});
    const error = await new Promise((resolve) => store.incr('k', (err) => resolve(err), 1000));
    assert.equal(error.message, 'down');
  });

  test('the website’s own database login may use the counters, and its slow statements are cut off', async () => {
    const role = 'jerseyorbit_vercel_test';
    const password = 'role-password-for-tests-only';
    await setUpAppRole(db, { role, password });
    const url = new URL(TEST_URL);
    url.username = role;
    url.password = password;
    const appDb = createDb(url.toString());
    try {
      const Store = createRateStore(appDb);
      const value = await new Promise((resolve, reject) => new Store({ routeInfo: { method: 'GET', url: '/z' } }).incr('k', (e, v) => (e ? reject(e) : resolve(v)), 1000));
      assert.equal(value.current, 1);
      assert.deepEqual((await db.query('SELECT rolconfig FROM pg_roles WHERE rolname = $1', [role])).rows[0].rolconfig, ['statement_timeout=15s']);
    } finally {
      await appDb.close();
      await db.query(`DROP OWNED BY ${role}`);
      await db.query(`DROP ROLE ${role}`);
    }
  });
});

describe('settings Vercel gives', () => {
  test('on Vercel the visitor’s address is trusted from x-forwarded-for, the counters move to the database, and Blob is used', () => {
    const live = loadEnv({ ...SETTINGS, VERCEL: '1', BLOB_READ_WRITE_TOKEN: ' vercel_blob_rw_abc_def ' });
    assert.equal(live.vercel, true);
    assert.equal(live.trustProxy, true);
    assert.equal(live.sharedRateLimits, true);
    assert.equal(live.blobToken, 'vercel_blob_rw_abc_def');
  });

  test('anywhere else nothing changes: no trusted proxy unless listed, counters in memory, photos on disk', () => {
    const other = loadEnv(SETTINGS);
    assert.deepEqual([other.vercel, other.trustProxy, other.sharedRateLimits, other.blobToken], [false, false, false, null]);
    assert.equal(loadEnv({ ...SETTINGS, TRUST_PROXY: 'loopback' }).trustProxy, 'loopback');
    assert.equal(loadEnv({ ...SETTINGS, RATE_LIMIT_STORE: 'database' }).sharedRateLimits, true);
    // a hop count is still refused, on Vercel too
    assert.throws(() => loadEnv({ ...SETTINGS, VERCEL: '1', TRUST_PROXY: '1' }), /TRUST_PROXY/);
  });

  test('the website’s own login (APP_DATABASE_URL) is used when given, and the direct address is the owner’s', () => {
    const neon = {
      DATABASE_URL: 'postgres://owner:pw-one@db.example-pooler.test/db',
      DATABASE_URL_UNPOOLED: 'postgres://owner:pw-one@db.example/db',
    };
    assert.equal(loadEnv(neon).databaseUrl, neon.DATABASE_URL);
    assert.equal(loadEnv(neon).ownerUrl, neon.DATABASE_URL_UNPOOLED);
    const app = loadEnv({ ...neon, APP_DATABASE_URL: 'postgres://jerseyorbit_app:pw-two@db.example-pooler.test/db' });
    assert.equal(app.databaseUrl, 'postgres://jerseyorbit_app:pw-two@db.example-pooler.test/db');
    assert.equal(app.ownerUrl, neon.DATABASE_URL_UNPOOLED);
    assert.equal(loadEnv({ ...neon, DATABASE_OWNER_URL: 'postgres://owner:pw-three@db.example/db' }).ownerUrl, 'postgres://owner:pw-three@db.example/db');
    assert.equal(loadEnv({ APP_DATABASE_URL: 'postgres://a:b@db.example/db' }).databaseUrl, 'postgres://a:b@db.example/db');
    assert.throws(() => loadEnv({}), /DATABASE_URL/);
  });

  test('a connection pooler is not sent a statement timeout it would refuse', async () => {
    const pooled = createDb('postgres://u:p@db.example-pooler.test/db');
    const direct = createDb('postgres://u:p@db.example/db', { max: 5 });
    try {
      assert.equal(pooled.pool.options.statement_timeout, undefined);
      assert.equal(direct.pool.options.statement_timeout, 15000);
      assert.equal(pooled.pool.options.max, 10);
      assert.equal(direct.pool.options.max, 5);
    } finally {
      await pooled.close();
      await direct.close();
    }
  });
});

describe('the app as a Vercel function', () => {
  test('it starts once per copy, is given Vercel’s way to keep the function alive, and a failed start is tried again', async () => {
    let loads = 0;
    let builds = 0;
    const calls = [];
    const fakeApp = { ready: async () => {} };
    const options = {
      load: () => {
        loads++;
        return { databaseUrl: 'postgres://x.example/db' };
      },
      connect: (url, { max }) => {
        calls.push([url, max]);
        return { close() {} };
      },
      keepAlive: () => {},
    };
    // the first start fails: nothing is remembered
    await assert.rejects(startApp({ ...options, build: async () => Promise.reject(new Error('no database')) }), /no database/);
    // then it works, and later requests share that one app
    const build = async ({ keepAlive }) => {
      builds++;
      assert.equal(keepAlive, options.keepAlive);
      return fakeApp;
    };
    const [a, b] = await Promise.all([startApp({ ...options, build }), startApp({ ...options, build })]);
    assert.equal(a, fakeApp);
    assert.equal(b, fakeApp);
    assert.equal(await startApp({ ...options, build }), fakeApp);
    assert.equal(builds, 1);
    assert.equal(loads, 2, 'one failed start and one that worked');
    assert.deepEqual(calls.at(-1), ['postgres://x.example/db', 5]);
  });

  test('a shop that cannot start answers 503 and tells the caller nothing about why', async () => {
    const saved = { ...process.env };
    // the previous test left a working app in place; a fresh module state is needed, so import the module again
    const fresh = await import(`../src/vercel.js?fresh=${Date.now()}`);
    delete process.env.DATABASE_URL;
    delete process.env.APP_DATABASE_URL;
    const written = [];
    const res = { setHeader: (k, v) => written.push([k, v]), end(body) { this.body = body; } };
    const originalError = console.error;
    console.error = () => {};
    try {
      await fresh.default({}, res);
    } finally {
      console.error = originalError;
      Object.assign(process.env, saved);
    }
    assert.equal(res.statusCode, 503);
    assert.deepEqual(JSON.parse(res.body).error, 'SERVER_ERROR');
    assert.doesNotMatch(res.body, /DATABASE|env/i);
    assert.ok(written.some(([k, v]) => k === 'cache-control' && v === 'no-store'));
    assert.ok(written.some(([k, v]) => k === 'x-shop-stage' && v === 'start'), 'the answer says which step failed');
    assert.equal(typeof handler, 'function');
  });

  test('order emails ask the host to wait for them, since Vercel may freeze the app after the answer', async () => {
    const kept = [];
    const mail = createOrderMail({
      db: { query: async () => ({ rows: [] }) },
      settings: { apiKey: 'xkeysib-test', fetch: async () => new Response('{}', { status: 201 }) },
      shopEmail: 'shop@example.com',
      log: { info() {}, error() {} },
      keepAlive: (promise) => kept.push(promise),
    });
    mail.placed('JO-1');
    mail.paid(7);
    assert.equal(kept.length, 2);
    assert.ok(kept.every((p) => typeof p.then === 'function'));
    await Promise.all(kept);
  });
});

describe('how Vercel loads code', () => {
  test('the app loads and answers with require() of ES modules switched off, as in Vercel’s runtime', async () => {
    const script = path.join(ROOT, 'server', 'test', 'scripts', 'load-like-vercel.mjs');
    const run = promisify(execFile)(process.execPath, ['--no-experimental-require-module', script], { cwd: path.join(ROOT, 'server'), env: { PATH: process.env.PATH } });
    const { stdout } = await run.catch((err) => assert.fail(`it could not load: ${String(err.stderr || err.message).slice(0, 600)}`));
    assert.match(stdout, /loaded like vercel: ok/);
  });
});
