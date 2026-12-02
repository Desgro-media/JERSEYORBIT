/* Rate-limit counters kept in the database, for a host that runs the app as many short-lived copies
   (Vercel). A counter in one copy's memory would never see a visitor's requests to the others.
   Used by @fastify/rate-limit as its `store`. */
import crypto from 'node:crypto';

// the counters of windows that ended long ago are deleted now and then, so the table stays small
const TIDY_CHANCE = 0.02;
const TIDY_AFTER = "1 hour";

/** the store class for `store:` in the rate-limit plugin. `db` is the app's database. */
export function createRateStore(db, log = { warn() {} }) {
  return class DatabaseStore {
    constructor(options = {}) {
      this.options = options;
      this.route = options.routeInfo ? `${options.routeInfo.method} ${options.routeInfo.url}` : '';
    }

    /** a new store for one route; each route counts on its own */
    child(routeOptions) {
      return new DatabaseStore({ ...this.options, ...routeOptions });
    }

    /** counts one request from `key` (the visitor's address). The count and the reset time are decided in one statement. */
    incr(key, cb, timeWindow) {
      // a hash of the route and the address: it is all the table needs, and no address is kept
      const id = crypto.createHash('sha256').update(`${this.route}\n${key}`).digest('hex');
      db.query(
        `INSERT INTO rate_limits AS r (key, hits, reset_at) VALUES ($1, 1, now() + $2 * interval '1 millisecond')
         ON CONFLICT (key) DO UPDATE SET
           hits = CASE WHEN r.reset_at <= now() THEN 1 ELSE r.hits + 1 END,
           reset_at = CASE WHEN r.reset_at <= now() THEN now() + $2 * interval '1 millisecond' ELSE r.reset_at END
         RETURNING hits, (extract(epoch FROM reset_at - now()) * 1000)::int AS ttl`,
        [id, timeWindow]
      ).then(
        ({ rows: [row] }) => {
          cb(null, { current: row.hits, ttl: Math.max(row.ttl, 0) });
          if (Math.random() < TIDY_CHANCE) {
            db.query(`DELETE FROM rate_limits WHERE reset_at < now() - interval '${TIDY_AFTER}'`).catch((err) => log.warn({ reason: err.message }, 'rate limit tidy-up failed'));
          }
        },
        (err) => cb(err)
      );
    }
  };
}
