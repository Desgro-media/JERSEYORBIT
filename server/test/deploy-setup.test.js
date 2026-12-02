/* Preparing the database during a Vercel build: nothing has to be run from a computer with a connection to it. */
import { after, before, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import path from 'node:path';
import { promisify } from 'node:util';
import { createDb } from '../src/db.js';
import { setUpDatabase, settingsProblem, shouldSetUp } from '../src/deploy-setup.js';
import { loadEnv, ROOT } from '../src/env.js';
import { TEST_URL, data, setUp } from './helpers.js';

const ROLE = 'jerseyorbit_deploy_test'; // not the real role name: roles are shared by every database on the server
const APP_PASSWORD = 'database-login-for-tests-only';
const OWNER_PASSWORD = 'first-owner-password-for-tests';

let shop, db;
before(async () => {
  shop = await setUp();
  db = shop.db;
});
after(async () => {
  if ((await db.query('SELECT 1 FROM pg_roles WHERE rolname = $1', [ROLE])).rowCount) {
    await db.query(`DROP OWNED BY ${ROLE}`);
    await db.query(`DROP ROLE ${ROLE}`);
  }
  await shop?.stop();
});

const emptyDatabase = () => db.query('DROP SCHEMA public CASCADE; CREATE SCHEMA public');
const run = async (extra = {}) => {
  const lines = [];
  await setUpDatabase({
    env: { DATABASE_URL: TEST_URL, NODE_ENV: 'test', APP_DB_PASSWORD: APP_PASSWORD, ADMIN_USERNAME: 'shopowner', ADMIN_PASSWORD: OWNER_PASSWORD, ...extra },
    appRole: ROLE,
    log: (line) => lines.push(line),
  });
  return lines.join('\n');
};

describe('which builds prepare the database', () => {
  test('production builds do; other builds only when asked; "off" never', () => {
    assert.equal(shouldSetUp({ VERCEL_ENV: 'production' }), true);
    assert.equal(shouldSetUp({ VERCEL_ENV: 'preview' }), false);
    assert.equal(shouldSetUp({ VERCEL_ENV: 'development' }), false);
    assert.equal(shouldSetUp({}), false);
    assert.equal(shouldSetUp({ VERCEL_ENV: 'preview', DATABASE_SETUP: 'always' }), true);
    assert.equal(shouldSetUp({ VERCEL_ENV: 'production', DATABASE_SETUP: ' OFF ' }), false);
  });
});

describe('preparing an empty database', () => {
  let log;
  before(async () => {
    await emptyDatabase();
    log = await run();
  });

  test('it creates the tables, fills the catalog and makes the first owner', async () => {
    const counts = (await db.query('SELECT (SELECT count(*) FROM schema_migrations) AS migrations, (SELECT count(*) FROM products) AS products, (SELECT count(*) FROM admins) AS admins')).rows[0];
    assert.ok(counts.migrations >= 5);
    assert.equal(counts.products, data.products.length);
    assert.deepEqual((await db.query('SELECT username, role FROM admins')).rows, [{ username: 'shopowner', role: 'owner' }]);
    assert.match(log, /Created the owner account “shopowner”/);
  });

  test('the website gets its own limited login, and the address for it is worked out from the password alone', async () => {
    const env = { DATABASE_URL: TEST_URL, APP_DB_PASSWORD: APP_PASSWORD, NODE_ENV: 'test' };
    const url = new URL(loadEnv(env).databaseUrl);
    assert.equal(url.username, 'jerseyorbit_app'); // the real role name, which is what the running website uses
    url.username = ROLE; // the test's own role, since roles are shared by every database on the server
    const appDb = createDb(url.toString());
    try {
      assert.equal((await appDb.query('SELECT count(*) AS n FROM products')).rows[0].n, data.products.length);
      await assert.rejects(appDb.query("INSERT INTO admins (username, password_hash, role) VALUES ('intruder', 'x', 'owner')"), { code: '42501' });
      await assert.rejects(appDb.query('DELETE FROM orders'), { code: '42501' });
    } finally {
      await appDb.close();
    }
  });

  test('nothing it says contains a password', () => {
    for (const secret of [APP_PASSWORD, OWNER_PASSWORD]) assert.ok(!log.includes(secret));
  });

  test('running it again changes nothing: no products re-added, and the owner’s password is not reset', async () => {
    const before = (await db.query('SELECT id, password_hash FROM admins')).rows;
    const products = (await db.query('SELECT count(*) AS n FROM products')).rows[0].n;
    const again = await run({ ADMIN_PASSWORD: 'a-different-password-entirely' });
    assert.match(again, /Admin accounts: already set up/);
    assert.doesNotMatch(again, /Catalog: added/);
    assert.deepEqual((await db.query('SELECT id, password_hash FROM admins')).rows, before);
    assert.equal((await db.query('SELECT count(*) AS n FROM products')).rows[0].n, products);
  });

  test('a product the owner deleted does not come back on the next deploy', async () => {
    const gone = data.products[0].id;
    await db.query('INSERT INTO retired_products (id, handle) VALUES ($1, $2) ON CONFLICT DO NOTHING', [gone, data.products[0].h]);
    await db.query('DELETE FROM products WHERE id = $1', [gone]);
    await run();
    assert.equal((await db.query('SELECT 1 FROM products WHERE id = $1', [gone])).rowCount, 0);
  });
});

describe('when the settings are missing or wrong', () => {
  test('without an owner name and password it says so, and the shop is still prepared', async () => {
    await emptyDatabase();
    const log = await run({ ADMIN_USERNAME: '', ADMIN_PASSWORD: '', APP_DB_PASSWORD: '' });
    assert.equal((await db.query('SELECT count(*) AS n FROM admins')).rows[0].n, 0);
    assert.match(log, /no admin account yet/);
    assert.match(log, /APP_DB_PASSWORD is not set/);
    assert.ok((await db.query('SELECT count(*) AS n FROM products')).rows[0].n > 0);
  });

  test('the first owner may be an email address', async () => {
    await emptyDatabase();
    const log = await run({ ADMIN_USERNAME: ' Boss@Shop.Example.com ' });
    assert.deepEqual((await db.query('SELECT username, role FROM admins')).rows, [{ username: 'boss@shop.example.com', role: 'owner' }]);
    assert.match(log, /Created the owner account “boss@shop.example.com”/);
  });

  test('a weak first password does not stop the deploy, and is not repeated in the log', async () => {
    await emptyDatabase();
    const log = await run({ ADMIN_PASSWORD: 'weakpw1' });
    assert.equal((await db.query('SELECT count(*) AS n FROM admins')).rows[0].n, 0);
    assert.match(log, /The admin account was not changed/);
    assert.ok(!log.includes('weakpw1'));
  });

  test('a database login password that is too short stops the build, before anything is given to the website', async () => {
    await emptyDatabase();
    assert.throws(() => loadEnv({ DATABASE_URL: TEST_URL, APP_DB_PASSWORD: 'too-short' }), /APP_DB_PASSWORD/);
    await assert.rejects(run({ APP_DB_PASSWORD: 'too-short' }), /APP_DB_PASSWORD/);
  });
});

describe('the database address, however the host names it', () => {
  test('Neon’s own variable names work, and the direct address is the one for database changes', () => {
    const pooled = 'postgres://owner:pw-one@db.example-pooler.test/db?sslmode=require';
    const direct = 'postgres://owner:pw-one@db.example/db?sslmode=require';
    const env = loadEnv({ POSTGRES_URL: pooled, POSTGRES_URL_NON_POOLING: direct });
    assert.equal(env.databaseUrl, pooled);
    assert.equal(env.ownerUrl, direct);
  });

  test('the login made from APP_DB_PASSWORD keeps the host and options, and encodes the password', () => {
    const pooled = 'postgres://owner:pw-one@db.example-pooler.test/db?sslmode=require';
    const password = 'p@ss/word:with#odd?chars-and-more';
    const url = new URL(loadEnv({ DATABASE_URL: pooled, APP_DB_PASSWORD: password }).databaseUrl);
    assert.equal(url.hostname, 'db.example-pooler.test');
    assert.equal(url.search, '?sslmode=require');
    assert.equal(url.username, 'jerseyorbit_app');
    assert.equal(decodeURIComponent(url.password), password);
    // a whole address, if given, wins
    assert.equal(loadEnv({ DATABASE_URL: pooled, APP_DB_PASSWORD: password, APP_DATABASE_URL: 'postgres://me:pw@db.example/db' }).databaseUrl, 'postgres://me:pw@db.example/db');
    // the owner's own address is untouched
    assert.equal(loadEnv({ DATABASE_URL: pooled, APP_DB_PASSWORD: password }).ownerUrl, pooled);
  });
});

describe('getting back in, or changing the username, from the project settings', () => {
  const hashes = async () => Object.fromEntries((await db.query('SELECT username, password_hash FROM admins')).rows.map((r) => [r.username, r.password_hash]));
  const NEW_PASSWORD = 'a-brand-new-password-for-tests';

  before(async () => {
    await emptyDatabase();
    await run(); // the owner “shopowner”, as set up on the first deploy
  });

  test('changing the variables does nothing on its own: they only create the first account', async () => {
    const before = await hashes();
    const log = await run({ ADMIN_PASSWORD: NEW_PASSWORD });
    assert.match(log, /already set up, nothing changed/);
    assert.deepEqual(await hashes(), before);
  });

  test('with ADMIN_RESET=yes a forgotten password is replaced, and the owner is signed out everywhere', async () => {
    const before = await hashes();
    await db.query("INSERT INTO admin_sessions (admin_id, token_hash, expires_at) SELECT id, 'a-session', now() + interval '1 hour' FROM admins WHERE username = 'shopowner'");
    const log = await run({ ADMIN_RESET: 'yes', ADMIN_PASSWORD: NEW_PASSWORD });
    assert.match(log, /Reset the password of the owner account “shopowner”/);
    assert.match(log, /remove ADMIN_USERNAME, ADMIN_PASSWORD, ADMIN_RESET and ADMIN_ROLE/);
    assert.notEqual((await hashes()).shopowner, before.shopowner);
    assert.equal((await db.query('SELECT count(*) AS n FROM admin_sessions')).rows[0].n, 0);
    assert.ok(!log.includes(NEW_PASSWORD));
  });

  test('a deploy that repeats the same reset changes nothing, so it does not sign the owner out each time', async () => {
    const before = await hashes();
    const log = await run({ ADMIN_RESET: 'yes', ADMIN_PASSWORD: NEW_PASSWORD });
    assert.match(log, /already has this password, so nothing was changed/);
    assert.deepEqual(await hashes(), before);
  });

  test('a new owner can be made and the old account removed, in one deploy', async () => {
    const log = await run({ ADMIN_RESET: 'yes', ADMIN_USERNAME: 'boss@shop.example.com', ADMIN_ROLE: 'owner', ADMIN_REMOVE: 'shopowner' });
    assert.match(log, /Created the owner account “boss@shop.example.com”/);
    assert.match(log, /Removed the owner account “shopowner”/);
    assert.deepEqual((await db.query('SELECT username, role FROM admins')).rows, [{ username: 'boss@shop.example.com', role: 'owner' }]);
  });

  test('the shop is never left without an owner, and ADMIN_REMOVE alone does nothing', async () => {
    const log = await run({ ADMIN_RESET: 'yes', ADMIN_USERNAME: '', ADMIN_PASSWORD: '', ADMIN_REMOVE: 'boss@shop.example.com' });
    assert.match(log, /The account was not removed: The shop needs at least one owner/);
    assert.equal((await db.query('SELECT count(*) AS n FROM admins')).rows[0].n, 1);
    const quiet = await run({ ADMIN_REMOVE: 'boss@shop.example.com' });
    assert.doesNotMatch(quiet, /Removed|not removed/);
    assert.equal((await db.query('SELECT count(*) AS n FROM admins')).rows[0].n, 1);
  });

  test('a weak new password is refused with a reason, and the old password still works', async () => {
    const before = await hashes();
    const log = await run({ ADMIN_RESET: 'yes', ADMIN_USERNAME: 'boss@shop.example.com', ADMIN_PASSWORD: 'weakpw2' });
    assert.match(log, /The admin account was not changed/);
    assert.ok(!log.includes('weakpw2'));
    assert.deepEqual(await hashes(), before);
  });
});

describe('a wrong setting stops the build, and says which one', () => {
  const live = { DATABASE_URL: 'postgres://shop:a-real-password@db.example/shop', NODE_ENV: 'production' };

  test('settingsProblem names the setting, and is null when all is well', () => {
    assert.equal(settingsProblem(live), null);
    assert.match(settingsProblem({ ...live, RAZORPAY_KEY_ID: '"rzp_test_abcdefghijklmn"', RAZORPAY_KEY_SECRET: 'secret' }), /RAZORPAY_KEY_ID should be only the key id/);
    assert.match(settingsProblem({ ...live, RAZORPAY_KEY_ID: 'rzp_test_abcdefghijklmn' }), /Set both RAZORPAY_KEY_ID and RAZORPAY_KEY_SECRET/);
    assert.match(settingsProblem({ NODE_ENV: 'production' }), /DATABASE_URL is not set/);
    assert.equal(settingsProblem({ ...live, RAZORPAY_KEY_ID: 'rzp_test_abcdefghijklmn', RAZORPAY_KEY_SECRET: 'x'.repeat(24) }), null);
  });

  test('the real build script stops with that message, and does not blame the database or touch it', async () => {
    const script = path.join(ROOT, 'tools', 'vercel-build.mjs');
    const env = { PATH: process.env.PATH, ...live, VERCEL_ENV: 'production', RAZORPAY_KEY_ID: 'not-a-key', RAZORPAY_KEY_SECRET: 'x'.repeat(24) };
    const failed = await promisify(execFile)(process.execPath, [script], { env, cwd: ROOT }).then(() => null, (err) => err);
    assert.ok(failed, 'the build must fail');
    assert.equal(failed.code, 1);
    assert.match(failed.stderr, /A setting in the Vercel project is not valid: RAZORPAY_KEY_ID/);
    assert.match(failed.stderr, /Nothing was deployed, so the live site is unchanged/);
    assert.doesNotMatch(failed.stderr + failed.stdout, /database could not be prepared|Preparing the database/);
    assert.ok(!(failed.stderr + failed.stdout).includes('x'.repeat(24)), 'no secret is printed');
  });
});
