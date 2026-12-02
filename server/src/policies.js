/* The shop's policies (shipping, return & refund, privacy, terms). Each one starts as the original text in
   assets/js/policies.js. The owner can change it in the admin panel: the new text is saved as a setting, and the shop
   shows it instead. Restoring the original just removes the saved text. Customers see a change within a minute. */
import { record } from './audit.js';
import { invalid, notFound } from './errors.js';
import { deleteSetting, writeSetting } from './settings.js';
import { policyDefaults } from './storefront-data.js';

export const POLICY_KEYS = ['shipping', 'refund', 'privacy', 'terms'];
// the largest request the server reads is 64 KB; this many characters always fit, whatever the language
export const MAX_POLICY_CHARS = 20_000;
const settingKey = (key) => `policy:${key}`;

const original = (key) => {
  const defaults = policyDefaults()[key];
  if (!defaults) throw notFound('That policy');
  return defaults;
};

/** line endings made the same, stray control characters dropped, blank lines kept to one, ends trimmed */
export function tidyPolicyText(text) {
  return String(text)
    .replace(/\r\n?/g, '\n')
    .replace(/[^\S\n]+$/gm, '')
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, '')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

const IST_DATE = "to_char(updated_at AT TIME ZONE 'Asia/Kolkata', 'YYYY-MM-DD')";

/** the saved text of every policy the owner has changed, by key */
async function saved(q) {
  const { rows } = await q.query(`SELECT key, value, version, ${IST_DATE} AS updated FROM settings WHERE key LIKE 'policy:%'`);
  return new Map(rows.map((r) => [r.key.slice('policy:'.length), { text: r.value.text, version: r.version, updated: r.updated }]));
}

/** what the admin screen shows: every policy, with its current text */
export async function listPolicies(db) {
  const custom = await saved(db);
  const policies = POLICY_KEYS.map((key) => {
    const base = original(key);
    const mine = custom.get(key);
    return {
      key,
      title: base.title,
      text: mine ? mine.text : base.text,
      edited: !!mine,
      version: mine ? mine.version : 0,
      updated: mine ? mine.updated : base.updated,
    };
  });
  return { maxChars: MAX_POLICY_CHARS, policies };
}

/** what the shop receives: only the policies the owner has changed ({ key: { text, updated } }), or null */
export async function policyFeed(db) {
  const custom = await saved(db);
  const feed = Object.fromEntries(POLICY_KEYS.filter((key) => custom.has(key)).map((key) => [key, { text: custom.get(key).text, updated: custom.get(key).updated }]));
  return Object.keys(feed).length ? feed : null;
}

export async function savePolicy(db, key, { text, version }, by) {
  const base = original(key);
  const clean = tidyPolicyText(text);
  if (!clean) throw invalid('A policy cannot be empty. To go back to the original text, use “Restore the original text”.');
  if (clean.length > MAX_POLICY_CHARS) throw invalid(`A policy can be at most ${MAX_POLICY_CHARS.toLocaleString('en-IN')} characters. This one is ${clean.length.toLocaleString('en-IN')}.`);
  await db.tx(async (c) => {
    await writeSetting(c, settingKey(key), { text: clean }, version);
    await record(c, by, 'policy.saved', { target: `policy:${key}`, summary: `Changed the ${base.title} (${clean.length.toLocaleString('en-IN')} characters)` });
  });
}

export async function restorePolicy(db, key, version, by) {
  const base = original(key);
  if (!version) return; // nothing saved: it already shows the original
  await db.tx(async (c) => {
    await deleteSetting(c, settingKey(key), version);
    await record(c, by, 'policy.restored', { target: `policy:${key}`, summary: `Restored the original text of the ${base.title}` });
  });
}
