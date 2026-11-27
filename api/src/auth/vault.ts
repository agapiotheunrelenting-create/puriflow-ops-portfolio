import { createCipheriv, createDecipheriv, createHash, randomBytes } from 'node:crypto';
import type { PoolClient } from 'pg';
import { pool } from '../db/pool.js';

/**
 * v192.11 — THE OWNER'S PASSWORD MANAGER (the owner, 2 November: "Password manager, I choose B").
 *
 * What it keeps (option B): the passwords the office ISSUES — a new login's first password and a reset, in Ops and
 * in the Driver App — and the business's own accounts (Zoho, the bank, RoboTill …) that the owner types in. A password
 * a person chooses for themselves is NOT kept: the entry then says "chose their own", and a reset gets the owner in.
 * That keeps v161's rule (nobody's own password is held anywhere) and still means the owner never loses an issued one.
 *
 * Sealed with AES-256-GCM under PASSWORD_VAULT_KEY, a Render setting that is never in the database or the code (the
 * same setting, and the same format, as the Driver App): a copy of the database alone opens nothing. Without the key
 * nothing is kept, and Settings → Passwords says so. The owner opens one with a fresh passkey confirmation each time
 * (routes/vault.ts), and every opening is recorded in ops.vault_reads, which the database never lets anyone change.
 */
const PREFIX = 'v1';
function key(): Buffer | null {
  const raw = (process.env.PASSWORD_VAULT_KEY ?? '').trim();
  return raw.length >= 16 ? createHash('sha256').update(raw).digest() : null;
}
export const vaultOn = () => key() !== null;

export function seal(plain: string): string {
  const k = key();
  if (!k) throw new Error('PASSWORD_VAULT_KEY is not set.');
  const iv = randomBytes(12);
  const c = createCipheriv('aes-256-gcm', k, iv);
  const body = Buffer.concat([c.update(plain, 'utf8'), c.final()]);
  return [PREFIX, iv.toString('base64'), c.getAuthTag().toString('base64'), body.toString('base64')].join('.');
}

/** The plain text, or null when it cannot be opened (sealed under another key, or not a sealed value at all). */
export function unseal(sealed: string | null | undefined): string | null {
  const k = key();
  const [v, iv, tag, body] = String(sealed ?? '').split('.');
  if (!k || v !== PREFIX || !iv || !tag || !body) return null;
  try {
    const d = createDecipheriv('aes-256-gcm', k, Buffer.from(iv, 'base64'));
    d.setAuthTag(Buffer.from(tag, 'base64'));
    return Buffer.concat([d.update(Buffer.from(body, 'base64')), d.final()]).toString('utf8');
  } catch { return null; }
}

type Q = Pick<PoolClient, 'query'>;
export interface Issued {
  kind: 'office' | 'driver';
  /** office: the login's id; driver: its login code. */
  ref: string;
  title: string;
  username: string;
  role: string | null;
  how: 'given' | 'reset';
  byName: string | null;
}
/** An issued password, kept for the owner (the newest replaces the last). Nothing at all when the vault is off. */
export async function keepIssued(c: Q | null, e: Issued, plain: string): Promise<boolean> {
  if (!vaultOn()) return false;
  return keepSealed(c, e, seal(plain));
}
/** The same, from a value the Driver App sealed under the same key (checked to open before it is kept). */
export async function keepSealed(c: Q | null, e: Issued, sealed: string): Promise<boolean> {
  if (!vaultOn() || unseal(sealed) === null) return false;
  await (c ?? pool).query(
    `insert into ops.vault_entries (kind, ref, title, username, role, sealed, how, set_at, set_by_name)
     values ($1, $2, $3, $4, $5, $6, $7, now(), $8)
     on conflict (kind, ref) where ref is not null do update set title = excluded.title, username = excluded.username, role = excluded.role,
       sealed = excluded.sealed, how = excluded.how, set_at = now(), set_by_name = excluded.set_by_name,
       superseded_at = null, superseded_how = null`,
    [e.kind, e.ref, e.title.slice(0, 120), e.username, e.role, sealed, e.how, e.byName]);
  return true;
}
/** The person chose their own since: the kept one no longer opens anything, and the entry says so. */
export async function supersede(c: Q | null, kind: 'office' | 'driver', ref: string, how: string): Promise<void> {
  await (c ?? pool).query(
    `update ops.vault_entries set superseded_at = now(), superseded_how = $3 where kind = $1 and ref = $2 and superseded_at is null`,
    [kind, ref, how]);
}
