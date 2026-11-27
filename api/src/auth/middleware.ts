import type { NextFunction, Request, Response } from 'express';
import { ACTIVE_HEADER, loadSession, revokeSession, SESSION_COOKIE, clearSessionCookie, touchActive } from './session.js';
import { CAN, branchScope, inventoryOnly, isWorkshop, type Capability, type Principal } from './roles.js';
import { freshAuthority } from '../services/authorityStore.js';
import { ApiError, forbidden, unauthorised } from '../lib/errors.js';
import { pool, dbNow } from '../db/pool.js';
import { idleMinutes, outOfHours } from './hours.js';
import { bearerOf, isRewardsPath, loadRewardsSession } from './rewardsSession.js';
import { AUTO_DISPATCHER, INTERNAL_HEADER, INTERNAL_READER, INTERNAL_WRITE_HEADER, INVOICE_WORKER, INVOICE_WORK_HEADER, isInternalRead, isInternalWrite, isInvoiceWork } from './internal.js';

declare global {
  // eslint-disable-next-line @typescript-eslint/no-namespace
  namespace Express {
    interface Request {
      user?: Principal;
      sessionId?: string;
      /** v142: the cookie's session ended here for inactivity (said on the sign-in screen). */
      sessionEnded?: 'idle';
      /** Set when the office is closed to this person right now. */
      closedBecause?: string | null;
      /** v192.11: until when this session's passkey confirmation holds for routine admin (auth/trust.ts). */
      passkeyUntil?: Date | null;
    }
  }
}

/**
 * Reads the cookie and attaches the person behind it. Does not reject:
 * a few endpoints (login, health) are open, and the rejecting is done
 * by requireAuth so that every protected route says so out loud.
 */
export async function attachUser(req: Request, res: Response, next: NextFunction) {
  /* Puriflow Rewards (the owner, 11 November 2026): under /rewards only its own bearer token is read, never the
     office's cookie or the internal headers; and the token is read nowhere else (auth/rewardsSession.ts). */
  if (isRewardsPath(req.path)) {
    const token = bearerOf(req);
    if (!token) return next();
    const loaded = await loadRewardsSession(token);
    if (!loaded) return next();
    req.user = loaded.user;
    req.rewards = loaded.session;
    req.closedBecause = loaded.closed;
    return next();
  }
  /* The server reading its own book for the nudges (auth/internal.ts). */
  if (req.get(INTERNAL_HEADER)) {
    if (isInternalRead(req)) { req.user = INTERNAL_READER; req.closedBecause = null; }
    return next();
  }
  /* v99: the automatic dispatch (auth/internal.ts) — three order paths, POST only. */
  if (req.get(INTERNAL_WRITE_HEADER)) {
    if (isInternalWrite(req)) { req.user = AUTO_DISPATCHER; req.closedBecause = null; }
    return next();
  }
  /* v178: the invoice reader (auth/internal.ts) — what turning a Zoho invoice into its work takes, POST only. */
  if (req.get(INVOICE_WORK_HEADER)) {
    if (isInvoiceWork(req)) { req.user = INVOICE_WORKER; req.closedBecause = null; }
    return next();
  }
  const id = req.cookies?.[SESSION_COOKIE];
  if (!id) return next();
  const loaded = await loadSession(id);
  if (!loaded) {
    /* Expired or revoked. Clearing it here stops the browser sending a
       dead cookie on every request for the next twelve hours. */
    clearSessionCookie(res);
    return next();
  }
  /* v142: since a reload keeps the sign-in, a session left on a shared computer ends after the office's
     inactivity time here too, not only on the screen that was open (two minutes' grace: the screen reports
     use with its next request, and signs itself out on time). */
  const idle = await idleMinutes();
  if (idle > 0 && loaded.idleSeconds > idle * 60 + 120) {
    await revokeSession(loaded.sessionId);
    clearSessionCookie(res);
    req.sessionEnded = 'idle';
    return next();
  }
  if (req.get(ACTIVE_HEADER)) touchActive(loaded.sessionId);
  req.user = loaded.user;
  req.sessionId = loaded.sessionId;
  req.passkeyUntil = loaded.passkeyUntil;
  req.closedBecause = await outOfHours(loaded.user.role, loaded.user.id);
  /* v216.11: Who may do what, as saved, before the route asks CAN (services/authorityStore.ts). */
  await freshAuthority();
  touchLastSeen(loaded.user.id);
  next();
}

