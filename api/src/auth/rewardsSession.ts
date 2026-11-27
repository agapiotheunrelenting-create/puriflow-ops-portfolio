import type { Request } from 'express';
import type { PoolClient } from 'pg';
import { randomBytes } from 'node:crypto';
import { pool } from '../db/pool.js';
import { clientIp, tokenHash } from './session.js';
import type { InventoryAccess, Principal, Role } from './roles.js';
import { rewardsAccess } from '../services/rewards/hours.js';

/* ══════════════════════════════════════════════════════════════════
   Puriflow Rewards — its sign-in token (the owner, 11 November 2026)

   Rewards is a separate site on its own address. onrender.com is a public suffix, so the office's cookie is a
   third-party cookie there (Safari drops it), and the office's passkeys are bound to the office's address. Rewards
   therefore signs in with the person's own Ops username and password and holds a token of its own:

     · 32 random bytes; the table keeps only its SHA-256, like ops.sessions (a copy of the database holds no token);
     · accepted ONLY under /rewards (auth/middleware.ts) — it never opens the office, and the office's cookie never
       opens Rewards;
     · ends at today's lock (18:30), so the next morning starts with a sign-in; no inactivity sign-out in between
       (the owner's spec §8–9: no second sign-in during the working day);
     · the person's role, branch and whether the login is still active are read fresh on every request, so a
       demotion, a move or a deactivation takes effect on the next click;
     · revoked by signing out, by a Senior Manager (Settings → Devices), and with every office session on a password
       change or reset (auth/session.ts revokeAllSessions).
   ══════════════════════════════════════════════════════════════════ */

/* Case-blind, as Express's own routing is: /REWARDS reaches the same router, so it must get the same rules. */
export const isRewardsPath = (p: string) => { const l = p.toLowerCase(); return l === '/rewards' || l.startsWith('/rewards/'); };

export interface RewardsSession {
  sessionId: string;
  /** Where this person is working: their login's branch, or (a Senior Manager) the branch chosen at sign-in. */
  branch: string;
  expiresAt: Date;
  passUntil: Date | null;
}

declare global {
  // eslint-disable-next-line @typescript-eslint/no-namespace
  namespace Express {
    interface Request {
      rewards?: RewardsSession;
    }
  }
}

export async function issueRewardsSession(
  c: PoolClient,
  userId: string,
  branch: string,
  expiresAt: Date,
  req: Request
): Promise<{ id: string; token: string; expiresAt: Date }> {
  const token = randomBytes(32).toString('base64url');
  const { rows } = await c.query<{ id: string; expires_at: Date }>(
    `insert into rewards.sessions (user_id, token_hash, working_branch, expires_at, ip, user_agent)
     values ($1, $2, $3, $4, $5, $6) returning id, expires_at`,
    [userId, tokenHash(token), branch, expiresAt, clientIp(req), (req.get('user-agent') ?? '').slice(0, 400)]
  );
  return { id: rows[0]!.id, token, expiresAt: rows[0]!.expires_at };
}

const looksLikeToken = (v: unknown): v is string => typeof v === 'string' && /^[A-Za-z0-9_-]{40,64}$/.test(v);

export function bearerOf(req: Request): string | null {
  const h = req.get('authorization') ?? '';
  const m = /^Bearer\s+(\S+)$/i.exec(h.trim());
  return m && looksLikeToken(m[1]) ? m[1]! : null;
}

const lastUsedWrittenAt = new Map<string, number>();
function touchUsed(sessionId: string) {
  const now = Date.now();
  if (now - (lastUsedWrittenAt.get(sessionId) ?? 0) < 60_000) return;
  lastUsedWrittenAt.set(sessionId, now);
  if (lastUsedWrittenAt.size > 5000) for (const [k, at] of lastUsedWrittenAt) if (now - at > 60_000) lastUsedWrittenAt.delete(k);
  void pool.query('update rewards.sessions set last_used_at = now() where id = $1', [sessionId]).catch(() => lastUsedWrittenAt.delete(sessionId));
}

/** The person behind a token, read fresh, with whether Rewards is open to them now. Null: no such live token. */
export async function loadRewardsSession(token: string): Promise<{ user: Principal; session: RewardsSession; closed: string | null } | null> {
  const { rows } = await pool.query<{
    session_id: string; working_branch: string; expires_at: Date;
    id: string; username: string; display_name: string; role: Role; branch: string | null; is_owner: boolean;
    inventory_access: InventoryAccess; job_title: string | null;
  }>(
    `select s.id as session_id, s.working_branch, s.expires_at,
            u.id, u.username, u.display_name, u.role, u.branch, u.is_owner, u.inventory_access, u.job_title
       from rewards.sessions s
       join ops.users u on u.id = s.user_id
      where s.token_hash = $1 and s.revoked_at is null and s.expires_at > now() and u.active`,
    [tokenHash(token)]
  );
  const r = rows[0];
  if (!r) return null;
  const user: Principal = {
    id: r.id, username: r.username, displayName: r.display_name, role: r.role, branch: r.branch,
    isOwner: r.is_owner, inventory: r.inventory_access, jobTitle: r.job_title ?? null
  };
  const { closed, passUntil } = await rewardsAccess(r.role, r.id);
  touchUsed(r.session_id);
  return {
    user,
    session: { sessionId: r.session_id, branch: r.branch ?? r.working_branch, expiresAt: r.expires_at, passUntil },
    closed
  };
}

export async function revokeRewardsSession(sessionId: string, byName: string | null = null): Promise<void> {
  await pool.query(`update rewards.sessions set revoked_at = now(), revoked_by_name = $2 where id = $1 and revoked_at is null`, [sessionId, byName]);
}

/** Every Rewards device of a person — with their office sessions, on a password change or reset. */
export async function revokeAllRewardsSessions(c: PoolClient, userId: string): Promise<number> {
  const { rowCount } = await c.query(`update rewards.sessions set revoked_at = now() where user_id = $1 and revoked_at is null`, [userId]);
  return rowCount ?? 0;
}

/** A week after it ended a token row has nothing left to say; repeat-press answers are kept as long. */
export async function pruneRewards(): Promise<number> {
  const a = await pool.query(`delete from rewards.sessions where expires_at < now() - interval '7 days'`);
  const b = await pool.query(`delete from rewards.idempotency where created_at < now() - interval '7 days'`);
  return (a.rowCount ?? 0) + (b.rowCount ?? 0);
}
