import type { Request, Response } from 'express';
import { createHash, randomBytes } from 'node:crypto';
import { config } from '../config.js';
import { atLeast, type Role } from './roles.js';

/**
 * v161 — a passkey after the password, for Managers and Senior Managers (OWASP ASVS V2.2; the owner's answer of
 * 22 October: "Management + Senior Managers").
 *
 * The right password no longer opens Ops for these logins on its own: it opens a step, good for ten minutes, in
 * which the person confirms with their passkey (finger, face or the device's PIN). A login with no passkey on this
 * site adds one there and then, once. Only then is a session made, and everything after it — the password still
 * to choose, the undertaking, the email, the welcome — carries on exactly as before: none of it is kept on the
 * password or the passkey, so neither a new password nor a new passkey asks any of it again.
 *
 * The step is an httpOnly cookie the page cannot read, holding a random token; the server keeps only its hash, in
 * memory (one server; a restart asks for the password again). Five refused passkeys end the step.
 */
export const STEP_COOKIE = 'pf_ops_step';
const STEP_MS = 10 * 60_000;
const MAX_TRIES = 5;
const steps = new Map<string, { userId: string; until: number; tries: number }>();
const hashOf = (token: string) => createHash('sha256').update(token).digest('hex');
const sweep = () => { const now = Date.now(); for (const [k, v] of steps) if (v.until <= now) steps.delete(k); };

/** Whether this login confirms with a passkey after its password. SIGNIN_PASSKEY=false turns it off (the test copy). */
export const passkeyAtSignIn = (role: Role, chosen: boolean | null | undefined = true) =>
  config.signinPasskey && atLeast(role, 'Manager') && chosen !== false;
/** V9.1 S5: whether this login may choose (the step applies to its role at all). */
export const passkeyStepApplies = (role: Role) => config.signinPasskey && atLeast(role, 'Manager');

function cookieOptions(maxAge?: number) {
  return { httpOnly: true, secure: config.cookieSecure, sameSite: config.cookieSameSite, path: '/',
    ...(maxAge === undefined ? {} : { maxAge }) } as const;
}

export function startStep(res: Response, userId: string): void {
  sweep();
  const token = randomBytes(32).toString('base64url');
  steps.set(hashOf(token), { userId, until: Date.now() + STEP_MS, tries: 0 });
  res.cookie(STEP_COOKIE, token, cookieOptions(STEP_MS));
}

/** The step this browser is in, if any: who it is for, and the key its passkey challenge is kept under. */
export function stepOf(req: Request): { userId: string; key: string } | null {
  const token = req.cookies?.[STEP_COOKIE];
  if (typeof token !== 'string' || token.length < 20 || token.length > 100) return null;
  const key = hashOf(token);
  const s = steps.get(key);
  if (!s || s.until <= Date.now()) { steps.delete(key); return null; }
  return { userId: s.userId, key: `signin:${key}` };
}

/** A refused passkey: the fifth ends the step, and the password is asked again. */
export function stepRefused(req: Request): boolean {
  const token = req.cookies?.[STEP_COOKIE];
  const key = typeof token === 'string' ? hashOf(token) : '';
  const s = steps.get(key);
  if (!s) return true;
  s.tries += 1;
  if (s.tries >= MAX_TRIES) { steps.delete(key); return true; }
  return false;
}

export function endStep(req: Request, res: Response): void {
  const token = req.cookies?.[STEP_COOKIE];
  if (typeof token === 'string') steps.delete(hashOf(token));
  res.clearCookie(STEP_COOKIE, cookieOptions());
}
