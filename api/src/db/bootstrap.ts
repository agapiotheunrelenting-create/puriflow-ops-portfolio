/**
 * The branches, and the first Management login when there is none.
 *
 * Run by `npm run seed`, and at every start of the server (see
 * server.ts). Both halves are safe to repeat: a branch that exists is
 * left alone, and a Management login is created only when there is no
 * active one AND BOOTSTRAP_USERNAME / BOOTSTRAP_PASSWORD are set. So a
 * start can never create an account nobody asked for, and a restart
 * after the first sign-in changes nothing. Until that first sign-in,
 * BOOTSTRAP_PASSWORD keeps setting the first login's password, so a
 * mistyped one can be corrected from Render.
 *
 * It runs at start because the alternative was a Shell on the server
 * after the first deploy — a paid Render feature, and one more step
 * between the office and its first sign-in. Without the branches no
 * customer can be saved at all.
 */
import { createHash } from 'node:crypto';
import type { PoolClient } from 'pg';
import { withTransaction } from './pool.js';
import { config } from '../config.js';
import { hashPassword, passwordProblem } from '../auth/password.js';
import { revokeAllSessions } from '../auth/session.js';
import { notify } from '../services/notifications.js';

const BRANCHES = ['Dainfern', 'Ferndale'];

/* v192.9.1: the Driver App's own login (migration 005). Every driver's completion names it as having closed the
   order, and the database holds each order to a login that exists. It never signs in, so it is switched off, and
   Erase offered it among the switched-off logins (2 November: completions refused). Put back when missing; true if it
   was. */
export async function putBackSystemLogin(c: Pick<PoolClient, 'query'>): Promise<boolean> {
  const { rowCount } = await c.query(
    `insert into ops.users (id, username, display_name, role, branch, password_hash, active)
     values ('00000000-0000-4000-8000-0000000000ff', 'system:driver-app', 'Driver App', 'Admin', null, 'no-login', false)
     on conflict do nothing`);
  return (rowCount ?? 0) > 0;
}

export async function bootstrap(): Promise<string[]> {
  const summary: string[] = [];

  await withTransaction(async (c) => {
    for (const name of BRANCHES) {
      await c.query(`insert into ops.branches (name) values ($1) on conflict (name) do nothing`, [name]);
    }
    summary.push(`branches: ${BRANCHES.join(', ')}`);

    if (await putBackSystemLogin(c)) summary.push("the Driver App's own login was missing: put back");

    const username = (config.bootstrapUsername || '').trim().toLowerCase();
    const password = config.bootstrapPassword;

    /* The owner's way back in (v161: the password and the passkeys). Nobody can reset the owner's password —
       that is the point of an owner — so a forgotten one is reset from
       Render: OWNER_PASSWORD_RESET holds a new one-time password, set at
       the next start, to be replaced at sign-in. Each value works once
       (its hash is kept), so leaving the setting behind cannot keep
       resetting the password at every restart. */
    if (config.ownerPasswordReset) {
      const valueHash = createHash('sha256').update(config.ownerPasswordReset).digest('hex');
      const { rows: used } = await c.query(`select 1 from ops.owner_resets where value_hash = $1`, [valueHash]);
      const { rows: owner } = await c.query<{ id: string; username: string; display_name: string }>(
        `select id, username, display_name from ops.users where is_owner and active`
      );
      if (used.length) {
        summary.push('owner password: OWNER_PASSWORD_RESET already used once — delete it in Render');
      } else if (!owner[0]) {
        summary.push('owner password: no owner to reset');
      } else {
        const problem = passwordProblem(config.ownerPasswordReset, owner[0].username);
        if (problem) throw new Error(`OWNER_PASSWORD_RESET rejected: ${problem}`);
        await c.query(
          `update ops.users set password_hash = $2, password_changed_at = null where id = $1`,
          [owner[0].id, await hashPassword(config.ownerPasswordReset)]
        );
        await revokeAllSessions(c, owner[0].id);
        /* v161: the passkey asked after the password goes too — a lost phone is the other reason to be here. A new
           one is made at the next sign-in. */
        await c.query(`delete from ops.passkeys where user_id = $1`, [owner[0].id]);
        await c.query(`delete from ops.login_failures where lower(username) = lower($1)`, [owner[0].username]);
        await c.query(`insert into ops.owner_resets (value_hash) values ($1)`, [valueHash]);
        await notify(c, null, {
          category: 'logins',
          title: `Password reset from Render · ${owner[0].display_name}`,
          lines: ['The owner\'s password was set from OWNER_PASSWORD_RESET, and their passkeys taken off', 'Signed out everywhere; a new password and passkey at the next sign-in'],
          entity: 'user', entityId: owner[0].id
        });
        summary.push(`owner password: ${owner[0].username} reset from OWNER_PASSWORD_RESET — sign in with it, then delete the setting`);
      }
    }

    const { rows } = await c.query<{ n: string }>(
      `select count(*)::text as n from ops.users where role = 'Management' and active`
    );
    if (Number(rows[0]?.n ?? 0) > 0) {
      /* The first login, never yet signed into: BOOTSTRAP_PASSWORD still
         sets its password at each start. A first password mistyped into
         Render, or lost, is then put right from Render — change the
         setting, save, sign in — instead of leaving the office locked out
         of a system with one login. Once that login has been used, or has
         chosen its own password, it is never touched again. */
      if (username && password) {
        const { rows: first } = await c.query<{ id: string }>(
          `select id from ops.users
            where lower(username) = $1 and role = 'Management' and active
              and password_changed_at is null and last_seen_at is null`,
          [username]
        );
        if (first[0]) {
          const problem = passwordProblem(password, username);
          if (problem) throw new Error(`BOOTSTRAP_PASSWORD rejected: ${problem}`);
          await c.query(`update ops.users set password_hash = $2 where id = $1`, [
            first[0].id,
            await hashPassword(password)
          ]);
          /* A lock earned while the password was wrong would outlast the fix. */
          await c.query(`delete from ops.login_failures where lower(username) = $1`, [username]);
          summary.push(`management user: ${username} not signed into yet — first password set from BOOTSTRAP_PASSWORD`);
          return;
        }
      }
      summary.push('management user: already present, left alone');
      return;
    }

    if (!username || !password) {
      summary.push(
        'management user: NOT created — set BOOTSTRAP_USERNAME and BOOTSTRAP_PASSWORD and restart'
      );
      return;
    }
    const problem = passwordProblem(password, username);
    if (problem) throw new Error(`BOOTSTRAP_PASSWORD rejected: ${problem}`);

    /* The first manager is the owner (migration 016), titled Senior
       Management (v99, §26; migration 052 does the same for an owner
       already there). */
    await c.query(
      `insert into ops.users (username, display_name, role, branch, password_hash, is_owner, job_title)
       values ($1, $2, 'Management', null, $3, not exists (select 1 from ops.users where is_owner),
               case when not exists (select 1 from ops.users where is_owner) then 'Senior Management' end)
       on conflict (username) do nothing`,
      [username, 'Management', await hashPassword(password)]
    );
    summary.push(`management user: ${username} created (change the password at first sign-in)`);
  });

  return summary;
}
