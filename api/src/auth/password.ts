import bcrypt from 'bcryptjs';
import { randomInt } from 'node:crypto';
import { guessable } from './guessable.js';

/**
 * bcrypt at cost 12.
 *
 * Cost is the whole point of the algorithm: it is what makes a stolen
 * table expensive to attack. 12 is roughly a quarter-second on Render's
 * small instance — unnoticeable on a login, ruinous in bulk.
 */
const COST = 12;

export const hashPassword = (plain: string) => bcrypt.hash(plain, COST);

/**
 * Always runs a real comparison, even for a username that does not
 * exist, so the time taken cannot be used to discover which usernames
 * are real. The caller passes this placeholder when there is no user.
 */
export const DUMMY_HASH = '$2a$12$C6UzMDM.H6dfI/f/IKcEe.Kb2X5m5g5xPjJ8Wm7z6QhQvT6b0Z2Ke';

export async function verifyPassword(plain: string, hash: string | null): Promise<boolean> {
  const ok = await bcrypt.compare(plain, hash || DUMMY_HASH);
  return hash ? ok : false;
}

/**
 * The floor, not a policy lecture.
 *
 * Long beats complicated: a passphrase of four words outlasts
 * "Pa55w0rd!". v161 (OWASP, the owner's answer of 22 October): eight
 * characters at least, and none of the passwords anyone tries first
 * (auth/guessable.ts). A password set before stays good until it is
 * next changed: signing in never checks it against this rule.
 */
export const PASSWORD_MIN = 8;

export function passwordProblem(plain: string, username?: string): string | null {
  if (plain.length < PASSWORD_MIN) return `Use at least ${PASSWORD_MIN} characters.`;
  if (plain.length > 200) return 'That is longer than 200 characters.';
  if (guessable(plain)) return 'That password is one of the first anyone tries.';
  if (username && plain.toLowerCase().includes(username.toLowerCase())) {
    return 'The password cannot contain the username.';
  }
  return null;
}

/**
 * A readable temporary password for a reset the office reads out over
 * the phone. Ambiguous characters are left out on purpose: nobody can
 * hear the difference between O and 0, and a password that gets
 * mistyped three times is a support call.
 */
const ALPHABET = 'abcdefghijkmnpqrstuvwxyz23456789';
export function temporaryPassword(): string {
  const pick = () => ALPHABET[randomInt(0, ALPHABET.length)];
  const block = () => Array.from({ length: 4 }, pick).join('');
  return `${block()}-${block()}-${block()}`;
}