/**
 * "Who is working in the system" to the nearest few minutes.
 *
 * This used to fire an UPDATE on ops.users for EVERY authenticated
 * request. With the office app polling every forty-five seconds from
 * several tabs, that is a write per read all day, on one row per
 * person — which also means row-level lock contention between a
 * user's own concurrent requests, on the hot path of every request
 * they make.
 *
 * Nobody needs last_seen_at to the second. Once every few minutes per
 * user gives the same answer on screen for a fraction of the writes,
 * and the in-memory record of when we last wrote costs nothing: if the
 * process restarts it simply writes once more than it needed to.
 */
const LAST_SEEN_EVERY_MS = 5 * 60_000;
const lastSeenWrittenAt = new Map<string, number>();

function touchLastSeen(userId: string) {
  const now = Date.now();
  const previous = lastSeenWrittenAt.get(userId) ?? 0;
  if (now - previous < LAST_SEEN_EVERY_MS) return;
  lastSeenWrittenAt.set(userId, now);
  void pool
    .query(`update ops.users set last_seen_at = now() where id = $1`, [userId])
    .catch(() => {
      /* Failed, so let the next request try again rather than waiting
         out the interval on a write that never happened. */
      lastSeenWrittenAt.delete(userId);
    });
}

/**
 * Puriflow Inventory's wall (v74).
 *
 * A login given Inventory alone must never read a customer, an order or
 * a statement. Most operations routes only ask "is somebody signed in?",
 * so rather than trusting forty routes to remember one more rule, this
 * runs once, before any of them: an inventory-only login reaches the
 * inventory and task routes and signing in and out, and every other
 * path answers 403 before its handler runs.
 */
/* v95: a stock-only login takes the Inventory tutorials, so its own
   training progress is reachable; the team's list stays Management's
   inside the route itself. v98: /assistant too — Clara offers a stock-only
   login its stock and the how-to guides, and nothing about customers
   (services/assistant/tools.ts). */
/* v116: and /usage/open, which counts the section opened by role and day
   (nothing about a customer); reading the counts (GET /usage) stays closed. */
/* v147 (the owner, 21 October: a new Inventory-only login "will not show the form"): the confidentiality undertaking
   every login signs before first use; who has signed stays a Senior Manager's (routes/undertaking.ts). */
/* v168 (the owner, 26 October): Team Chat for every Inventory login. */
const INVENTORY_ONLY_PATHS = ['/inventory', '/tasks', '/auth', '/health', '/nudges', '/training', '/assistant', '/usage/open', '/undertaking', '/chat', '/sops'];
/* v159: and the refills filled, which Production shows as their own line (routes/workshopOrders.ts: read only, by
   Inventory access). The orders themselves stay the office's. */
/* v192 (the owner, 2 November: the Workshop's orders reach the people who prepare them, in Inventory): the list and its
   steps — Preparing, Ready (how many were prepared), Ready undone, a problem — and the stock item a product is made as.
   Sending, taking back and telling the customer stay the office's. */
/* v192.2: and the switches that send orders to the Workshop by themselves, read only (Inventory → Settings → Workshop). */
const INVENTORY_ONLY_READS: [string, RegExp][] = [['GET', /^\/workshop-orders\/refills$/],
  ['GET', /^\/workshop-orders\/?$/], ['GET', /^\/workshop-orders\/auto$/],
  ['POST', /^\/workshop-orders\/[^/]+\/(start|ready|unready|problem)$/],
  ['PUT', /^\/workshop-orders\/product-items\/[^/]+$/]];
/* v148 (the owner, 21 October): a Workshop login sees its repairs, the stock and parts, and the team chat — nothing about
   a customer's money. Inventory it reads; its parts come off stock through the repair (routes/workshop.ts). */
/* v156: and the orders it prepares (routes/workshopOrders.ts: what to make and for whom, never money). */
/* v192: and its own device notifications (routes/nudges.ts: a person's own devices), so the tablet hears of an order. */
/* v218.2 (O6): the Service Book's dispensers, read-only (routes/serviceBook.ts gives a Workshop login nothing else). */
const WORKSHOP_PATHS = ['/workshop', '/workshop-orders', '/inventory', '/chat', '/auth', '/health', '/training', '/usage/open', '/undertaking', '/nudges', '/sops',
  '/service-book'];
const under = (p: string, bases: readonly string[]) => bases.some((base) => p === base || p.startsWith(`${base}/`));
/* v151 (the owner, 21 October): the Workshop also receives parts deliveries (with the supplier's invoice), records parts
   used or damaged, enters the count (the office finishes it), and orders parts from a supplier or from head office. Each
   route checks the rest (the place, the kind, who recorded it). */
