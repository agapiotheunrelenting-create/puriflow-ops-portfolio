import type { NextFunction, Request, Response } from 'express';
import { config } from '../config.js';

/**
 * One error shape for the whole API.
 *
 * Every failure comes back as { error: { code, message, fields? } }, so
 * the client never has to guess whether it got a string, an object, or
 * HTML from a proxy. `fields` names the input that failed, which is the
 * difference between "invalid request" and a form that can highlight
 * the box with the problem in it.
 */
export class ApiError extends Error {
  /** v214: figures a screen needs to show a warning (Inventory's "beyond available" shortfall), beside the words. */
  detail?: unknown;
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
    readonly fields?: Record<string, string>
  ) {
    super(message);
  }
}

export const badRequest = (message: string, fields?: Record<string, string>) =>
  new ApiError(400, 'invalid_request', message, fields);
export const unauthorised = (message = 'Sign in to continue.') =>
  new ApiError(401, 'unauthorised', message);
export const forbidden = (message: string) => new ApiError(403, 'forbidden', message);
export const notFound = (what: string) => new ApiError(404, 'not_found', `${what} not found.`);
export const conflict = (message: string) => new ApiError(409, 'conflict', message);

/**
 * Things the body parser throws before any route is reached.
 *
 * Express's JSON parser raises a SyntaxError for malformed input and
 * an entity.too.large for an oversized one. Both were falling through
 * to the catch-all and coming back as 500 — which is wrong twice
 * over: it tells the caller the server broke when the REQUEST was at
 * fault, and it buries the fact in the same log line as a genuine
 * fault, so the one place you look for real trouble fills with other
 * people's typos.
 */
function bodyParserFault(err: unknown): ApiError | null {
  const e = err as { type?: string; status?: number; limit?: number };
  if (!e || typeof e.type !== 'string') return null;
  if (e.type === 'entity.parse.failed') {
    return badRequest('That request body is not valid JSON.');
  }
  if (e.type === 'entity.too.large') {
    return new ApiError(
      413,
      'too_large',
      'That request is larger than this system accepts. Photos and signatures belong in the Driver App, not here.'
    );
  }
  if (e.type === 'encoding.unsupported' || e.type === 'charset.unsupported') {
    return badRequest('That request used an encoding this system does not read.');
  }
  return null;
}

/**
 * Postgres said no, and it was the caller's fault.
 *
 * ── The root cause this exists to fix ────────────────────────────────
 * The schema enforces real business rules — money cannot be negative,
 * an email belongs to one account, a branch must exist, a customer is
 * imported once. Those rules are RIGHT to be in the database: they
 * hold whatever code is written later. But a violation arrived here as
 * an unrecognised exception and went out as 500 "something went wrong
 * on our side", which is untrue and unactionable. The office typed a
 * duplicate email and was told the server was broken.
 *
 * The obvious fix is a try/catch in every route. That is seven catches
 * today and a forgotten one tomorrow, and it puts the same knowledge
 * in seven places. This is the one place instead: every constraint the
 * schema carries is named here once, and a route that adds a new one
 * inherits the handling.
 *
 * Anything NOT recognised still falls through to 500, deliberately. A
 * constraint nobody has named is a bug in this file, and it should
 * look like a bug rather than be smoothed over.
 */
const CONSTRAINT_MESSAGES: Record<string, { status: number; code: string; message: string; field?: string }> = {
  customers_email_lower: {
    status: 409, code: 'duplicate_email', field: 'email',
    message: 'That email address is already on another customer account.'
  },
  customers_legacy: {
    status: 409, code: 'already_imported', field: 'legacyId',
    message: 'A customer with that reference has already been imported.'
  },
  customers_mode_matches_line: {
    status: 400, code: 'invalid_request', field: 'serviceMode',
    message: 'A rental or refill account must say whether it is exchange or refill; a treatment or branded account must not.'
  },
  users_username_key: {
    status: 409, code: 'duplicate_username', field: 'username',
    message: 'That username is already taken.'
  },
  orders_ref_key: {
    status: 409, code: 'duplicate_reference',
    message: 'That order reference already exists.'
  },
  bottle_movements_one_per_order: {
    status: 409, code: 'already_recorded',
    message: 'Bottles have already been recorded against that order.'
  },
  charges_one_per_order_kind: {
    status: 409, code: 'already_charged',
    message: 'That charge has already been raised against this order.'
  },
  /* v214 (INV-08): one key a save — a retry of a stock save already on the book. */
  inv_transfers_save_key: { status: 409, code: 'already_saved', message: 'That was saved already.' },
  inv_moves_save_key: { status: 409, code: 'already_saved', message: 'That was saved already.' },
  inv_receipts_save_key: { status: 409, code: 'already_saved', message: 'That was saved already.' },
  inv_productions_save_key: { status: 409, code: 'already_saved', message: 'That was saved already.' },
  inv_branch_orders_save_key: { status: 409, code: 'already_saved', message: 'That was saved already.' }
};

