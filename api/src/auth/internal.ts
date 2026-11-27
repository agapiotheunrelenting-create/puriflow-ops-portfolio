import { randomBytes } from 'node:crypto';
import type { Request } from 'express';
import type { Principal } from './roles.js';

/**
 * The server reading its own book, the way the office app reads it (v90).
 *
 * A nudge says "4 filter services are overdue" and the Water Treatment
 * badge says 4. Those two numbers must never disagree, and the rules
 * behind them — service intervals, deferrals, statement accounts, the
 * exchange week — live in the office app. So the server does not write a
 * second copy of those rules: it runs the office app's own code (built
 * for the server as api/logic/ops-logic.mjs) against its own API, and
 * that code asks for the book exactly as a signed-in manager's screen
 * does.
 *
 * Those requests carry a secret made fresh in memory each time the
 * process starts. It never leaves the process: it is not in the
 * environment, the database, a log or a cookie. A request carrying it is
 * accepted only from this machine (the loopback address) and only to
 * read — the principal it becomes may GET and nothing else.
 */
export const INTERNAL_HEADER = 'x-pf-internal';
export const INTERNAL_SECRET = randomBytes(32).toString('hex');

export const INTERNAL_READER: Principal = {
  /* The Driver App's system row (migration 005): it exists, cannot sign
     in, and is what an automatic action is attributed to. */
  id: '00000000-0000-4000-8000-0000000000ff',
  username: 'system:nudges',
  displayName: 'Puriflow Ops',
  role: 'Management',
  branch: null,
  inventory: 'none'
};

const LOOPBACK = new Set(['127.0.0.1', '::1', '::ffff:127.0.0.1']);

export function isInternalRead(req: Request): boolean {
  const said = req.get(INTERNAL_HEADER);
  if (!said || said.length !== INTERNAL_SECRET.length || said !== INTERNAL_SECRET) return false;
  /* The socket's own address, not req.ip: behind Render's proxy req.ip is
     taken from X-Forwarded-For, which a caller can write. */
  const from = req.socket?.remoteAddress ?? '';
  return LOOPBACK.has(from) && req.method === 'GET';
}

/**
 * v99 (§16): the automatic dispatch, writing as itself.
 *
 * The reader above may only GET, on purpose: the office app's code runs
 * in this process, and nothing it does while reading the book may change
 * it. Automatic dispatch has to raise orders and send them, so it has a
 * second secret of its own — also made fresh in memory at each start,
 * never stored or logged — that the office app's code is never given.
 * A request carrying it is accepted only from this machine, only as a
 * POST, and only to the three paths an order takes to a driver: raise it,
 * name its driver, send it. Everything it does is in the order's history
 * as "Automatic dispatch".
 */
export const INTERNAL_WRITE_HEADER = 'x-pf-internal-write';
export const INTERNAL_WRITE_SECRET = randomBytes(32).toString('hex');
export const AUTO_DISPATCHER: Principal = {
  id: '00000000-0000-4000-8000-0000000000ff',
  username: 'system:auto-dispatch',
  displayName: 'Automatic dispatch',
  role: 'Management',
  branch: null,
  inventory: 'none'
};
const WRITABLE = [/^\/orders$/, /^\/orders\/[0-9a-f-]{36}\/assign$/, /^\/orders\/[0-9a-f-]{36}\/dispatch$/];

export function isInternalWrite(req: Request): boolean {
  const said = req.get(INTERNAL_WRITE_HEADER);
  if (!said || said.length !== INTERNAL_WRITE_SECRET.length || said !== INTERNAL_WRITE_SECRET) return false;
  const from = req.socket?.remoteAddress ?? '';
  return LOOPBACK.has(from) && req.method === 'POST' && WRITABLE.some((r) => r.test(req.path));
}

/**
 * v178 (the owner, 27–28 October: "every Zoho invoice becomes its work, automatically"): the invoice reader, writing as
 * itself. A third secret, made fresh in memory at each start like the two above and never stored or logged. A request
 * carrying it is accepted only from this machine, only as a POST, and only to what turning an invoice into its work
 * takes: add the customer, raise the order, give an invoice to an order already made, cancel the order of a voided
 * invoice, send Branded Water to the Workshop. Everything it does is in the history as "From the Zoho invoice".
 */
export const INVOICE_WORK_HEADER = 'x-pf-invoice-work';
export const INVOICE_WORK_SECRET = randomBytes(32).toString('hex');
export const INVOICE_WORKER: Principal = {
  id: '00000000-0000-4000-8000-0000000000ff',
  username: 'system:invoice-work',
  displayName: 'From the Zoho invoice',
  role: 'Management',
  branch: null,
  inventory: 'none'
};
const INVOICE_WRITABLE = [/^\/customers$/, /^\/orders$/, /^\/orders\/[0-9a-f-]{36}\/invoice$/, /^\/orders\/[0-9a-f-]{36}\/cancel$/,
  /^\/workshop-orders\/[0-9a-f-]{36}\/send$/];
export function isInvoiceWork(req: Request): boolean {
  const said = req.get(INVOICE_WORK_HEADER);
  if (!said || said.length !== INVOICE_WORK_SECRET.length || said !== INVOICE_WORK_SECRET) return false;
  const from = req.socket?.remoteAddress ?? '';
  return LOOPBACK.has(from) && req.method === 'POST' && INVOICE_WRITABLE.some((r) => r.test(req.path));
}
