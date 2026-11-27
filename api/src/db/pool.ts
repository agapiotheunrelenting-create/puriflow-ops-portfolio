import { AsyncLocalStorage } from 'node:async_hooks';
import pg from 'pg';
import { config } from '../config.js';

/**
 * One pool for the process.
 *
 * Two settings worth saying out loud, because the defaults bite on a
 * small managed database:
 *
 *   max        Render's entry Postgres allows a limited number of
 *              connections and the Driver App is using some of them
 *              from the same instance. A pool that opens twenty leaves
 *              nothing for the other service and fails at the worst
 *              moment — a busy morning — rather than in testing.
 *
 *   NUMERIC    node-postgres hands NUMERIC back as a string, because a
 *              JavaScript number cannot hold it exactly. That is
 *              correct and we keep it: money is parsed deliberately at
 *              the edge, never silently turned into a float on the way
 *              out of the database. This is the whole reason the column
 *              is NUMERIC in the first place.
 */
const { Pool, types } = pg;

/* 1700 = NUMERIC. Left as text on purpose — see above. */
types.setTypeParser(1700, (v) => v);
/* 20 = BIGINT. Same reasoning: ids beyond 2^53 would round. */
types.setTypeParser(20, (v) => v);
/**
 * 1082 = DATE. Left as text, and this one is not a nicety.
 *
 * node-postgres turns a DATE into a JavaScript Date at LOCAL midnight.
 * A delivery date, a due date and a start date are calendar days — a
 * service is due on the 27th, not at an instant — and the moment one
 * becomes a Date it acquires a time zone it never had.
 *
 * Proven, not assumed: with TZ=Africa/Johannesburg, which is the
 * obvious thing to set on a South African deployment, a due date of
 * 2026-09-27 comes back as local midnight, serialises to JSON as
 * "2026-09-26T22:00:00.000Z", and the office app reads the 26th. Every
 * calendar date in the system would be one day early — not only on
 * screen, but in every comparison built on it: what is overdue, what
 * falls in this cycle, whether a service is late.
 *
 * The column already holds exactly the ten characters the app wants,
 * and every row type in this service already declares these columns as
 * string. Handing the text straight through makes those types honest
 * and removes the time zone from the question entirely.
 */
types.setTypeParser(1082, (v) => v);

export const pool = new Pool({
  /* Through config, not process.env, so the .env file is loaded and a
     missing DATABASE_URL fails at boot with a sentence rather than at
     the first query with a driver error. */
  connectionString: config.databaseUrl,
  ssl: process.env.DATABASE_SSL === 'true' ? { rejectUnauthorized: false } : undefined,
  max: Number(process.env.DB_POOL_MAX ?? 8),
  idleTimeoutMillis: 30_000,
  /* A few connections stay open however quiet it gets (Rewards, 15 November 2026). The live log showed a screen after
     a quiet spell taking 530–600 ms to open its connections, and 4–27 ms once they were open. `max` is unchanged. */
  min: Number(process.env.DB_POOL_MIN ?? 3),
  /* …without holding a script or a test run open once it is done (the server's own listener keeps it running)… */
  allowExitOnIdle: true,
  /* …and checked by the operating system while they wait, so one dropped overnight is noticed, not waited on. */
  keepAlive: true,
  keepAliveInitialDelayMillis: 30_000,
  connectionTimeoutMillis: 10_000,
  /* Everything this service writes belongs in its own schema. Setting
     it on the connection means no query has to remember to qualify. */
  options: '-c search_path=ops,public'
});

pool.on('error', (err) => {
  /* An idle client erroring is not a request failing, but it is how a
     database going away first shows itself. */
  console.error('[db] idle client error', err);
});

/* v216.10.5 (performance, 12 November): a save holds one connection for its transaction. A read it makes through the
   pool instead of its own client waits for a second connection, behind every list being read — and with 8 saves at
   once there is none: each waits on the others for 10 seconds, then fails (found by 12 deliveries saved at once). Each
   place a transaction reads through the pool is named in the log once (code lines only, never data), so none is missed. */
const inTransaction = new AsyncLocalStorage<{ client: pg.PoolClient; open: boolean }>();
const named = new Set<string>();
function noteSecondConnection(): void {
  if (!inTransaction.getStore()?.open) return;
  const site = (new Error().stack ?? '').split('\n').slice(2).filter((l) => l.includes('/src/') && !l.includes('/db/pool.'))
    .slice(0, 4).map((l) => l.trim().replace(/^at (async )?/, '').replace(/\(.*\/src\//, '(')).join(' <- ');
  if (named.has(site) || named.size > 200) return;
  named.add(site);
  console.warn(`[db] a transaction read through the pool: ${site}`);
}
/** The places seen so far (tests read them). */
export const secondConnectionSites = (): string[] => [...named];
const poolQuery = pool.query.bind(pool) as (...a: unknown[]) => unknown;
(pool as unknown as { query: (...a: unknown[]) => unknown }).query = (...a: unknown[]) => { noteSecondConnection(); return poolQuery(...a); };

/** A statement that must stand on its own even during a save — kept when the save is undone (Zoho's count of calls made;
    a Zoho link kept at once so Zoho's details can be written to it) — on the pool, on purpose, and not reported. */
export const outsideSave = poolQuery as typeof pool.query;

/** Where a shared read goes: inside a save (withTransaction), that save's own connection — it sees what the save has
    written, and never waits for a second connection; anywhere else, the pool. Work a save starts and leaves running is
    sent to the pool once the save has ended (its connection may already serve someone else). */
export function dbNow(): Pick<pg.Pool, 'query'> {
  const s = inTransaction.getStore();
  return s?.open ? s.client : pool;
}
/** True inside a save that is still open. */
export const inTransactionNow = (): boolean => !!inTransaction.getStore()?.open;

/** Run several statements as one unit, rolled back entirely on failure. */
export async function withTransaction<T>(fn: (c: pg.PoolClient) => Promise<T>): Promise<T> {
  noteSecondConnection();
  const client = await pool.connect();
  const store = { client, open: true };
  try {
    await client.query('BEGIN');
    const out = await inTransaction.run(store, () => fn(client));
    await client.query('COMMIT');
    return out;
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    store.open = false;
    client.release();
  }
}

export async function closePool(): Promise<void> {
  await pool.end();
}