/* CHECK constraints, named by what the office would call the field.
   Every name below was read off pg_constraint rather than guessed —
   a map keyed on a constraint that does not exist is a fix that never
   fires and nobody notices. */
const CHECK_MESSAGES: Record<string, { field: string; message: string }> = {
  charges_amount_check:        { field: 'amount',      message: 'A charge cannot be negative.' },
  payments_amount_check:       { field: 'amount',      message: 'A payment must be more than nothing.' },
  credits_amount_check:        { field: 'amount',      message: 'A credit must be more than nothing.' },
  customers_monthly_fee_check: { field: 'monthlyFee',  message: 'A monthly fee cannot be negative.' },
  customers_distance_km_check: { field: 'distanceKm',  message: 'A distance cannot be negative.' },
  orders_charge_check:         { field: 'charge',      message: 'An order charge cannot be negative.' },
  order_items_qty_check:       { field: 'qty',         message: 'A quantity must be at least one.' },
  customers_status_check:      { field: 'status',      message: 'That is not a status this system uses.' },
  bottle_movements_delivered_check: { field: 'delivered', message: 'A bottle count cannot be negative.' },
  bottle_movements_collected_check: { field: 'collected', message: 'A bottle count cannot be negative.' }
};

/* Plain words for the tables a stale pointer most often names. Anything
   else reads as "a record"; the sentence still says what to do. */
const TABLE_WORDS: Record<string, string> = {
  invoices: 'an invoice', orders: 'an order', customers: 'a customer', payments: 'a payment',
  charges: 'a charge', credits: 'a credit', expenses: 'an expense', quotations: 'a quotation',
  suppliers: 'a supplier', users: 'a login', customer_identities: 'a customer',
  inv_items: 'a stock item', inv_locations: 'a stock place', inv_purchase_orders: 'a purchase order',
  inv_receipts: 'a stock delivery', bank_lines: 'a bank line', cash_ups: 'a cash-up',
  cash_deposits: 'a deposit', card_batches: 'a card figure'
};

