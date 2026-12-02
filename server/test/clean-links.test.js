/* The shop's addresses: /shop, /product/<name>, /policies/<name> and so on, with the old .html addresses still working. */
import { after, before, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import vm from 'node:vm';
import { buildApp } from '../src/app.js';
import { ROOT } from '../src/env.js';
import { caller, setUp } from './helpers.js';

let shop, live, call;
before(async () => {
  shop = await setUp();
  call = shop.call;
  live = caller(await buildApp({ db: shop.db, env: { production: false, trustProxy: false, uploadDir: shop.uploadDir, vercel: true }, logger: false }));
});
after(() => shop?.stop());

const read = (file) => fs.readFile(path.join(ROOT, file), 'utf8');
const PAGE_FILES = ['index', 'shop', 'product', 'cart', 'checkout', 'about', 'contact', 'faq', 'track', 'reviews', 'policies', '404'];

describe('the pages', () => {
  test('every page has <base href="/">, before anything that points to another file, so nested addresses find their files', async () => {
    for (const name of PAGE_FILES) {
      const html = await read(`${name}.html`);
      const base = html.indexOf('<base href="/">');
      assert.ok(base > 0, `${name}.html has no <base href="/">`);
      assert.equal(html.split('<base ').length - 1, 1, `${name}.html has more than one`);
      for (const tag of ['<link ', '<script ']) assert.ok(html.indexOf(tag) > base, `${name}.html: ${tag} comes before the base`);
    }
  });

  test('the shop’s code makes clean addresses, and keeps no .html address of its own', async () => {
    for (const file of ['core', 'home', 'shop', 'product', 'ui', 'pages', 'config']) {
      const code = (await read(`assets/js/${file}.js`)).split('\n').filter((line) => !/^\s*(\/\/|\/\*|\*)/.test(line)).join('\n');
      assert.doesNotMatch(code, /(?:href|action)\s*[=:]\s*["'`]?[a-z]*\.html/, `${file}.js still links to a .html page`);
      assert.doesNotMatch(code, /\b(?:shop|product|cart|checkout|about|contact|faq|track|reviews|policies)\.html\b/, `${file}.js still names a .html page`);
    }
    const sandbox = { window: { addEventListener() {}, JO_DATA: { products: [], collections: {} } }, document: { baseURI: 'https://shop.example/' }, location: { href: 'https://shop.example/', pathname: '/', search: '' }, URL, localStorage: { getItem: () => null, setItem() {} }, setTimeout, clearTimeout };
    const context = vm.createContext(sandbox);
    for (const file of ['config', 'core']) vm.runInContext(await read(`assets/js/${file}.js`), context, { filename: file });
    const { JO } = sandbox.window;
    assert.equal(JO.url.product({ h: 'juventus-away-kit' }), 'product/juventus-away-kit');
    assert.equal(JO.url.product({ h: 'a b/c' }), 'product/a%20b%2Fc');
    assert.equal(JO.url.shop('new-drops'), 'shop/new-drops');
    assert.equal(JO.url.shop('all'), 'shop');
    assert.equal(JO.url.shop(), 'shop');
    // a link is worked out from the page's base, so it is right from /product/<name> too
    assert.equal(new URL(JO.url.product({ h: 'x' }), 'https://shop.example/').href, 'https://shop.example/product/x');
    assert.equal(JO.absUrl('product/x'), 'https://shop.example/product/x');
  });

  test('the in-page “skip to content” link stays on the page it is on', async () => {
    const ui = await read('assets/js/ui.js');
    assert.ok(ui.includes('href="${location.pathname}${location.search}#main"'), 'a bare #main would go to the home page under <base href="/">');
    assert.doesNotMatch(ui, /href="#/);
  });

  test('the pages read the name from the address, and still understand the old query forms', async () => {
    assert.match(await read('assets/js/product.js'), /\\\/product\\\/\(\[\^\/\]\+\)/);
    assert.match(await read('assets/js/product.js'), /get\('p'\)/);
    assert.match(await read('assets/js/shop.js'), /\\\/shop\\\/\(\[\^\/\]\+\)/);
    assert.match(await read('assets/js/shop.js'), /get\('c'\)/);
    assert.match(await read('assets/js/pages.js'), /\\\/policies\\\/\(\[\^\/\]\+\)/);
    assert.match(await read('assets/js/pages.js'), /get\('p'\)/);
  });
});

describe('the server’s addresses', () => {
  const html = async (res) => {
    assert.equal(res.statusCode, 200, `${res.statusCode} ${res.body.slice(0, 80)}`);
    assert.match(res.headers['content-type'], /text\/html/);
    return res.body;
  };

  test('each page answers at its clean address and at its old .html address', async () => {
    for (const name of PAGE_FILES.filter((n) => !['index', '404'].includes(n))) {
      assert.ok((await html(await call('GET', `/${name}`))).includes(`data-page="${name}"`) || name === 'shop' || name === 'product', name);
      await html(await call('GET', `/${name}.html`));
    }
    assert.ok((await html(await call('GET', '/'))).includes('data-page="home"'));
  });

  test('a product, a collection and a policy have an address with their name in it', async () => {
    assert.ok((await html(await call('GET', '/product/juventus-26-27-away-kit'))).includes('data-page="product"'));
    assert.ok((await html(await call('GET', '/shop/new-drops'))).includes('data-page="shop"'));
    for (const key of ['shipping', 'refund', 'privacy', 'terms']) assert.ok((await html(await call('GET', `/policies/${key}`))).includes('data-page="policies"'), key);
    // the old forms keep working, so links people saved or shared still open
    await html(await call('GET', '/product.html?p=juventus-26-27-away-kit'));
    await html(await call('GET', '/shop.html?c=new-drops'));
    await html(await call('GET', '/policies.html?p=privacy'));
  });

  test('nothing else becomes a page: other names and deeper paths are a 404', async () => {
    for (const url of ['/product', '/product/a/b', '/shop/a/b', '/policies/a/b', '/index', '/404', '/server', '/server/src/auth.js', '/specs', '/.env', '/package.json']) {
      const res = await call('GET', url);
      if (url === '/product') assert.equal(res.statusCode, 200, 'the page itself, which says it found no jersey');
      else assert.equal(res.statusCode, 404, `${url} gave ${res.statusCode}`);
    }
  });

  test('on Vercel only the checkout page is the app’s, at both addresses, and it gets the checkout rules', async () => {
    for (const url of ['/checkout', '/checkout.html']) {
      const res = await live('GET', url);
      assert.equal(res.statusCode, 200, url);
      assert.match(res.body, /data-page="checkout"/);
    }
    for (const url of ['/shop', '/cart', '/product/x', '/policies/privacy', '/about']) assert.equal((await live('GET', url)).statusCode, 404, `${url} is Vercel’s`);
  });
});
