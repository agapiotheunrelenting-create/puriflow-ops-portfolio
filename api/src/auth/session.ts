import type { Request, Response } from 'express';
import type { PoolClient } from 'pg';
import { createHash, randomBytes } from 'node:crypto';
import { pool } from '../db/pool.js';
import { config } from '../config.js';
import type { InventoryAccess, Principal, Role } from './roles.js';

/**
 * Sessions live in the database, not in the cookie.
 *
 * A signed token in the browser cannot be taken back: once issued it is
 * valid until it expires, whatever happens afterwards. A row can be
 * revoked, so "sign this person out everywhere, now" is one UPDATE —
 * which is exactly what a password reset, a lost tablet, or somebody
 * leaving needs. The cookie carries an opaque id and nothing else: no
 * role, no branch, nothing a browser could edit into a promotion.
 *
 * v161 (OWASP ASVS V3): the cookie's token is 32 random bytes, and the
 * table keeps only its SHA-256 (token_hash), so a copy of the database
 * holds no session anyone could use. The row's own id names the session
 * inside Ops (revoking, the branch it works). A cookie made before v161
 * was the row's id; migration 123 stored its hash, so it keeps working.
 */
export const tokenHash = (token: string) => createHash('sha256').update(token).digest('hex');
export const SESSION_COOKIE = 'pf_ops_session';

function cookieOptions(maxAgeMs?: number) {
  return {
    httpOnly: true,            // script on the page cannot read it, so XSS cannot steal it
    secure: config.cookieSecure,
    sameSite: config.cookieSameSite,
    path: '/',
    ...(maxAgeMs === undefined ? {} : { maxAge: maxAgeMs })
  } as const;
}

export interface LoadedSession {
  sessionId: string;
  user: Principal;
  expiresAt: Date;
  /** v142: seconds since the person last used the screen (a click or a key, not a background read). */
  idleSeconds: number;
  /** v192.11: until when this session's passkey confirmation holds for routine admin (auth/trust.ts); null: none. */
  passkeyUntil: Date | null;
}

export async function issueSession(
  c: PoolClient,
  userId: string,
  req: Request
): Promise<{ id: string; token: string; expiresAt: Date }> {
  const token = randomBytes(32).toString('base64url');
  const { rows } = await c.query<{ id: string; expires_at: Date }>(
    `insert into ops.sessions (user_id, expires_at, ip, user_agent, token_hash, device_id)
     values ($1, now() + ($2 || ' hours')::interval, $3, $4, $5, $6)
     returning id, expires_at`,
    /* The registered device it is signed in on (auth/devices.ts), so removing the device signs it out. */
    [userId, String(config.sessionHours), clientIp(req), (req.get('user-agent') ?? '').slice(0, 400), tokenHash(token), req.device?.id ?? null]
  );
  const row = rows[0];
  if (!row) throw new Error('session insert returned no row');
  return { id: row.id, token, expiresAt: row.expires_at };
}

/**
 * One query for the session and the person behind it.
 *
 * The role and branch are read fresh on every request rather than
 * copied into the cookie at login, so a demotion or a branch move takes
 * effect on the next click instead of at the next sign-in. An
 * deactivated user's live session stops working immediately for the
 * same reason.
 */
export async function loadSession(token: string): Promise<LoadedSession | null> {
  if (!looksLikeToken(token)) return null;
  const { rows } = await pool.query<{
    session_id: string;
    expires_at: Date;
    id: string;
    username: string;
    display_name: string;
    role: Role;
    branch: string | null;
    is_owner: boolean;
    inventory_access: InventoryAccess;
    job_title: string | null;
    acting_branch: string | null;
    acting_until: Date | null;
    idle_seconds: number;
    passkey_until: Date | null;
  }>(
    /* v135: a session working at another branch does so only while an
       approved grant for that branch lasts — checked here, on every request,
       so a grant ending or withdrawn takes effect on the next click. */
    `select s.id as session_id, s.expires_at,
            u.id, u.username, u.display_name, u.role, u.branch, u.is_owner, u.inventory_access, u.job_title,
            s.acting_branch, extract(epoch from now() - s.last_active_at)::int as idle_seconds, s.passkey_until,
            (select max(g.ends_at) from ops.branch_access g
              where g.user_id = u.id and g.branch = s.acting_branch and g.status = 'approved'
                and g.starts_at <= now() and g.ends_at > now()) as acting_until
       from ops.sessions s
       join ops.users u on u.id = s.user_id
      where s.token_hash = $1
        and s.revoked_at is null
        and s.expires_at > now()
        and u.active`,
    [tokenHash(token)]
  );
  const r = rows[0];
  if (!r) return null;
  /* Only a login tied to one branch works at another, and only on a grant. */
  const acting = r.branch !== null && r.acting_branch && r.acting_until ? r.acting_branch : null;
  return {
    sessionId: r.session_id,
    expiresAt: r.expires_at,
    idleSeconds: r.idle_seconds,
    passkeyUntil: r.passkey_until,
    user: {
      id: r.id,
      username: r.username,
      displayName: r.display_name,
      role: r.role,
      branch: acting ?? r.branch,
      ...(acting ? { homeBranch: r.branch, actingUntil: r.acting_until!.toISOString() } : {}),
      isOwner: r.is_owner,
      inventory: r.inventory_access,
      jobTitle: r.job_title ?? null
    }
  };
}

