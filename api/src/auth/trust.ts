import type { Request } from 'express';
import type { PoolClient } from 'pg';
import { pool } from '../db/pool.js';
import { ApiError } from '../lib/errors.js';
import { checkResetCode, normaliseCode } from './resetCode.js';

/**
 * v192.11 — ONE PASSKEY A SESSION (the owner, 2 November: "make the passkey … more convenient").
 *
 * Before, a Senior Manager confirmed with their passkey at sign-in and then again, every five minutes, for each routine
 * piece of admin; the five-minute key lived in the server's memory, so every update to Ops asked again. Now the session
 * itself remembers the passkey: confirmed at sign-in (or with "Use fingerprint or PIN" later), routine admin on that
 * device does not ask again until they sign out or 12 hours pass. It is on the session's row, so an update keeps it.
 *
 * Routine (asks once a session): a staff password reset, adding or taking off a manager, a login's passkeys reset, a
 * passkey of one's own added or taken off. Asked every time, never by the session (unchanged): Erase, Start fresh, its
 * restore, the launch reset, "Ask everyone for a new password", and the password manager.
 */
export const TRUST_HOURS = 12;
/** What a screen sends where a code is asked, when the session's passkey holds. Never a code anyone could type. */
export const TRUSTED_MARK = 'TRUSTED';

/** This session confirmed by passkey now: 12 hours, never past the session's own end. */
export async function trustSession(c: Pick<PoolClient, 'query'> | null, sessionId: string | undefined): Promise<Date | null> {
  if (!sessionId) return null;
  const { rows } = await (c ?? pool).query<{ passkey_until: Date }>(
    `update ops.sessions set passkey_until = least(expires_at, now() + make_interval(hours => $2))
      where id = $1 and revoked_at is null returning passkey_until`, [sessionId, TRUST_HOURS]);
  return rows[0]?.passkey_until ?? null;
}

export const trustedNow = (req: Request): boolean => !!req.passkeyUntil && req.passkeyUntil.getTime() > Date.now();
/** For the screens: until when, or null. */
export const trustedUntil = (req: Request): string | null => (trustedNow(req) ? req.passkeyUntil!.toISOString() : null);

/**
 * Routine admin: the session's passkey holds, or the authorisation code (or a passkey's five-minute key) as before.
 * A screen that sent TRUSTED after the session's passkey ran out is asked for the passkey again — never counted as a
 * wrong code, which five times over would lock the code.
 */
export function checkCodeOrTrusted(req: Request, supplied: unknown): void {
  if (trustedNow(req)) return;
  if (normaliseCode(supplied) === TRUSTED_MARK) {
    throw new ApiError(403, 'passkey_needed', 'Your passkey confirmation has ended: confirm with your passkey again.');
  }
  checkResetCode(req.user!.id, supplied);
}
