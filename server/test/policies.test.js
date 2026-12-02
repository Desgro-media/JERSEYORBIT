/* The shop's policies: the text format, the original texts, and the admin panel's editing of them. */
import { after, before, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import vm from 'node:vm';
import { upsertAdmin } from '../src/auth.js';
import { ROOT } from '../src/env.js';
import { MAX_POLICY_CHARS, POLICY_KEYS, tidyPolicyText } from '../src/policies.js';
import { policyDefaults } from '../src/storefront-data.js';
import { PASSWORD, asAdmin, catalogScript, setUp, signIn, shop as shopConfig } from './helpers.js';

const ASSETS = path.join(ROOT, 'assets', 'js');

/* The shop's own text code, run as the browser runs it. `document` is a stand-in that records what is built. */
async function textCode() {
  const sandbox = { window: {} };
  vm.runInNewContext(await fs.readFile(path.join(ASSETS, 'policy-text.js'), 'utf8'), sandbox, { filename: 'policy-text.js', timeout: 1000 });
  return sandbox.window.JO_POLICY_TEXT;
}
function fakeDocument() {
  const node = (tag) => ({ tag, children: [], attrs: {}, textContent: '', appendChild(child) { this.children.push(child); return child; }, setAttribute(k, v) { this.attrs[k] = v; } });
  return { createElement: node, createDocumentFragment: () => node('#fragment'), createTextNode: (text) => ({ tag: '#text', text }) };
}
/** what the page would show, as nested { tag, text, attrs } */
const shown = (n) => (n.tag === '#text' ? n.text : { tag: n.tag, ...(n.textContent && { text: n.textContent }), ...(Object.keys(n.attrs || {}).length && { attrs: n.attrs }), ...(n.children?.length && { children: n.children.map(shown) }) });

let JO_TEXT, shopUnderTest, db, call, admin, staff, ownerCookie;
before(async () => {
  JO_TEXT = await textCode();
  shopUnderTest = await setUp();
  ({ db, call, admin } = shopUnderTest);
  ownerCookie = shopUnderTest.cookie;
  await upsertAdmin(db, 'helper', PASSWORD, 'staff');
  staff = asAdmin(call, await signIn(call, 'helper'));
});
after(() => shopUnderTest?.stop());

describe('the text format', () => {
  test('headings, paragraphs with line breaks, lists, bold and links', () => {
    const blocks = JO_TEXT.parse('Intro **bold** words\nsecond line\n\n## A heading\n- one\n- two with [a link](https://example.com)\n\nLast');
    assert.deepEqual(JSON.parse(JSON.stringify(blocks.map((b) => b.type))), ['p', 'h', 'ul', 'p']);
    assert.equal(blocks[0].lines.length, 2, 'a new line inside a paragraph is kept');
    assert.deepEqual(JSON.parse(JSON.stringify(blocks[0].lines[0])), [{ text: 'Intro ' }, { text: 'bold', bold: true }, { text: ' words' }]);
    assert.equal(blocks[2].items.length, 2);
    assert.deepEqual(JSON.parse(JSON.stringify(blocks[2].items[1].at(-1))), { text: 'a link', href: 'https://example.com' });
  });

  test('Windows line endings and empty input are fine', () => {
    assert.equal(JO_TEXT.parse('a\r\n\r\nb').length, 2);
    for (const nothing of ['', '   \n  ', null, undefined]) assert.deepEqual(JSON.parse(JSON.stringify(JO_TEXT.parse(nothing))), []);
  });

  test('links are made only for https, mailto, tel and the shop’s own pages; anything else stays as typed', () => {
    const pieces = (href) => JSON.parse(JSON.stringify(JO_TEXT.parse(`[x](${href})`)[0].lines[0]));
    for (const ok of ['https://example.com/a?b=1', 'mailto:jerseyorbit@gmail.com', 'tel:+918943478770', 'track', 'track.html', 'policies/privacy', 'policies.html?p=privacy', 'product/juventus-away-kit', 'faq#shipping', 'faq.html#shipping']) assert.equal(pieces(ok)[0].href, ok, ok);
    for (const bad of ['javascript:alert(1)', 'JaVaScRiPt:alert(1)', 'data:text/html,hi', 'http://example.com', '//evil.example', 'vbscript:x', 'file:///etc/passwd', '/admin/', '../x.html', 'a.html/../../b', 'policies/..', 'a/b/c', 'policies//privacy']) {
      const out = pieces(bad);
      assert.ok(!out.some((piece) => piece.href), `${bad} must not become a link`);
      assert.equal(out.map((piece) => piece.text).join(''), `[x](${bad})`, 'and it is shown as it was typed');
    }
  });

  test('nothing typed can become HTML: it is only ever added as text', () => {
    const attack = '## <img src=x onerror=alert(1)>\n<script>alert(1)</script> **<b>x</b>** [<i>y</i>](https://example.com)\n- <a href="javascript:alert(1)">z</a>';
    const out = shown(JO_TEXT.render(attack, fakeDocument()));
    const everyTag = [];
    (function walk(n) {
      if (typeof n === 'string') return;
      everyTag.push(n.tag);
      (n.children || []).forEach(walk);
    })(out);
    assert.deepEqual([...new Set(everyTag)].sort(), ['#fragment', '#text', 'a', 'b', 'br', 'h3', 'li', 'p', 'ul'].filter((t) => everyTag.includes(t)));
    assert.ok(!everyTag.some((t) => ['script', 'img', 'i', 'iframe'].includes(t)));
    const flat = JSON.stringify(out);
    assert.ok(flat.includes('<img src=x onerror=alert(1)>'), 'shown as plain words');
    assert.ok(flat.includes('<script>alert(1)</script>'));
  });

  test('links to other sites open in a new tab, safely; shop pages open in the same tab', () => {
    const [p] = shown(JO_TEXT.render('[out](https://example.com) [in](track.html) [mail](mailto:a@b.co)', fakeDocument())).children;
    const links = p.children.filter((c) => c.tag === 'a');
    assert.deepEqual(links[0].attrs, { href: 'https://example.com', target: '_blank', rel: 'noopener' });
    assert.deepEqual(links[1].attrs, { href: 'track.html' });
    assert.deepEqual(links[2].attrs, { href: 'mailto:a@b.co' });
  });
});

describe('the original texts', () => {
  const defaults = policyDefaults();

  test('there are four, each with a title, a date and text', () => {
    assert.deepEqual(Object.keys(defaults).sort(), [...POLICY_KEYS].sort());
    for (const key of POLICY_KEYS) {
      assert.ok(defaults[key].title && /^\d{4}-\d{2}-\d{2}$/.test(defaults[key].updated), key);
      assert.ok(defaults[key].text.length > 500 && defaults[key].text.length < MAX_POLICY_CHARS, `${key}: ${defaults[key].text.length}`);
    }
    assert.deepEqual(POLICY_KEYS.map((k) => defaults[k].title), ['Shipping Policy', 'Return & Refund Policy', 'Privacy Policy', 'Terms of Service']);
  });

  test('the shipping text agrees with the shop’s settings: fee, free-shipping offer and delivery days', () => {
    const text = defaults.shipping.text;
    const { shippingFee, freeShippingJerseys, shipping, contact } = shopConfig;
    assert.ok(text.includes(`₹${shippingFee}`), 'the shipping fee');
    assert.ok(text.includes(`**${freeShippingJerseys} or more jerseys**`), 'the free-shipping offer');
    for (const area of ['kerala', 'india']) assert.ok(text.includes(`${shipping[area].minDays} – ${shipping[area].maxDays} business days`), `${area} delivery days`);
    for (const key of POLICY_KEYS) {
      assert.ok(defaults[key].text.includes(contact.whatsappDisplay), `${key} gives the WhatsApp number`);
      assert.ok(defaults[key].text.includes(contact.email), `${key} gives the email address`);
    }
  });

  test('the refund text keeps the rules the shop already shows next to its products', () => {
    const text = defaults.refund.text;
    for (const rule of ['48 hours', 'unboxing video', 'damaged', 'wrong']) assert.ok(text.toLowerCase().includes(rule), rule);
  });

  test('every link in them works: it is a real link, to a page that exists', async () => {
    for (const key of POLICY_KEYS) {
      for (const block of JO_TEXT.parse(defaults[key].text)) {
        const lines = block.type === 'p' ? block.lines : block.type === 'ul' ? block.items : [block.pieces];
        for (const piece of lines.flat()) {
          assert.ok(!/^\[.*\]\(.*\)$/.test(piece.text), `${key}: a link that did not work: ${piece.text}`);
          if (!piece.href || /^(https:|mailto:|tel:)/.test(piece.href)) continue;
          // one of the shop's own pages, by its clean address: track, policies/privacy, ...
          const [page, name] = piece.href.split(/[?#]/)[0].replace(/\.html$/, '').split('/');
          await fs.access(path.join(ROOT, `${page}.html`));
          if (page === 'policies') assert.ok(POLICY_KEYS.includes(name), piece.href);
        }
      }
    }
  });

  test('the privacy text names the services that really get customers’ details', () => {
    const text = defaults.privacy.text;
    for (const service of ['Razorpay', 'Vercel', 'Neon', 'Brevo', 'WhatsApp']) assert.ok(text.includes(service), service);
    assert.match(text, /outside India/);
  });
});

describe('the shop’s pages', () => {
  test('only the policies page loads the policy texts, and no page loads the old generated file', async () => {
    const pages = (await fs.readdir(ROOT)).filter((f) => f.endsWith('.html'));
    for (const page of pages) {
      const html = await fs.readFile(path.join(ROOT, page), 'utf8');
      assert.ok(!html.includes('content.js'), `${page} still loads content.js`);
      const loads = html.includes('assets/js/policies.js') && html.includes('assets/js/policy-text.js');
      assert.equal(loads, page === 'policies.html', page);
      if (loads) assert.ok(html.indexOf('policy-text.js') < html.indexOf('assets/js/pages.js'), 'loaded before the page code runs');
    }
  });

  test('the footer links to all four, and checkout links to the terms and privacy policy', async () => {
    const ui = await fs.readFile(path.join(ASSETS, 'ui.js'), 'utf8');
    for (const key of POLICY_KEYS) assert.ok(ui.includes(`policies/${key}`), `footer: ${key}`);
    const pages = await fs.readFile(path.join(ASSETS, 'pages.js'), 'utf8');
    assert.ok(pages.includes('policies/terms') && pages.includes('policies/privacy'));
    assert.ok(pages.includes("privacy: 'Privacy Policy'") && pages.includes("terms: 'Terms of Service'"));
  });
});

describe('editing in the admin panel', () => {
  const fresh = async () => (await admin('GET', '/policies')).json();
  const policy = async (key) => (await fresh()).policies.find((p) => p.key === key);
  const save = (key, text, version) => admin('PUT', `/policies/${key}`, { text, version });
  const feed = async () => {
    const window = {};
    new Function('window', await catalogScript(call))(window);
    return window.JO_DATA;
  };

  test('everyone signed in can read the four policies, and signed-out visitors cannot', async () => {
    const list = await fresh();
    assert.equal(list.maxChars, MAX_POLICY_CHARS);
    assert.deepEqual(list.policies.map((p) => p.key), POLICY_KEYS);
    assert.ok(list.policies.every((p) => !p.edited && p.version === 0 && p.text.length > 500));
    assert.equal((await staff('GET', '/policies')).statusCode, 200);
    assert.equal((await call('GET', '/api/admin/policies')).statusCode, 401);
  });

  test('until something is saved, the shop is sent no policy text and uses the originals', async () => {
    assert.equal((await feed()).policies, undefined);
  });

  test('an owner saves a change: it is tidied, kept, shown in the admin list and sent to the shop', async () => {
    const before = await policy('shipping');
    const res = await save('shipping', '  ## Our shipping  \r\n\r\n\r\n\r\nWe ship **fast**.\u0007  \r\n', before.version);
    assert.equal(res.statusCode, 200, res.body);
    const after = res.json().policies.find((p) => p.key === 'shipping');
    assert.equal(after.text, '## Our shipping\n\nWe ship **fast**.');
    assert.equal(after.edited, true);
    assert.equal(after.version, 1);
    assert.match(after.updated, /^\d{4}-\d{2}-\d{2}$/);
    assert.equal((await policy('refund')).edited, false, 'the others are untouched');
    const sent = (await feed()).policies;
    assert.deepEqual(Object.keys(sent), ['shipping'], 'only an edited policy is sent');
    assert.equal(sent.shipping.text, after.text);
    assert.equal(sent.shipping.updated, after.updated);
  });

  test('saving again needs the current version, so two people cannot overwrite each other', async () => {
    const mine = await policy('shipping');
    assert.equal((await save('shipping', 'Second edit', mine.version)).statusCode, 200);
    const stale = await save('shipping', 'Edit from an old screen', mine.version);
    assert.equal(stale.statusCode, 409);
    assert.equal(stale.json().error, 'SETTINGS_CHANGED');
    assert.equal((await policy('shipping')).text, 'Second edit');
    // a policy that was never saved cannot be saved over a version that does not exist
    assert.equal((await save('refund', 'x', 5)).statusCode, 409);
  });

  test('only an owner can change a policy, and the refusal is logged', async () => {
    const mine = await policy('privacy');
    const refused = await staff('PUT', '/policies/privacy', { text: 'Staff edit', version: mine.version });
    assert.equal(refused.statusCode, 403);
    assert.equal(refused.json().error, 'OWNER_ONLY');
    assert.equal((await staff('POST', '/policies/privacy/restore', { version: 1 })).statusCode, 403);
    assert.equal((await policy('privacy')).edited, false);
    assert.equal((await db.query("SELECT count(*) AS n FROM audit_log WHERE action = 'auth.denied' AND summary LIKE '%policies%'")).rows[0].n >= 2, true);
    // and a request that does not come from the admin panel is refused whoever sends it
    const forged = await call('PUT', '/api/admin/policies/privacy', { body: { text: 'x', version: 0 }, headers: { cookie: ownerCookie } });
    assert.equal(forged.statusCode, 403);
  });

  test('empty, over-long and unknown policies are refused with a plain reason', async () => {
    const mine = await policy('terms');
    const empty = await save('terms', '  \n \r\n ', mine.version);
    assert.equal(empty.statusCode, 400);
    assert.match(empty.json().message, /cannot be empty/);
    const long = await save('terms', 'x'.repeat(MAX_POLICY_CHARS + 1), mine.version);
    assert.equal(long.statusCode, 400);
    assert.match(long.json().message, /at most 20,000 characters/);
    assert.equal((await save('terms', 'x'.repeat(MAX_POLICY_CHARS), mine.version)).statusCode, 200, 'the largest allowed size fits');
    assert.equal((await save('cookies', 'x', 0)).statusCode, 400);
    assert.equal((await save('constructor', 'x', 0)).statusCode, 400);
    assert.equal((await admin('PUT', '/policies/terms', { text: { not: 'text' }, version: 0 })).statusCode, 400);
    assert.equal((await policy('terms')).edited, true, 'a refused change leaves the saved text as it was');
  });

  test('text in a language that takes more bytes still fits in one request at the largest size', async () => {
    const mine = await policy('privacy');
    const malayalam = 'മ'.repeat(MAX_POLICY_CHARS); // 3 bytes each: 60,000 bytes, under the 64 KB request limit
    const res = await save('privacy', malayalam, mine.version);
    assert.equal(res.statusCode, 200, res.body.slice(0, 200));
    assert.equal((await policy('privacy')).text.length, MAX_POLICY_CHARS);
  });

  test('markup typed by an owner is kept as typed, and the shop gets it as plain data', async () => {
    const mine = await policy('refund');
    const nasty = '</script><script>alert(1)</script>\n[x](javascript:alert(1)) "quotes" \\ backslash   line';
    assert.equal((await save('refund', nasty, mine.version)).statusCode, 200);
    const sent = (await feed()).policies.refund.text;
    assert.equal(sent, tidyPolicyText(nasty));
  });

  test('changes are written to the activity log, without the text itself', async () => {
    const rows = (await db.query("SELECT actor, action, target, summary FROM audit_log WHERE action LIKE 'policy.%' ORDER BY id")).rows;
    assert.ok(rows.length >= 4);
    assert.ok(rows.every((r) => r.actor === 'owner' && r.target.startsWith('policy:')));
    assert.ok(rows.some((r) => /Changed the Shipping Policy \(\d+ characters\)/.test(r.summary)));
    assert.ok(!rows.some((r) => /alert\(1\)|Our shipping/.test(r.summary)));
    const list = (await admin('GET', '/audit?area=policy')).json();
    assert.ok(list.entries.length >= 4 && list.entries.every((e) => e.action.startsWith('policy.')));
  });

  test('restoring the original removes the saved text, for that policy only', async () => {
    const mine = await policy('shipping');
    assert.equal(mine.edited, true);
    const res = await admin('POST', '/policies/shipping/restore', { version: mine.version });
    assert.equal(res.statusCode, 200, res.body);
    const back = res.json().policies.find((p) => p.key === 'shipping');
    assert.deepEqual([back.edited, back.version, back.text], [false, 0, policyDefaults().shipping.text]);
    assert.equal(back.updated, policyDefaults().shipping.updated);
    assert.ok(!Object.keys((await feed()).policies || {}).includes('shipping'));
    assert.equal((await policy('refund')).edited, true, 'the others keep their edits');
    // restoring something that is already original does nothing, and an old screen cannot undo a newer edit
    assert.equal((await admin('POST', '/policies/shipping/restore', { version: 0 })).statusCode, 200);
    const refund = await policy('refund');
    assert.equal((await admin('POST', '/policies/refund/restore', { version: refund.version + 9 })).statusCode, 409);
    assert.equal((await policy('refund')).edited, true);
    assert.ok((await db.query("SELECT 1 FROM audit_log WHERE action = 'policy.restored'")).rowCount >= 1);
  });

  test('the admin panel has the screen, loads the same text code as the shop, and links it in the menu', async () => {
    const html = (await call('GET', '/admin/')).body;
    assert.ok(html.includes('data-nav="policies"') && html.includes('/assets/js/policy-text.js'));
    assert.equal((await call('GET', '/admin/js/policies.js')).statusCode, 200);
    assert.equal((await call('GET', '/assets/js/policy-text.js')).statusCode, 200);
    assert.equal((await call('GET', '/assets/js/policies.js')).statusCode, 200);
  });
});
