#!/usr/bin/env node
/**
 * Vercel's build step (buildCommand in vercel.json):  node tools/vercel-build.mjs
 *   1. collects the pages and assets that Vercel serves (build-public.mjs)
 *   2. checks that the project's settings can start the shop, so a typo stops the build instead of the shop
 *   3. on production builds, prepares the database (server/src/deploy-setup.js), so nothing has to be run
 *      from a computer that can reach it. If that fails, the build fails and the previous deployment stays live.
 */
import './build-public.mjs';
import { settingsProblem, setUpDatabase, shouldSetUp } from '../server/src/deploy-setup.js';

const problem = settingsProblem();
if (problem) {
  console.error(`A setting in the Vercel project is not valid: ${problem}`);
  console.error('Nothing was deployed, so the live site is unchanged. Fix or delete that setting (Settings → Environment Variables), then redeploy.');
  process.exit(1);
}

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
