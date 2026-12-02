/* The shop as a Vercel function. Vercel starts a copy of the app when a request needs one and keeps it for
   a while, so everything here happens once per copy: reading the settings, opening the database, building
   the app. Nothing is migrated here: database changes are applied from a computer (npm run db:migrate). */
import { waitUntil } from '@vercel/functions';
import { buildApp } from './app.js';
import { createDb } from './db.js';
import { loadEnv } from './env.js';

let starting;

/** the app for this copy, started on first use. A failed start is tried again on the next request. */
export function startApp({ load = loadEnv, build = buildApp, connect = createDb, keepAlive = waitUntil } = {}) {
  starting ??= (async () => {
    const env = load();
    // each copy is small, and many may run at once, so each opens few connections
    const db = connect(env.databaseUrl, { max: 5 });
    const app = await build({ db, env, keepAlive });
    await app.ready();
    return app;
  })().catch((err) => {
    starting = undefined;
    throw err;
  });
  return starting;
}

export default async function handler(req, res) {
  let app;
  try {
    app = await startApp();
  } catch (err) {
    // the message names a setting or says why the database could not be reached; it never holds a value
    console.error(`The shop could not start: ${err.message}`);
    res.statusCode = 503;
    res.setHeader('content-type', 'application/json; charset=utf-8');
    res.setHeader('cache-control', 'no-store');
    res.end(JSON.stringify({ error: 'SERVER_ERROR', message: 'The shop is temporarily unavailable. Please try again in a moment.' }));
    return;
  }
  try {
    app.server.emit('request', req, res);
  } catch (err) {
    // the request could not even be handed to the app: log why, and answer plainly
    console.error('The shop failed to take a request:', err);
    if (!res.headersSent) {
      res.statusCode = 500;
      res.setHeader('content-type', 'application/json; charset=utf-8');
      res.setHeader('cache-control', 'no-store');
    }
    res.end(JSON.stringify({ error: 'SERVER_ERROR', message: 'Something went wrong. Please try again.' }));
  }
}
