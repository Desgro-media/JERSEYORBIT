/* Prepares the database while Vercel builds a deployment (see tools/vercel-build.mjs), so that no computer
   of yours ever needs a connection to the live database. Each step is safe to repeat:
     1. applies the database changes that have not run yet
     2. fills an empty catalog (never brings back a product that was deleted)
     3. gives the website its own limited login, when APP_DB_PASSWORD is set
     4. creates the first owner account, only while there is no admin at all, when ADMIN_USERNAME and
        ADMIN_PASSWORD are set. They are only a first password: change it in the admin panel, then remove them.
     5. only when ADMIN_RESET=yes is also set (to get back in after a forgotten password, or to change a
        username): sets that account's password, or creates it (ADMIN_ROLE says owner or staff), and removes the
        account named in ADMIN_REMOVE. Remove these variables again afterwards.
   Nothing it prints contains a password. */
import { removeAdmin, upsertAdmin, verifyPassword } from './auth.js';
import { createDb } from './db.js';
import { APP_ROLE, setUpAppRole } from './db-roles.js';
import { loadEnv } from './env.js';
import { migrate } from './migrate.js';
import { seed } from './seed.js';

/** Production builds prepare the database. DATABASE_SETUP=always does it for every build (to try changes in a
    preview), and DATABASE_SETUP=off never. */
export function shouldSetUp(env = process.env) {
  const mode = (env.DATABASE_SETUP || '').trim().toLowerCase();
  if (mode === 'off') return false;
  if (mode === 'always') return true;
  return env.VERCEL_ENV === 'production';
}

/** why the project's settings cannot start the shop, or null. It is checked while building, so a mistake in a setting
    stops the build (the live site stays as it is) instead of taking the shop down once it is deployed. */
export function settingsProblem(env = process.env) {
  try {
    loadEnv(env);
    return null;
  } catch (err) {
    return err.message;
  }
}

export async function setUpDatabase({ env = process.env, log = console.log, appRole = APP_ROLE } = {}) {
  const db = createDb(loadEnv(env).ownerUrl, { max: 2 });
  try {
    await migrate(db, (line) => log(`  ${line}`));

    const { products, admins } = (await db.query('SELECT (SELECT count(*) FROM products) AS products, (SELECT count(*) FROM admins) AS admins')).rows[0];
    if (!products) log(`Catalog: added ${(await seed(db)).added} products.`);

    const appPassword = (env.APP_DB_PASSWORD || '').trim();
    if (appPassword) {
      await setUpAppRole(db, { role: appRole, password: appPassword });
      log(`The website's database login “${appRole}” is ready.`);
    } else {
      log('APP_DB_PASSWORD is not set, so the website uses the owner login to the database. Set it to give the website a limited login.');
    }

    await setUpAdmins(db, env, log, admins);
  } finally {
    await db.close();
  }
}

async function setUpAdmins(db, env, log, existingAdmins) {
  const username = (env.ADMIN_USERNAME || '').trim();
  const password = env.ADMIN_PASSWORD;
  const reset = (env.ADMIN_RESET || '').trim().toLowerCase() === 'yes';
  const role = (env.ADMIN_ROLE || '').trim().toLowerCase() || undefined;

  if (existingAdmins && !reset) {
    log('Admin accounts: already set up, nothing changed.');
    return;
  }
  if (!username || !password) {
    log(existingAdmins
      ? 'ADMIN_RESET is on, but ADMIN_USERNAME and ADMIN_PASSWORD are not both set, so no account was changed.'
      : 'There is no admin account yet. Add ADMIN_USERNAME and ADMIN_PASSWORD to the project settings, then deploy again.');
  } else {
    try {
      const current = (await db.query('SELECT password_hash, role FROM admins WHERE username = $1', [username.toLowerCase()])).rows[0];
      if (current && (await verifyPassword(password, current.password_hash)) && (!role || role === current.role)) {
        // a deploy that repeats the same reset must not sign the owner out each time
        log(`“${username.toLowerCase()}” already has this password, so nothing was changed. Remove ADMIN_RESET now.`);
      } else {
        const admin = await upsertAdmin(db, username, password, existingAdmins ? role : 'owner');
        log(`${admin.created ? 'Created' : 'Reset the password of'} the ${admin.role} account “${admin.username}”.${admin.created ? ' Sign in and change the password in the admin panel, then' : ' They are signed out everywhere. Now'} remove ADMIN_USERNAME, ADMIN_PASSWORD${reset ? ', ADMIN_RESET and ADMIN_ROLE' : ''} from the project settings.`);
      }
    } catch (err) {
      // a password that is too weak must not stop the shop going live: say why, and the next deploy tries again
      log(`The admin account was not changed: ${err.message}`);
    }
  }

  // the old account goes after the new one exists, so the shop is never left without an owner
  const toRemove = (env.ADMIN_REMOVE || '').trim();
  if (reset && toRemove) {
    try {
      const gone = await removeAdmin(db, toRemove);
      log(`Removed the ${gone.role} account “${gone.username}”. Remove ADMIN_REMOVE from the project settings.`);
    } catch (err) {
      log(`The account was not removed: ${err.message}`);
    }
  }
}
