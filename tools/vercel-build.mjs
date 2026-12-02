#!/usr/bin/env node
/**
 * Vercel's build step (buildCommand in vercel.json):  node tools/vercel-build.mjs
 *   1. collects the pages and assets that Vercel serves (build-public.mjs)
 *   2. on production builds, prepares the database (server/src/deploy-setup.js), so nothing has to be run
 *      from a computer that can reach it. If that fails, the build fails and the previous deployment stays live.
 */
import './build-public.mjs';
import { setUpDatabase, shouldSetUp } from '../server/src/deploy-setup.js';

if (shouldSetUp()) {
  console.log('Preparing the database…');
  try {
    await setUpDatabase();
    console.log('The database is ready.');
  } catch (err) {
    console.error(`The database could not be prepared: ${err.message}`);
    process.exit(1);
  }
} else {
  console.log('Database setup skipped: it runs on production builds (DATABASE_SETUP=always runs it on every build).');
}
