/* Serves the storefront and the admin screens. Only the listed pages and folders are reachable:
   the repository folder itself is never served, so .env, .git and the server code stay private.
   On Vercel the pages and assets are served by Vercel itself (see tools/build-public.mjs), so only the parts
   that need this app are left: the catalog, the checkout page, the admin screens and the photos. */
import fs from 'node:fs/promises';
import path from 'node:path';
import fastifyStatic from '@fastify/static';
import { ADMIN_DIR, ROOT } from '../env.js';
import { adminPolicy, checkoutPolicy, policyText, CHECKOUT_PERMISSIONS_POLICY } from '../headers.js';
import { PHOTO_NAME } from '../storage.js';

const PAGES = ['index', 'shop', 'product', 'cart', 'checkout', 'about', 'contact', 'faq', 'track', 'reviews', 'policies', '404'];
// pages with a clean address (everything but the home page and the 404 page)
const CLEAN_PAGES = PAGES.filter((name) => !['index', '404'].includes(name));
// the checkout page stays with the app on Vercel: only the app knows whether online payments are on
const APP_PAGES = ['checkout'];

export default async function siteRoutes(app, { env, catalog, gateway, storage }) {
  await storage.prepare();

  const adminCsp = adminPolicy(env.production);
  const checkoutCsp = policyText(checkoutPolicy(env.production));
  app.addHook('onRequest', async (request, reply) => {
    if (request.routeOptions.url?.startsWith('/admin')) reply.header('content-security-policy', adminCsp);
    if (gateway && ['/checkout', '/checkout.html'].includes(request.routeOptions.url)) {
      reply.header('content-security-policy', checkoutCsp).header('permissions-policy', CHECKOUT_PERMISSIONS_POLICY);
    }
  });

  if (env.vercel) {
    // only adds reply.sendFile, for the checkout page; no route
    await app.register(fastifyStatic, { root: ROOT, serve: false });
  } else {
    await app.register(fastifyStatic, {
      root: path.join(ROOT, 'assets'),
      prefix: '/assets/',
      index: false,
      cacheControl: false,
      setHeaders(reply, file) {
        // photos and fonts rarely change; styles and scripts must be checked after each deploy
        reply.header('cache-control', /\.(webp|jpe?g|png|woff2)$/i.test(file) ? 'public, max-age=604800' : 'no-cache');
      },
    });
  }

  // uploaded photos get a new random name each time, so a browser may keep them for good
  if (storage.kind === 'disk') {
    await app.register(fastifyStatic, {
      root: storage.dir,
      prefix: '/uploads/',
      index: false,
      decorateReply: false,
      maxAge: '365d',
      immutable: true,
      allowedPath: (pathname) => PHOTO_NAME.test(pathname.slice(1)),
    });
  } else {
    // no disk: the photos are in a store, and are handed on from here under the shop's own address
    app.get('/uploads/:name', async (request, reply) => {
      const photo = await storage.open(request.params.name);
      if (!photo) return reply.callNotFound();
      reply.type('image/webp').header('cache-control', 'public, max-age=31536000, s-maxage=31536000, immutable');
      if (photo.size) reply.header('content-length', photo.size);
      return reply.send(photo.stream);
    });
  }

  // checked on every load, so an updated admin panel is never mixed with old cached files
  await app.register(fastifyStatic, {
    root: ADMIN_DIR,
    prefix: '/admin/',
    decorateReply: false,
    cacheControl: false,
    setHeaders: (reply) => reply.header('cache-control', 'no-cache'),
  });
  app.get('/admin', (request, reply) => reply.redirect('/admin/'));

  // the catalog comes from the database; this route wins over the static file of the same name
  app.get('/assets/js/data.js', async (request, reply) => {
    let feed;
    try {
      feed = await catalog.get();
    } catch (err) {
      request.log.error({ err }, 'catalog unavailable');
      return reply.code(503).type('text/plain').send('The catalog is temporarily unavailable.');
    }
    reply.header('etag', feed.etag).header('cache-control', 'no-cache');
    if (request.headers['if-none-match'] === feed.etag) return reply.code(304).send();
    return reply.type('application/javascript; charset=utf-8').send(feed.body);
  });

  const sendPage = (reply, name) => reply.header('cache-control', 'no-cache').sendFile(`${name}.html`, ROOT, { cacheControl: false });
  if (!env.vercel) app.get('/', (request, reply) => sendPage(reply, 'index'));
  for (const name of env.vercel ? APP_PAGES : PAGES) app.get(`/${name}.html`, (request, reply) => sendPage(reply, name));
  // the same pages at clean addresses: /shop, /cart, ..., and /product/<name>, /shop/<collection>, /policies/<name>.
  // (On Vercel the static pages get these from vercel.json; only the checkout page is the app's.)
  for (const name of env.vercel ? APP_PAGES : CLEAN_PAGES) app.get(`/${name}`, (request, reply) => sendPage(reply, name));
  if (!env.vercel) {
    for (const [prefix, name] of [['product', 'product'], ['shop', 'shop'], ['policies', 'policies']]) {
      app.get(`/${prefix}/:name`, (request, reply) => sendPage(reply, name));
    }
  }

  app.setNotFoundHandler(async (request, reply) => {
    if (request.url.startsWith('/api/')) return reply.code(404).send({ error: 'NOT_FOUND', message: 'There is nothing at this address.' });
    // <base> keeps the page's relative links working at any depth
    const raw = await fs.readFile(path.join(ROOT, '404.html'), 'utf8');
    const html = raw.includes('<base ') ? raw : raw.replace('<head>', '<head>\n<base href="/">');
    return reply.code(404).type('text/html; charset=utf-8').send(html);
  });
}
