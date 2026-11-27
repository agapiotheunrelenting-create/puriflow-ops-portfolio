import crypto from 'node:crypto';
import { ApiError } from '../lib/errors.js';

/**
 * The authorisation code a password reset asks for.
 *
 * A reset hands out a working password, so a signed-in Management screen
 * left open is not enough on its own: the person at it must also know
 * this code. It is checked here, on the server — a prompt only on the
 * screen could be skipped by anyone who can open the browser's tools.
 *
 * On a live system the code comes only from Render (PASSWORD_RESET_CODE).
 * A default written in the code would be known to everyone who can read
 * the repository, so with none set a live system refuses resets and says
 * which setting is missing. Render marks every service with RENDER=true,
 * which catches a service created by hand without NODE_ENV. Outside
 * Render the test copy uses 13100, as the Driver App's does.
 *
 * Capitals, spaces and dashes are ignored: "ab12 cd34" is what a phone
 * keyboard makes of a code printed as AB12-CD34.
 */
export const normaliseCode = (v: unknown) => String(v ?? '').toUpperCase().replace(/[^A-Z0-9]/g, '');

export function resetCodeFrom(env: Record<string, string | undefined>): string {
  const live = env.NODE_ENV === 'production' || env.RENDER === 'true';
  return normaliseCode(env.PASSWORD_RESET_CODE) || (live ? '' : '13100');
}

const CODE = resetCodeFrom(process.env);
export const resetCodeMissing = !CODE;

/* Five wrong in a row lock resets for that manager for fifteen minutes:
   the code is short enough to type, so it must not be short enough to
   guess. Kept in memory — the office runs one server, and a restart
   (a deploy) clearing it is harmless. */
const WRONG_LIMIT = 5;
const LOCK_MS = 15 * 60_000;
const wrong = new Map<string, { n: number; until: number }>();

/**
 * Throws unless `supplied` is the code. The error for the wrong attempt
 * that locks resets carries `locked: true`, so the caller can tell
 * Management — five wrong codes in a row is somebody guessing.
 */
export function checkResetCode(managerId: string, supplied: unknown): void {
  /* v135: a confirmation by passkey (fingerprint, face or the device's PIN) stands in for the code,
     for five minutes, for the person who gave it (auth/passkeys.ts). */
  if (stepUpValid(managerId, supplied)) return;
  if (!CODE) {
    throw new ApiError(
      503,
      'reset_code_not_set',
      'Password resets are switched off: set PASSWORD_RESET_CODE (the authorisation code) on the office service in Render.'
    );
  }
  const now = Date.now();
  const rec = wrong.get(managerId);
  if (rec && rec.until > now) {
    const mins = Math.ceil((rec.until - now) / 60_000);
    throw new ApiError(429, 'reset_code_locked',
      `Too many wrong authorisation codes. Resets are locked for ${mins} more minute${mins === 1 ? '' : 's'}.`);
  }
  const given = normaliseCode(supplied);
  if (!given) {
    throw new ApiError(400, 'invalid_request', 'Enter the authorisation code.', { code: 'Enter the authorisation code.' });
  }
  const a = Buffer.from(given);
  const b = Buffer.from(CODE);
  if (a.length === b.length && crypto.timingSafeEqual(a, b)) {
    wrong.delete(managerId);
    return;
  }
  /* A lock that has run out starts the count again. */
  const n = (rec && rec.until && rec.until <= now ? 0 : rec?.n ?? 0) + 1;
  const locks = n >= WRONG_LIMIT;
  wrong.set(managerId, { n, until: locks ? now + LOCK_MS : 0 });
  throw Object.assign(
    new ApiError(403, 'wrong_reset_code',
      locks
        ? 'That authorisation code is not correct. That was the fifth wrong one: resets are locked for 15 minutes.'
        : 'That authorisation code is not correct.',
      { code: 'Not correct.' }),
    { locked: locks }
  );
}

/* ── v135: a passkey in place of the code (the owner's pre-launch brief, §24–26) ──
   Confirmed on the person's own device (fingerprint, face or PIN, through the
   browser: no fingerprint ever reaches Ops), the server hands back a short
   key that is good for five minutes, for that person only, wherever the
   authorisation code is asked for. Kept in memory: a restart asks again. */
const STEP_UP_MS = 5 * 60_000;
const STEP_UP_PREFIX = 'PASSKEY';
const stepUps = new Map<string, { userId: string; until: number }>();
export function grantStepUp(userId: string): { key: string; until: number } {
  const now = Date.now();
  for (const [k, v] of stepUps) if (v.until <= now) stepUps.delete(k);
  const key = `${STEP_UP_PREFIX}${crypto.randomBytes(20).toString('hex').toUpperCase()}`;
  const until = now + STEP_UP_MS;
  stepUps.set(key, { userId, until });
  return { key, until };
}
/** v136: a passkey's key, and nothing else (the owner's password vault takes no typed code). */
export const passkeyKeyValid = (userId: string, supplied: unknown) => stepUpValid(userId, supplied);
/** v192.11: the same, used up by the asking — the password manager asks the device again for every opening. */
export function spendPasskeyKey(userId: string, supplied: unknown): boolean {
  if (!stepUpValid(userId, supplied)) return false;
  stepUps.delete(normaliseCode(supplied));
  return true;
}
function stepUpValid(userId: string, supplied: unknown): boolean {
  const given = normaliseCode(supplied);
  if (!given.startsWith(STEP_UP_PREFIX)) return false;
  const v = stepUps.get(given);
  return !!v && v.userId === userId && v.until > Date.now();
}
