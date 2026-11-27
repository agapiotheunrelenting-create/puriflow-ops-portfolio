import { createHash } from 'node:crypto';
import type { PoolClient } from 'pg';
import { pool } from '../db/pool.js';
import { conflict } from './errors.js';

/**
 * A double-clicked button must not take the money twice.
 *
 * The client sends Idempotency-Key with anything that creates
 * something. The first request through does the work and stores its
 * answer; a repeat of the same key gets that answer back rather than
 * doing the work again. This is what makes the offline queue safe to
 * replay: a payment that was sent, succeeded, and never got its reply
 * through a dropped connection can be sent again without charging
 * twice.
 *
 * The request body is hashed alongside the key, so reusing a key for a
 * different request is refused rather than silently answered with the
 * wrong record.
 */
const hashBody = (body: unknown): string =>
  createHash('sha256').update(JSON.stringify(body ?? null)).digest('hex');

export interface Replay {
  statusCode: number;
  response: unknown;
}

/**
 * Claims the key inside the caller's transaction. Returns a stored
 * answer to replay, or null when this caller is the first through and
 * should do the work.
 */
export async function claimKey(
  c: PoolClient,
  key: string,
  endpoint: string,
  userId: string | null,
  body: unknown
): Promise<Replay | null> {
  const hash = hashBody(body);
  const { rows } = await c.query<{ request_hash: string; status_code: number | null; response: unknown }>(
    `insert into ops.idempotency_keys (key, user_id, endpoint, request_hash)
     values ($1, $2, $3, $4)
     on conflict (key) do update set key = excluded.key
     returning request_hash, status_code, response`,
    [key, userId, endpoint, hash]
  );
  const row = rows[0]!;

  /* Fresh claim: the row we just inserted has our hash and no answer. */
  if (row.request_hash === hash && row.status_code === null) return null;

  if (row.request_hash !== hash) {
    throw conflict('That idempotency key was already used for a different request.');
  }
  if (row.status_code === null) {
    /* Same key, same body, still in flight. Answering "in progress" is
       honest; guessing would be worse. */
    throw conflict('That request is still being processed. Give it a moment and check before retrying.');
  }
  return { statusCode: row.status_code, response: row.response };
}

/**
 * v189: the stored answer for this key and body, read without claiming the key. A route that can refuse before
 * its transaction (the payment's duplicate guard, Zoho's checks) asks this first, so a retry gets its first answer
 * back instead of being called a second payment. A key still in flight, or used for another body, returns null:
 * claimKey answers those inside the transaction as before.
 */
export async function storedReplay(
  req: { get(name: string): string | undefined; body?: unknown }
): Promise<Replay | null> {
  const key = req.get('Idempotency-Key');
  if (!key) return null;
  const { rows: [row] } = await pool.query<{ request_hash: string; status_code: number | null; response: unknown }>(
    'select request_hash, status_code, response from ops.idempotency_keys where key = $1', [key]);
  if (!row || row.status_code === null || row.request_hash !== hashBody(req.body)) return null;
  return { statusCode: row.status_code, response: row.response };
}

export async function storeAnswer(
  c: PoolClient,
  key: string,
  statusCode: number,
  response: unknown
): Promise<void> {
  await c.query(
    `update ops.idempotency_keys set status_code = $2, response = $3 where key = $1`,
    [key, statusCode, JSON.stringify(response)]
  );
}

/**
 * The claim-do-store dance, in one place.
 *
 * ── The root cause this exists to fix ────────────────────────────────
 * The office app sent an Idempotency-Key on six kinds of create. The
 * server honoured it on two. The other four — a customer, a charge, a
 * credit, a bottle movement — read the header and ignored it, so the
 * guarantee the client was relying on did not exist. A batch write
 * that failed part-way and was retried posted the successful half a
 * second time: R250 became R500 on a customer's account, proven with
 * a test before this was written.
 *
 * Doing it per route is how the gap appeared in the first place — two
 * routes were written carefully and four were not. This makes it one
 * line, so the careful version is also the easy one.
 *
 * Without a key it simply does the work: a caller that does not ask
 * for the guarantee does not get charged for it.
 */
export async function runIdempotent<T>(
  c: PoolClient,
  req: { get(name: string): string | undefined; body?: unknown; user?: { id: string } },
  endpoint: string,
  successStatus: number,
  work: () => Promise<T>
): Promise<{ status: number; body: T | unknown }> {
  const key = req.get('Idempotency-Key');
  if (!key) return { status: successStatus, body: await work() };

  const replay = await claimKey(c, key, endpoint, req.user?.id ?? null, req.body);
  if (replay) return { status: replay.statusCode, body: replay.response };

  const body = await work();
  await storeAnswer(c, key, successStatus, body);
  return { status: successStatus, body };
}

/**
 * Keys are only useful while a client might still retry. A week is far
 * longer than any retry and short enough that the table stays small.
 */
export async function pruneKeys(): Promise<number> {
  const { rowCount } = await pool.query(
    `delete from ops.idempotency_keys where created_at < now() - interval '7 days'`
  );
  return rowCount ?? 0;
}