const WORKSHOP_STOCK_WRITES: [string, RegExp][] = [
  ['POST', /^\/inventory\/receipts$/], ['POST', /^\/inventory\/receipts\/[^/]+\/void$/], ['PUT', /^\/inventory\/receipts\/[^/]+\/file$/],
  ['POST', /^\/inventory\/scan$/],
  ['POST', /^\/inventory\/moves$/], ['POST', /^\/inventory\/moves\/[^/]+\/void$/],
  ['POST', /^\/inventory\/counts$/], ['PUT', /^\/inventory\/counts\/[^/]+\/lines$/],
  ['POST', /^\/inventory\/pos$/], ['PATCH', /^\/inventory\/pos\/[^/]+$/], ['POST', /^\/inventory\/pos\/[^/]+\/(send|cancel)$/],
  ['POST', /^\/inventory\/branch-orders$/], ['POST', /^\/inventory\/branch-orders\/[^/]+\/(cancel|close)$/],
  /* v157: a supplier's document read for its delivery, and their codes remembered. */
  ['POST', /^\/inventory\/supplier-docs\/read$/], ['POST', /^\/inventory\/supplier-codes$/],
  /* v215.2 (Q1): whether a supplier's price rose by more than the warning, on the parts it orders and receives (writes
     nothing; the earlier price is not shown to it). */
  ['POST', /^\/inventory\/price-check$/]
];
export function inventoryGate(req: Request, _res: Response, next: NextFunction) {
  const u = req.user;
  if (u && isWorkshop(u)) {
    const p = req.path;
    if (!under(p, WORKSHOP_PATHS)) throw forbidden('This login opens the Workshop only.');
    if (under(p, ['/inventory']) && req.method !== 'GET' && !WORKSHOP_STOCK_WRITES.some(([m, re]) => m === req.method && re.test(p))) {
      throw forbidden('The Workshop does not change that here.');
    }
  } else if (u && inventoryOnly(u)) {
    if (!under(req.path, INVENTORY_ONLY_PATHS) && !INVENTORY_ONLY_READS.some(([m, re]) => m === req.method && re.test(req.path))) {
      throw forbidden('This login opens Puriflow Inventory only.');
    }
  }
  next();
}

export function requireAuth(req: Request, _res: Response, next: NextFunction) {
  if (!req.user) throw unauthorised();
  if (req.closedBecause) throw new ApiError(403, 'outside_hours', req.closedBecause);
  next();
}

/* There is deliberately no requireRole(). Every real rule in this
   system is a named capability, not a rank — see roles.ts. A route
   that asks "is this user at least a Supervisor?" scatters the rule;
   require_('override') keeps it in one line in one file. */

/** Named capability, so the rule lives in roles.ts and not in the route. */
export function require_(cap: Capability) {
  return (req: Request, _res: Response, next: NextFunction) => {
    if (!req.user) throw unauthorised();
    if (req.closedBecause) throw new ApiError(403, 'outside_hours', req.closedBecause);
    if (!CAN[cap](req.user)) {
      throw forbidden(`Your access does not cover this (${cap}).`);
    }
    next();
  };
}

/**
 * Branch enforcement, which is the half of authorisation that gets
 * forgotten.
 *
 * Checking the role answers "may they do this at all". This answers
 * "may they do it to *this* record" — and without it a Fourways admin
 * can read Ferndale's book simply by changing an id in the address bar.
 * Every route that names a branch calls this; every route that lists
 * applies branchScope() inside the query.
 */
export function assertBranch(user: Principal, branch: string | null | undefined, shared?: readonly string[] | null) {
  const scope = branchScope(user);
  if (scope === null) return;
  /* v138: a rental another branch also sees (customers.shared_with) is that branch's to work too. */
  if (shared?.includes(scope)) return;
  if (!branch) throw forbidden('This record has no branch, so only Management can work with it.');
  if (branch !== scope) {
    throw forbidden(`That record belongs to ${branch}. You are working in ${scope}.`);
  }
}

/** v138: the branches a customer is shared with — for a record (order, invoice, quotation…) that names its customer. */
export async function sharedWith(customerId: string | null | undefined, c: Pick<typeof pool, 'query'> = dbNow()): Promise<string[]> {
  if (!customerId) return [];
  const { rows } = await c.query<{ s: string[] }>('select shared_with as s from ops.customers where id = $1', [customerId]);
  return rows[0]?.s ?? [];
}

/** The value to put in a WHERE clause: null means no filter. */
export const scopeOf = (req: Request): string | null => branchScope(req.user!);