/* v142: the screen says "used since your last request" (ACTIVE_HEADER); written at most once a minute a session,
   as last_seen_at is, so a busy screen is not a write per click. */
export const ACTIVE_HEADER = 'X-Puriflow-Active';
const ACTIVE_EVERY_MS = 60_000;
const activeWrittenAt = new Map<string, number>();
export function touchActive(sessionId: string) {
  const now = Date.now();
  if (now - (activeWrittenAt.get(sessionId) ?? 0) < ACTIVE_EVERY_MS) return;
  activeWrittenAt.set(sessionId, now);
  if (activeWrittenAt.size > 5000) for (const [k, at] of activeWrittenAt) if (now - at > ACTIVE_EVERY_MS) activeWrittenAt.delete(k);
  void pool.query(`update ops.sessions set last_active_at = now() where id = $1`, [sessionId])
    .catch(() => activeWrittenAt.delete(sessionId));
}

export async function revokeSession(sessionId: string): Promise<void> {
  await pool.query(`update ops.sessions set revoked_at = now() where id = $1 and revoked_at is null`, [
    sessionId
  ]);
}

/** Everywhere, immediately. Used on a password change and on a reset. */
export async function revokeAllSessions(c: PoolClient, userId: string): Promise<number> {
  const { rowCount } = await c.query(
    `update ops.sessions set revoked_at = now() where user_id = $1 and revoked_at is null`,
    [userId]
  );
  /* Puriflow Rewards' devices too (auth/rewardsSession.ts): a password changed or reset ends them with the rest. */
  await c.query(`update rewards.sessions set revoked_at = now() where user_id = $1 and revoked_at is null`, [userId]);
  return rowCount ?? 0;
}

export function setSessionCookie(res: Response, token: string, expiresAt: Date) {
  res.cookie(SESSION_COOKIE, token, cookieOptions(Math.max(0, expiresAt.getTime() - Date.now())));
}
export function clearSessionCookie(res: Response) {
  res.clearCookie(SESSION_COOKIE, cookieOptions());
}

/**
 * Behind Render's proxy the socket address is the proxy, so the real
 * client is the first hop in X-Forwarded-For. Trusting the whole header
 * would let a caller write their own address; the first entry is the
 * one the edge itself appended.
 */
/* Expired sessions were never deleted (only idempotency keys were), so
   the table grew by every sign-in ever made. A week after expiry a row
   has nothing left to say. */
export async function pruneSessions(): Promise<number> {
  const { rowCount } = await pool.query(
    `delete from ops.sessions where expires_at < now() - interval '7 days'`);
  return rowCount ?? 0;
}

export function clientIp(req: Request): string | null {
  /* req.ip, not the first X-Forwarded-For entry. The app trusts one hop
     (app.ts: trust proxy 1), so Express takes the address the proxy
     appended — the one it saw the connection come from — and ignores
     anything the caller wrote in front of it. The first entry is the
     caller's to set: with it, a rotating header walked past the login
     and request limits, and a spoofed one could lock an office out. */
  const ip = req.ip || req.socket?.remoteAddress || '';
  /* inet rejects anything that is not an address, and ::ffff:1.2.3.4
     is valid but unhelpful in a log. */
  const v4 = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/.exec(ip);
  const clean = v4?.[1] ?? ip;
  return /^[0-9a-fA-F:.]+$/.test(clean) && clean.length > 2 ? clean : null;
}

/* A token made since v161 (43 characters of base64url), or a row id from before (a uuid). */
const looksLikeToken = (v: unknown): v is string => typeof v === 'string' && /^[A-Za-z0-9_-]{32,64}$/.test(v);
