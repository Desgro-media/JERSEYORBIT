/* Run by vercel.test.js with:  node --no-experimental-require-module test/scripts/load-like-vercel.mjs
   Vercel's runtime does not let one package require() another that is an ES module, although newer Node versions
   do, which is why a package that was fine on every computer here once crashed the live shop. This loads and runs the
   app under the same restriction, with a stand-in database, and says so if anything cannot be loaded. */
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

const { buildApp } = await import('../../src/app.js');
const { saveImage } = await import('../../src/images.js');
await import('../../src/vercel.js');
for (const name of ['sharp', '@vercel/blob', '@vercel/functions', 'pg', '@fastify/static', '@fastify/helmet', '@fastify/cookie', '@fastify/compress', '@fastify/multipart', '@fastify/rate-limit']) {
  await import(name);
}

const db = { query: async () => ({ rows: [] }), tx: async (fn) => fn({ query: async () => ({ rows: [] }) }), close: async () => {} };
const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'jo-like-vercel-'));
const app = await buildApp({ db, env: { production: false, trustProxy: false, uploadDir: dir, vercel: true }, logger: false });
// real HTTP requests, as in production (Fastify's test helper, app.inject, is not used by the shop and is not checked)
await app.listen({ port: 0, host: '127.0.0.1' });
const base = `http://127.0.0.1:${app.server.address().port}`;
for (const url of ['/api/health', '/admin/', '/admin/admin.js', '/checkout.html']) {
  const res = await fetch(base + url);
  await res.arrayBuffer();
  if (res.status !== 200) throw new Error(`${url} answered ${res.status}`);
}

// a photo goes through sharp, which is loaded only when the first photo arrives
const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');
const stored = new Map();
await saveImage(png, { put: async (name, buffer) => stored.set(name, buffer), remove: async () => {} });
if (stored.size !== 2) throw new Error(`a photo made ${stored.size} files, not 2`);

await app.close();
await fs.rm(dir, { recursive: true, force: true });
console.log('loaded like vercel: ok');
