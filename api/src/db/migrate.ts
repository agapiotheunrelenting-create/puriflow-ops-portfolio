import 'dotenv/config';
import { readdirSync, readFileSync, existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { pool, closePool } from './pool.js';

/**
 * Applies every .sql file in migrations/ in filename order, once.
 *
 * Each runs inside its own transaction, so a migration that fails
 * half-way leaves nothing behind — the alternative is a database in a
 * state no file describes, which is the worst place to debug from.
 *
 * It also takes an advisory lock for the duration. Render can start a
 * second instance before the first has finished, and two processes
 * running the same CREATE TABLE at the same moment is a deploy that
 * fails for no reason anybody can see afterwards. The second waits,
 * finds the work already recorded, and skips it.
 */
const here = dirname(fileURLToPath(import.meta.url));
/* Runs from src/ under tsx and from dist/ after a build; the .sql
   files are copied beside the compiled output, and the source path is
   the fallback for anyone running the compiled file in place. */
const CANDIDATES = [join(here, 'migrations'), join(here, '..', '..', 'src', 'db', 'migrations')];
const dir = CANDIDATES.find((d) => existsSync(d)) ?? CANDIDATES[0]!;

/* Any constant will do; it only has to be the same in every process. */
const LOCK_ID = 8_247_301;

export async function migrate(): Promise<number> {
  const client = await pool.connect();
  let applied = 0;
  try {
    await client.query('select pg_advisory_lock($1)', [LOCK_ID]);
    await client.query(`
      create schema if not exists ops;
      create table if not exists ops.schema_migrations (
        filename    text primary key,
        applied_at  timestamptz not null default now()
      );
    `);

    const { rows } = await client.query<{ filename: string }>(
      'select filename from ops.schema_migrations'
    );
    const done = new Set(rows.map((r) => r.filename));
    const files = readdirSync(dir).filter((f) => f.endsWith('.sql')).sort();

    for (const file of files) {
      if (done.has(file)) continue;
      const sql = readFileSync(join(dir, file), 'utf8');
      try {
        await client.query('BEGIN');
        console.log(`[migrate] applying ${file}`);
        await client.query(sql);
        await client.query('insert into ops.schema_migrations (filename) values ($1)', [file]);
        await client.query('COMMIT');
        applied++;
      } catch (err) {
        await client.query('ROLLBACK');
        console.error(`[migrate] FAILED ${file} — nothing from it was applied`);
        throw err;
      }
    }
  } finally {
    await client.query('select pg_advisory_unlock($1)', [LOCK_ID]).catch(() => {});
    client.release();
  }
  return applied;
}

/* Run directly: npm run migrate */
const invokedDirectly = process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1];
if (invokedDirectly) {
  migrate()
    .then((n) => console.log(n ? `[migrate] ${n} applied` : '[migrate] nothing to do'))
    .then(() => closePool())
    .catch(async (err) => {
      console.error(err);
      await closePool().catch(() => {});
      process.exit(1);
    });
}