/** A database refusal in the office's words (null for anything else). Also read by v192.9.2's refused-completion notice. */
export function databaseFault(err: unknown): ApiError | null {
  const e = err as { code?: string; constraint?: string; detail?: string; column?: string; table?: string };
  if (!e || typeof e.code !== 'string') return null;

  /* 23505 unique_violation */
  if (e.code === '23505') {
    const known = e.constraint ? CONSTRAINT_MESSAGES[e.constraint] : undefined;
    if (known) {
      return new ApiError(known.status, known.code, known.message,
        known.field ? { [known.field]: known.message } : undefined);
    }
    return conflict('That already exists.');
  }

  /* 23514 check_violation — a value the business rules do not allow. */
  if (e.code === '23514') {
    const known = e.constraint ? CHECK_MESSAGES[e.constraint] : undefined;
    if (known) return badRequest(known.message, { [known.field]: known.message });
    const named = e.constraint ? CONSTRAINT_MESSAGES[e.constraint] : undefined;
    if (named) return new ApiError(named.status, named.code, named.message,
      named.field ? { [named.field]: named.message } : undefined);
    return badRequest('That value is not one this system accepts.');
  }

  /* 23503 foreign_key_violation — pointing at something that is not there
     any more (deleted or voided on another screen), or removing what another
     record still uses. Postgres' detail names the table, so the words come
     from it generically — no per-constraint map to go stale. */
  if (e.code === '23503') {
    if (e.constraint?.includes('branch')) {
      return badRequest('That is not a branch this business has.', { branch: 'Unknown branch.' });
    }
    const detail = String(e.detail ?? '');
    const gone = /is not present in table "([^"]+)"/.exec(detail)?.[1];
    const held = /is still referenced from table "([^"]+)"/.exec(detail)?.[1];
    if (held !== undefined && gone === undefined) {
      return conflict(`It cannot be removed: ${TABLE_WORDS[held] ?? 'another record'} still uses it.`);
    }
    const what = (gone !== undefined && TABLE_WORDS[gone]) || 'a record';
    return badRequest(`That refers to ${what} that is no longer in Ops. Reload the page and try again.`);
  }

  /* 23502 not_null_violation */
  if (e.code === '23502') {
    const field = e.column ?? 'a required field';
    return badRequest(`${field} is required.`, { [field]: 'Required.' });
  }

  /* 22P02 invalid_text_representation — usually a malformed id. */
  if (e.code === '22P02') return badRequest('That is not a valid id.');

  /* 22003 numeric_value_out_of_range */
  if (e.code === '22003') return badRequest('That number is larger than this system stores.');

  /* P0001 raise_exception — our own triggers, which already carry a
     sentence written for a person. */
  if (e.code === 'P0001') {
    const message = (err as { message?: string }).message ?? 'That change is not allowed.';
    return conflict(message);
  }

  return null;
}

/** Last in the chain. Nothing below it should throw. */
export function errorHandler(err: unknown, _req: Request, res: Response, _next: NextFunction) {
  /* v216.10.5: a list's "not changed" tag (services/dataVersion.ts) is set before the list is built; a refusal never carries
     it, so a browser never keeps a refusal as the list. */
  if (!res.headersSent) { res.removeHeader('ETag'); res.removeHeader('Cache-Control'); }
  const translated = bodyParserFault(err) ?? databaseFault(err);
  if (translated) {
    return res.status(translated.status).json({
      error: {
        code: translated.code,
        message: translated.message,
        ...(translated.fields ? { fields: translated.fields } : {})
      }
    });
  }

  if (err instanceof ApiError) {
    return res.status(err.status).json({
      error: { code: err.code, message: err.message, ...(err.fields ? { fields: err.fields } : {}),
        ...(err.detail !== undefined ? { detail: err.detail } : {}) }
    });
  }

  /* Anything unrecognised is a bug, and a bug that nobody sees is a bug
     that stays. In production this goes to the error monitor; in
     development the stack on the console is more use than a service. */
  console.error('[500]', err);
  if (config.sentryDsn) void reportToSentry(err);

  return res.status(500).json({
    error: {
      code: 'internal',
      /* Never the real message: an exception string can carry a table
         name, a query, or a fragment of somebody's data. */
      message: 'Something went wrong on our side. The office has been notified.'
    }
  });
}

/**
 * Minimal Sentry envelope over plain fetch rather than the SDK — the
 * SDK brings a large dependency tree for one POST, and this service
 * sends a handful of errors a week.
 */
async function reportToSentry(err: unknown) {
  try {
    const dsn = new URL(config.sentryDsn);
    const projectId = dsn.pathname.replace('/', '');
    const url = `${dsn.protocol}//${dsn.host}/api/${projectId}/store/`;
    const e = err instanceof Error ? err : new Error(String(err));
    await fetch(url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Sentry-Auth': `Sentry sentry_version=7, sentry_key=${dsn.username}, sentry_client=puriflow-ops/1.0`
      },
      body: JSON.stringify({
        platform: 'node',
        environment: config.env,
        level: 'error',
        /* v104: one Sentry project can take both apps' reports — this says which. */
        server_name: 'puriflow-ops',
        tags: { app: 'office-app' },
        exception: { values: [{ type: e.name, value: e.message, stacktrace: { frames: [] } }] },
        extra: { stack: e.stack }
      })
    });
  } catch {
    /* The error reporter failing must never become the error. */
  }
}
