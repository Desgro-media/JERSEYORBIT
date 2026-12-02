#!/usr/bin/env node
/**
 * Vercel's build step:  node tools/build-public.mjs
 * Collects what Vercel serves directly into public/: the pages and the assets. Nothing else is put there,
 * so the backend, the notes and the tools can never be served as files, whatever is added to the repository.
 * Two things are left out on purpose, because the app answers them (see vercel.json):
 *   - assets/js/data.js, because the app sends the catalog from the database. The file in the repository
 *     is only used to fill an empty database.
 *   - checkout.html, because the app knows whether online payments are on and sets the page's rules to match.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const OUT = path.join(ROOT, 'public');
const ANSWERED_BY_THE_APP = new Set(['assets/js/data.js', 'checkout.html']);

fs.rmSync(OUT, { recursive: true, force: true });
fs.mkdirSync(OUT);

for (const file of fs.readdirSync(ROOT).filter((f) => f.endsWith('.html') && !ANSWERED_BY_THE_APP.has(f))) {
  let html = fs.readFileSync(path.join(ROOT, file), 'utf8');
  // Vercel shows this page at the address that was not found, at any depth, so its relative links need a base
  // the page template has it already; this keeps a page without one working at any depth
  if (file === '404.html' && !html.includes('<base ')) html = html.replace('<head>', '<head>\n<base href="/">');
  fs.writeFileSync(path.join(OUT, file), html);
}

fs.cpSync(path.join(ROOT, 'assets'), path.join(OUT, 'assets'), {
  recursive: true,
  filter: (source) => !ANSWERED_BY_THE_APP.has(path.relative(ROOT, source).split(path.sep).join('/')),
});

const count = (dir) => fs.readdirSync(dir, { withFileTypes: true }).reduce((n, e) => n + (e.isDirectory() ? count(path.join(dir, e.name)) : 1), 0);
console.log(`public/ is ready: ${count(OUT)} files.`);
