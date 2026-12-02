/* Product web addresses: leftover file names are replaced, and an old address keeps opening its product. */
import { after, before, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import vm from 'node:vm';
import { ROOT } from '../src/env.js';
import { catalog, data, editBody, jerseys, setUp } from './helpers.js';

let shop, db, admin;
before(async () => {
  shop = await setUp();
  ({ db, admin } = shop);
});
after(() => shop?.stop());

const handleOf = async (id) => (await db.query('SELECT handle FROM products WHERE id = $1', [id])).rows[0].handle;
const olds = async () => Object.fromEntries((await db.query('SELECT handle, product_id FROM product_old_addresses')).rows.map((r) => [r.handle, r.product_id]));

describe('replacing leftover file names (migration 007)', () => {
  // the rename step of the migration, run again on rows set up like the real ones
  const rename = async () => {
    const sql = await fs.readFile(path.join(ROOT, 'server', 'migrations', '007_clean_addresses.sql'), 'utf8');
    await db.query(sql.match(/DO \$\$[\s\S]*END \$\$;/)[0]);
  };
  let a, b, c, d, untouched;
  before(async () => {
    [a, b, c, d, untouched] = jerseys.slice(10, 15);
    await db.query('UPDATE products SET handle = $2, title = $3 WHERE id = $1', [a.id, 'untitled-oct5_14-45-31', 'Argentina Messi Farewell Jersey']);
    await db.query('UPDATE products SET handle = $2, title = $3 WHERE id = $1', [b.id, 'untitled-nov1_14-46-56', 'Argentina Messi Farewell Jersey']);
    await db.query('UPDATE products SET handle = $2, title = $3 WHERE id = $1', [c.id, 'untitled-apr3_09-12', '!!!']);
    await db.query('UPDATE products SET handle = $2 WHERE id = $1', [d.id, 'argentina-messi-farewell-jersey']);
  });

  test('each gets an address made from its name, the same way a new product does, and never one that is taken', async () => {
    const before = await handleOf(untouched.id);
    await rename();
    // they are done in the order of their numbers, so the lower number gets the first free address
    const [first, second] = [a, b].sort((x, y) => x.id - y.id);
    assert.equal(await handleOf(first.id), 'argentina-messi-farewell-jersey-2', 'the plain address belongs to another product');
    assert.equal(await handleOf(second.id), 'argentina-messi-farewell-jersey-3');
    assert.equal(await handleOf(c.id), 'jersey', 'a name with no letters falls back to “jersey”');
    assert.equal(await handleOf(d.id), 'argentina-messi-farewell-jersey', 'a product that already had a good address keeps it');
    assert.equal(await handleOf(untouched.id), before);
    assert.equal((await db.query("SELECT count(*) AS n FROM products WHERE handle ~ '^untitled'")).rows[0].n, 0);
  });

  test('the old addresses are kept, pointing at the same products, and running it again changes nothing', async () => {
    assert.deepEqual(await olds(), { 'untitled-oct5_14-45-31': a.id, 'untitled-nov1_14-46-56': b.id, 'untitled-apr3_09-12': c.id });
    const handles = (await db.query('SELECT id, handle FROM products ORDER BY id')).rows;
    await rename();
    assert.deepEqual((await db.query('SELECT id, handle FROM products ORDER BY id')).rows, handles);
    assert.equal(Object.keys(await olds()).length, 3);
  });

  test('the shop is sent the old addresses with the current ones, and they are the only extra', async () => {
    const feed = await catalog(shop.call);
    assert.deepEqual(feed.redirects, {
      'untitled-apr3_09-12': 'jersey',
      'untitled-nov1_14-46-56': await handleOf(b.id),
      'untitled-oct5_14-45-31': await handleOf(a.id),
    });
    assert.ok(feed.products.some((p) => p.h === 'argentina-messi-farewell-jersey-2'));
    assert.ok(!feed.products.some((p) => /^untitled/.test(p.h)), 'the old address is no longer a product');
  });
});

describe('changing an address in the admin panel', () => {
  const [p, other] = jerseys.slice(20, 22);
  const fresh = async (id) => (await admin('GET', `/products/${id}`)).json();
  const rename = async (id, handle) => {
    const current = await fresh(id);
    return admin('PUT', `/products/${id}`, { ...editBody(current), handle });
  };

  test('the old address is kept and forwarded to the new one', async () => {
    const before = await handleOf(p.id);
    const res = await rename(p.id, 'my-new-address');
    assert.equal(res.statusCode, 200, res.body);
    assert.equal(await handleOf(p.id), 'my-new-address');
    assert.equal((await olds())[before], p.id);
    assert.equal((await catalog(shop.call)).redirects[before], 'my-new-address');
  });

  test('changing it again keeps every earlier address, so no link breaks', async () => {
    const first = Object.keys(await olds()).find((h) => !/untitled/.test(h) && h !== 'jersey');
    assert.equal((await rename(p.id, 'second-address')).statusCode, 200);
    const forwards = (await catalog(shop.call)).redirects;
    assert.equal(forwards[first], 'second-address');
    assert.equal(forwards['my-new-address'], 'second-address');
  });

  test('going back to an old address stops forwarding it (it is the address again)', async () => {
    assert.equal((await rename(p.id, 'my-new-address')).statusCode, 200);
    assert.ok(!('my-new-address' in (await olds())));
    assert.equal((await catalog(shop.call)).redirects['second-address'], 'my-new-address');
  });

  test('an address that is taken, or not made of lower-case words, is refused and nothing is kept', async () => {
    const mine = await handleOf(p.id);
    const before = await olds();
    const taken = await rename(p.id, await handleOf(other.id));
    assert.equal(taken.statusCode, 400);
    assert.match(taken.json().message, /already uses that web address/);
    for (const bad of ['Has Capitals', 'has space', 'a'.repeat(151), '-leading', 'trailing-', 'slash/inside', '../x', 'a--', '']) {
      assert.equal((await rename(p.id, bad)).statusCode, 400, JSON.stringify(bad));
    }
    assert.equal(await handleOf(p.id), mine);
    assert.deepEqual(await olds(), before);
  });

  test('a product that is hidden sends no forwards, and deleting a product removes its old addresses', async () => {
    const hidden = jerseys[25];
    const old = await handleOf(hidden.id);
    assert.equal((await rename(hidden.id, 'hidden-product-new-address')).statusCode, 200);
    assert.ok((await catalog(shop.call)).redirects[old]);
    const current = await fresh(hidden.id);
    assert.equal((await admin('PUT', `/products/${hidden.id}`, { ...editBody(current), published: false })).statusCode, 200);
    assert.ok(!(old in ((await catalog(shop.call)).redirects || {})), 'a hidden product is not forwarded to');
    assert.equal((await admin('DELETE', `/products/${hidden.id}`)).statusCode, 200);
    assert.ok(!(old in (await olds())), 'the old address goes with the product');
  });
});

describe('opening a product by an old address, in the shop', () => {
  async function shopCode(DATA) {
    const sandbox = { window: { addEventListener() {}, JO_DATA: DATA }, document: { baseURI: 'https://shop.example/' }, location: { href: 'https://shop.example/', pathname: '/', search: '' }, URL, localStorage: { getItem: () => null, setItem() {} }, setTimeout, clearTimeout };
    const context = vm.createContext(sandbox);
    for (const file of ['config', 'core']) vm.runInContext(await fs.readFile(path.join(ROOT, 'assets', 'js', `${file}.js`), 'utf8'), context, { filename: file });
    return sandbox.window.JO;
  }
  const catalogOf = (...products) => ({ products: products.map((p, i) => ({ id: i + 1, t: p.h, p: 100, c: 0, a: true, v: [{ id: i + 1, s: 'M', a: true, p: 100, c: 0 }], i: [], d: [], ts: 1, o: i, k: ['all'], ...p })), collections: { all: products.length } });

  test('an old address finds the product, a current address wins, and odd names find nothing', async () => {
    const JO = await shopCode({ ...catalogOf({ h: 'new-name' }, { h: 'taken-now' }), redirects: { 'old-name': 'new-name', 'taken-now': 'new-name', constructor: 'new-name', toString: 'new-name' } });
    assert.equal(JO.byHandle('new-name').h, 'new-name');
    assert.equal(JO.byHandle('old-name').h, 'new-name');
    assert.equal(JO.byHandle('taken-now').h, 'taken-now', 'a product’s own address beats a forward');
    assert.equal(JO.byHandle('nothing-here'), undefined);
    for (const word of ['__proto__', 'hasOwnProperty', 'valueOf']) assert.equal(JO.byHandle(word), undefined, word);
    assert.equal(JO.byHandle('constructor').h, 'new-name', 'only because it was listed as a forward');
  });

  test('a shop with no forwards works as before', async () => {
    const JO = await shopCode(catalogOf({ h: 'only-one' }));
    assert.equal(JO.byHandle('only-one').h, 'only-one');
    assert.equal(JO.byHandle('constructor'), undefined);
  });
});

describe('the catalog the shop is made from', () => {
  test('no product has a leftover file name as its address, and every address is unique and well formed', () => {
    const handles = data.products.map((p) => p.h);
    assert.equal(new Set(handles).size, handles.length);
    for (const h of handles) assert.match(h, /^[a-z0-9]+([_-]+[a-z0-9]+)*$/, h);
    assert.deepEqual(handles.filter((h) => /^untitled[-_]/.test(h)), []);
  });
});
