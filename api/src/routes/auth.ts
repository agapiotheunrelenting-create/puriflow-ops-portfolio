import { Router, type Request, type Response } from 'express';
import { notify } from '../services/notifications.js';
import { z } from 'zod';
import { pool, withTransaction } from '../db/pool.js';
import { config } from '../config.js';
import { parse } from '../lib/validate.js';
import { badRequest, unauthorised, ApiError } from '../lib/errors.js';
import { audit } from '../lib/audit.js';
import { hashPassword, verifyPassword, passwordProblem, DUMMY_HASH } from '../auth/password.js';
import {
  issueSession,
  setSessionCookie,
  clearSessionCookie,
  revokeSession,
  revokeAllSessions,
  clientIp
} from '../auth/session.js';
import { requireAuth } from '../auth/middleware.js';
import { outOfHours } from '../auth/hours.js';
import { activePass, ANSWER_WITHIN_MINUTES, PASS_COLUMNS, shapeForAsker, statusOf, tokenMatches, type PassRow } from '../services/afterHours.js';
import { askForTime, minutesField, reasonField } from './afterHours.js';
import type { Principal, Role } from '../auth/roles.js';
import { rateLimit } from '../http/rateLimit.js';
import { ensureDevice } from '../auth/devices.js';
import { createHash, randomInt } from 'node:crypto';
import { endStep, passkeyAtSignIn, passkeyStepApplies, startStep, stepOf, stepRefused } from '../auth/signinStep.js';
import { trustSession } from '../auth/trust.js';
import { supersede } from '../auth/vault.js';
import { confirm, confirmOptions, passkeysOf, register, registrationOptions, siteOf } from '../auth/passkeys.js';
import { undertakingNeeded } from './undertaking.js';
import { looksLikeEmail, sendMail } from '../services/mail.js';

export const authRouter = Router();

/* Two limits, because they stop two different things. By address stops
   one machine grinding through passwords; by username stops a spread
   attempt against one account from many addresses. */
const byIp = rateLimit({
  windowMs: 15 * 60_000,
  max: config.loginIpMax,
  message: 'Too many sign-in attempts from this connection. Wait a few minutes.'
});

const credentials = z.object({
  username: z.string().trim().min(1, 'Enter your username.').max(80),
  password: z.string().min(1, 'Enter your password.').max(200)
});

export interface LoginRow {
  id: string;
  username: string;
  display_name: string;
  role: Role;
  branch: string | null;
  password_hash: string;
  active: boolean;
  password_changed_at: Date | null;
  is_owner: boolean;
  inventory_access: 'none' | 'both' | 'only';
  job_title: string | null;
  email: string | null;
  /** V9.1 S5: the person's own choice of the passkey after the password (migration 276). */
  passkey_at_signin?: boolean;
}

/** v136: what a login still has to do before using Ops: sign the undertaking (its version), give its email. */
async function firstUse(u: { id: string; is_owner: boolean; email: string | null }) {
  return { undertaking: await undertakingNeeded(u.id, u.is_owner), email: !u.email };
}

/**
 * The username and password, checked exactly as a sign-in checks them —
 * the lock after too many failures, the same answer whichever half was
 * wrong, the failure counted. Shared by signing in and by asking for
 * after-hours time (v93), so the second is no easier door than the first.
 */
export async function checkCredentials(username: string, password: string, ip: string | null): Promise<LoginRow> {
  const key = username.toLowerCase();

  /* Locked before the password is even looked at, so a locked account
     cannot be used as an oracle either. */
  const { rows: fails } = await pool.query<{ n: string }>(
    `select count(*)::text as n
       from ops.login_failures
      where lower(username) = $1
        and at > now() - ($2 || ' minutes')::interval`,
    [key, String(config.loginWindowMinutes)]
  );
  if (Number(fails[0]?.n ?? 0) >= config.loginMaxFailures) {
    throw new ApiError(
      429,
      'locked',
      `Too many failed attempts. This username is locked for ${config.loginWindowMinutes} minutes. ` +
        'Management can reset the password in Settings.'
    );
  }

  const { rows } = await pool.query<LoginRow>(
    `select id, username, display_name, role, branch, password_hash, active, password_changed_at, is_owner,
            inventory_access, job_title, email, passkey_at_signin
       from ops.users where lower(username) = $1`,
    [key]
  );
  const user = rows[0];

  /* The comparison runs whether or not the user exists, and the answer
     is the same either way: "check the username and password". Telling
     someone which half was wrong hands them half the answer. */
  let ok = await verifyPassword(password, user?.active ? user.password_hash : DUMMY_HASH);
  /* A password copied from a note often brings a space at either end,
     which nobody can see in a password box. The first password is
     stored without them (config.ts trims what is pasted into Render),
     so try once without them before calling it wrong. */
  if (!ok && user?.active && password.trim() && password.trim() !== password) {
    ok = await verifyPassword(password.trim(), user.password_hash);
  }
  if (!user || !user.active || !ok) {
    await pool.query(`insert into ops.login_failures (username, ip) values ($1, $2)`, [username, ip]);
    throw unauthorised('Check the username and password.');
  }
  return user;
}

authRouter.post('/login', byIp, async (req, res) => {
  const { username, password } = parse(credentials, req.body);
  const key = username.toLowerCase();
  const ip = clientIp(req);
  const user = await checkCredentials(username, password, ip);

  /* Right password, wrong time. Said plainly, after the password check
     so it tells a stranger nothing, and not counted as a failure. An
     approved after-hours pass (v93) lets its holder in. */
  const closed = await outOfHours(user.role, user.id);
  if (closed) throw new ApiError(403, 'outside_hours', closed);

  /* v161: a Manager or Senior Manager confirms with a passkey before a session is made (auth/signinStep.ts). The
     password was right, so its failures are cleared now; what they still have to do after (a password of their own,
     the undertaking, the email) is said when the passkey has confirmed it, from the same record as always. */
  if (passkeyAtSignIn(user.role, user.passkey_at_signin)) {
    await pool.query(`delete from ops.login_failures where lower(username) = $1`, [key]);
    startStep(res, user.id);
    return res.json({ step: { kind: 'passkey', enrol: !(await hasPasskeyHere(user.id, req.get('origin'))), name: user.display_name } });
  }
  await signedIn(req, res, user);
});

/** A session for a login whose sign-in is complete, and what the screen needs to carry on (the same answer whether a
    passkey was asked for or not). */
async function signedIn(req: Request, res: Response, user: LoginRow, opts: { passkey?: boolean } = {}) {
  const pass = await passNow(user.role, user.id);
  /* The device it is signed in on, registered by itself if it is not yet (auth/devices.ts). */
  await ensureDevice(req, res, user.id, user.display_name);
  const out = await withTransaction(async (c) => {
    /* A good login clears the count: the lock is there to slow an
       attacker, not to punish someone who mistyped twice. */
    await c.query(`delete from ops.login_failures where lower(username) = $1`, [user.username.toLowerCase()]);
    const session = await issueSession(c, user.id, req);
    /* v192.11: a sign-in confirmed with a passkey holds for routine admin for the session (auth/trust.ts). */
    if (opts.passkey) await trustSession(c, session.id);
    await c.query(`update ops.users set last_seen_at = now() where id = $1`, [user.id]);
    return session;
  });

  setSessionCookie(res, out.token, out.expiresAt);
  res.json({
    user: {
      id: user.id,
      username: user.username,
      displayName: user.display_name,
      role: user.role,
      branch: user.branch,
      isOwner: user.is_owner,
      /* v99 (§26): the title beside the name — words only, never a right. */
      jobTitle: user.job_title ?? null,
      /* Which workspaces this login opens (v74): none, both, only. */
      inventory: user.role === 'Management' ? 'both' : user.inventory_access,
      /* v136: their own email (a forgotten password is reset by it), and what they still have to do first. */
      email: user.email,
      firstUse: await firstUse(user)
    },
    expiresAt: out.expiresAt,
    /* A never-changed password is a seeded one. The office should be
       told once rather than left on it forever. */
    mustChangePassword: user.password_changed_at === null,
    /* v93: signed in on after-hours time — until when, and whose yes. */
    pass
  });
}

async function hasPasskeyHere(userId: string, origin: string | undefined): Promise<boolean> {
  try { return (await passkeysOf(userId, siteOf(origin).rpId)).length > 0; } catch { return false; }
}
const loginById = async (id: string) => (await pool.query<LoginRow>(
  `select id, username, display_name, role, branch, password_hash, active, password_changed_at, is_owner, inventory_access, job_title, email, passkey_at_signin
     from ops.users where id = $1`, [id])).rows[0] ?? null;
const stepGone = () => new ApiError(401, 'step_expired', 'Sign in again.');
/* Two calls a sign-in (the options, the answer), under the same ceiling as signing in; the step itself ends after five
   refused passkeys (auth/signinStep.ts). */
const stepLimit = rateLimit({ windowMs: 15 * 60_000, max: config.loginIpMax * 2, message: 'Too many sign-in attempts from this connection. Wait a few minutes.' });

/* ── v161: the passkey after the password ──────────────────────────────
   POST /auth/login/passkey/options   what the device is asked: to confirm with a passkey of this login's, or (none
                                      on this site yet) to make one
   POST /auth/login/passkey           its answer, checked; then the session, exactly as a sign-in without the step */
authRouter.post('/login/passkey/options', stepLimit, async (req, res) => {
  const st = stepOf(req);
  if (!st) throw stepGone();
  const user = await loginById(st.userId);
  if (!user?.active) throw stepGone();
  const enrol = !(await hasPasskeyHere(user.id, req.get('origin')));
  const options = enrol
    ? await registrationOptions({ id: user.id, username: user.username, displayName: user.display_name }, st.key, req.get('origin'))
    : await confirmOptions(user.id, st.key, req.get('origin'));
  res.setHeader('Cache-Control', 'no-store');
  res.json({ mode: enrol ? 'enrol' : 'confirm', options });
});

authRouter.post('/login/passkey', stepLimit, async (req, res) => {
  const st = stepOf(req);
  if (!st) throw stepGone();
  const body = parse(z.object({ response: z.record(z.unknown()), name: z.string().trim().max(60).optional() }), req.body);
  const user = await loginById(st.userId);
  if (!user?.active) { endStep(req, res); throw stepGone(); }
  const enrol = !(await hasPasskeyHere(user.id, req.get('origin')));
  let device: string;
  try {
    if (enrol) {
      device = (body.name || 'Passkey').slice(0, 60);
      await register(user.id, st.key, body.response as never, device);
    } else {
      device = await confirm(user.id, st.key, body.response as never);
    }
  } catch (err) {
    if (stepRefused(req)) { endStep(req, res); throw stepGone(); }
    throw err;
  }
  /* The hours again: the step may have started a minute before the office closed. */
  const closed = await outOfHours(user.role, user.id);
  if (closed) { endStep(req, res); throw new ApiError(403, 'outside_hours', closed); }
  endStep(req, res);
  const who: Principal = { id: user.id, username: user.username, displayName: user.display_name, role: user.role,
    branch: user.branch, isOwner: user.is_owner };
  if (enrol) {
    await audit(null, who, { entity: 'user', entityId: user.id, action: 'update', field: 'passkey', newValue: `Passkey added at sign-in: ${device}` });
    await notify(null, who, { category: 'logins', title: `Passkey added · ${user.display_name}`,
      lines: [device, 'Added at sign-in, after the password. Not them? The owner resets their passkeys in Staff.'], entity: 'user', entityId: user.id });
  }
  await signedIn(req, res, user, { passkey: true });
});

/* V9.1 S5 (the owner, 22 November): at the passkey step, the person may sign in without a passkey from now on. The step
   itself is the proof of their password (made by a right password, ten minutes, this browser); the choice is theirs, kept
   on their login (turned on again in Settings), audited and told to Management. */
authRouter.post('/login/passkey/skip', stepLimit, async (req, res) => {
  const st = stepOf(req);
  if (!st) throw stepGone();
  const user = await loginById(st.userId);
  if (!user?.active) { endStep(req, res); throw stepGone(); }
  const closed = await outOfHours(user.role, user.id);
  if (closed) { endStep(req, res); throw new ApiError(403, 'outside_hours', closed); }
  endStep(req, res);
  const who: Principal = { id: user.id, username: user.username, displayName: user.display_name, role: user.role,
    branch: user.branch, isOwner: user.is_owner };
  await withTransaction(async (c) => {
    await c.query('update ops.users set passkey_at_signin = false where id = $1', [user.id]);
    await audit(c, who, { entity: 'user', entityId: user.id, action: 'update', field: 'passkey at sign-in', oldValue: 'on', newValue: 'off',
      reason: 'Their own choice, at sign-in' });
  });
  await notify(null, who, { category: 'logins', title: `Passkey at sign-in turned off · ${user.display_name}`,
    lines: ['Chosen at sign-in, after the password. They turn it on again in Settings → Your own settings.'], entity: 'user', entityId: user.id });
  await signedIn(req, res, user);
});

/** The after-hours time this person has running, if any — asked for
    before the lock and given, it is running before the office closes. */
async function passNow(role: string, userId: string) {
  if (role === 'Management') return null;
  const p = await activePass(userId);
  return p ? { until: p.until, minutes: p.minutes, approvedBy: p.approvedBy } : null;
}

/* ── After-hours time (v93) ──────────────────────────────────────────
   Asked from the sign-in screen with the person's own username and
   password (checked exactly as a sign-in is), or from inside the app in
   the last quarter of an hour before the lock. The screen that asked is
   handed a token to ask how it stands; Management answers from their
   list (routes/afterHours.ts). See services/afterHours.ts for the rules. */
authRouter.post('/after-hours', byIp, async (req, res) => {
  const body = parse(credentials.extend({ minutes: minutesField, reason: reasonField }), req.body);
  const user = await checkCredentials(body.username, body.password, clientIp(req));
  const who: Principal = { id: user.id, username: user.username, displayName: user.display_name, role: user.role,
    branch: user.branch, isOwner: user.is_owner };
  const out = await askForTime(who, body.minutes, body.reason, clientIp(req));
  res.status(out.again ? 200 : 201).json({ ...out, answerWithinMinutes: ANSWER_WITHIN_MINUTES });
});

authRouter.post('/after-hours/mine', requireAuth, async (req, res) => {
  const body = parse(z.object({ minutes: minutesField, reason: reasonField }), req.body);
  const out = await askForTime(req.user!, body.minutes, body.reason, clientIp(req), { fromApp: true });
  res.status(out.again ? 200 : 201).json({ ...out, answerWithinMinutes: ANSWER_WITHIN_MINUTES });
});

async function askerRow(id: string, token: unknown): Promise<PassRow> {
  const t = typeof token === 'string' ? token : '';
  if (!/^[0-9a-f-]{36}$/i.test(id) || !t) throw new ApiError(404, 'not_found', 'No such request.');
  const { rows } = await pool.query<PassRow & { token_hash: string }>(
    `select ${PASS_COLUMNS}, token_hash from ops.after_hours_passes where id = $1`, [id]);
  /* Wrong token and no such request read the same. */
  if (!rows[0] || !tokenMatches(t, rows[0].token_hash)) throw new ApiError(404, 'not_found', 'No such request.');
  return rows[0];
}

/** How my request stands: asked every few seconds by the screen that is waiting. */
authRouter.get('/after-hours/:id', async (req, res) => {
  const r = await askerRow(req.params.id, req.query.token);
  res.json({ request: shapeForAsker(r) });
});

authRouter.post('/after-hours/:id/cancel', async (req, res) => {
  const r = await askerRow(req.params.id, req.body?.token);
  if (statusOf(r) !== 'pending') return res.json({ request: shapeForAsker(r) });
  const { rows } = await pool.query<PassRow>(
    `update ops.after_hours_passes set status = 'cancelled', answered_at = now()
      where id = $1 and status = 'pending' returning ${PASS_COLUMNS}`, [r.id]);
  res.json({ request: shapeForAsker(rows[0] ?? r) });
});

authRouter.post('/logout', async (req, res) => {
  if (req.sessionId) await revokeSession(req.sessionId);
  clearSessionCookie(res);
  res.json({ ok: true });
});

/** Who the cookie belongs to. The client calls this on load rather than trusting anything it stored. */
authRouter.get('/me', async (req, res) => {
  /* v142: the screen asks this when it opens, to carry on after a reload; "ended" says why it cannot. */
  if (!req.user) return res.status(200).json({ user: null, ...(req.sessionEnded ? { ended: req.sessionEnded } : {}) });
  const { rows: [me] } = await pool.query<{ email: string | null; is_owner: boolean; must_change: boolean; passkey_at_signin: boolean }>(
    'select email, is_owner, password_changed_at is null as must_change, passkey_at_signin from ops.users where id = $1', [req.user.id]);
  /* v93: a screen on after-hours time asks this every minute, so an
     early end by Management reaches it without waiting for the clock. */
  return res.json({ user: { ...req.user, email: me?.email ?? null, firstUse: await firstUse({ id: req.user.id, is_owner: !!me?.is_owner, email: me?.email ?? null }) },
    pass: await passNow(req.user.role, req.user.id), mustChangePassword: !!me?.must_change,
    /* V9.1 S5: the passkey after the password, where it applies, and this person's own choice of it. */
    passkeyStep: passkeyStepApplies(req.user.role) ? { on: me?.passkey_at_signin !== false } : null,
    /* v142: outside operating hours with no after-hours time, the screen does not carry on after a reload. */
    closed: req.closedBecause ?? null });
});

/* V9.1 S5 (the owner, 22 November): each Manager or Senior Manager chooses the passkey after the password for their own
   login. Turning it off asks their password (a session left open cannot do it quietly); turning it on asks nothing. The
   change is audited. Signing in with it off is the password alone, as for every other login; routine admin then asks the
   authorisation code, as before for a session not confirmed with a passkey (auth/trust.ts). */
authRouter.post('/me/passkey-step', requireAuth, async (req, res) => {
  const body = parse(z.object({ on: z.boolean(), password: z.string().max(200).optional() }), req.body);
  const me = req.user!;
  if (!passkeyStepApplies(me.role)) throw badRequest('This login signs in with its password alone.');
  if (!body.on) {
    const { rows } = await pool.query<{ password_hash: string }>('select password_hash from ops.users where id = $1', [me.id]);
    if (!body.password || !(await verifyPassword(body.password, rows[0]?.password_hash ?? null))) {
      throw unauthorised('Enter your password to turn the passkey off.');
    }
  }
  await withTransaction(async (c) => {
    const { rows: [was] } = await c.query<{ on: boolean }>('select passkey_at_signin as on from ops.users where id = $1 for update', [me.id]);
    await c.query('update ops.users set passkey_at_signin = $2 where id = $1', [me.id, body.on]);
    if (was && was.on !== body.on) {
      await audit(c, me, { entity: 'user', entityId: me.id, action: 'update', field: 'passkey at sign-in',
        oldValue: was.on ? 'on' : 'off', newValue: body.on ? 'on' : 'off', reason: 'Their own choice' });
    }
  });
  res.json({ passkeyStep: { on: body.on } });
});

authRouter.post('/password', requireAuth, async (req, res) => {
  const body = parse(
    z.object({
      current: z.string().min(1, 'Enter your current password.'),
      next: z.string().min(1, 'Enter the new password.')
    }),
    req.body
  );
  const me = req.user!;

  const { rows } = await pool.query<{ password_hash: string }>(
    `select password_hash from ops.users where id = $1`,
    [me.id]
  );
  if (!(await verifyPassword(body.current, rows[0]?.password_hash ?? null))) {
    throw unauthorised('That is not your current password.');
  }
  const problem = passwordProblem(body.next, me.username);
  if (problem) throw badRequest(problem, { next: problem });
  if (body.next === body.current) throw badRequest('The new password is the same as the old one.');

  const hash = await hashPassword(body.next);
  await withTransaction(async (c) => {
    await c.query(
      `update ops.users set password_hash = $2, password_changed_at = now(), password_kept_at = null where id = $1`,
      [me.id, hash]
    );
    /* v192.11: their own now: the owner's password manager says so, and keeps nothing of it. */
    await supersede(c, 'office', me.id, 'chose their own');
    /* Every other session ends. If the password is being changed
       because somebody else had it, leaving their session alive makes
       the change pointless. */
    await revokeAllSessions(c, me.id);
    await audit(c, me, {
      entity: 'user',
      entityId: me.id,
      action: 'update',
      field: 'password',
      oldValue: null,
      newValue: 'changed'
    });
    await notify(c, me, {
      category: 'logins',
      title: `Password changed · ${me.displayName}`,
      lines: [`${me.displayName} changed their own password. Their other devices were signed out.`],
      entity: 'user', entityId: me.id
    });
    const session = await issueSession(c, me.id, req);
    setSessionCookie(res, session.token, session.expiresAt);
  });

  res.json({ ok: true });
});

/**
 * Keeping the password one was given (v92).
 *
 * The office, 30 September: at the first sign-in, "an option to select to
 * use the automatic generated password or to set new password". A login
 * whose password was set by someone else is asked to choose its own; it
 * may keep the given one instead. The password is asked for again, as for
 * a change, and must still meet the rules. It is recorded (password_kept_at)
 * and Management is told, because whoever set it still knows it.
 */
authRouter.post('/password/keep', requireAuth, async (req, res) => {
  const body = parse(z.object({ current: z.string().min(1, 'Enter your password.') }), req.body);
  const me = req.user!;
  const { rows } = await pool.query<{ password_hash: string; password_changed_at: Date | null }>(
    `select password_hash, password_changed_at from ops.users where id = $1`,
    [me.id]
  );
  if (!(await verifyPassword(body.current, rows[0]?.password_hash ?? null))) {
    throw unauthorised('That is not your current password.');
  }
  /* Already their own: nothing to decide. */
  if (rows[0]?.password_changed_at) return res.json({ ok: true, kept: false });
  const problem = passwordProblem(body.current, me.username);
  if (problem) throw badRequest(`The password you were given cannot be kept: ${problem} Choose your own.`);

  await withTransaction(async (c) => {
    await c.query(
      `update ops.users set password_changed_at = now(), password_kept_at = now() where id = $1`,
      [me.id]
    );
    await audit(c, me, {
      entity: 'user',
      entityId: me.id,
      action: 'update',
      field: 'password',
      oldValue: null,
      newValue: 'kept the one they were given'
    });
    await notify(c, me, {
      category: 'logins',
      title: `Password kept · ${me.displayName}`,
      lines: [`${me.displayName} kept the password they were given at their first sign-in.`,
        'Whoever set it still knows it. Reset password gives them a new one to choose from.'],
      entity: 'user', entityId: me.id
    });
  });
  res.json({ ok: true, kept: true });
});

/* ── v136: their own email, and a forgotten password reset by it (the owner, 18 October: "Forgot password …
   each admin … must enter their email … so that they can reset their own passwords"). ───────────────────
   The code is sent to the login's own address, kept only as a hash, good for 30 minutes and five tries, used
   once. Asking always reads the same, whether the username exists or has an email, so it tells a stranger
   nothing. The new password ends every session, and Management is told. */
const emailField = z.string().trim().toLowerCase().max(160).refine((v) => looksLikeEmail(v), 'That is not an email address.');
authRouter.post('/email', requireAuth, async (req, res) => {
  const { email } = parse(z.object({ email: emailField }), req.body);
  const me = req.user!;
  await pool.query('update ops.users set email = $2 where id = $1', [me.id, email]).catch((err: { code?: string }) => {
    if (err.code === '23505') throw new ApiError(409, 'conflict', 'Another login already uses that email.');
    throw err;
  });
  await audit(null, me, { entity: 'user', entityId: me.id, action: 'update', field: 'email', newValue: email });
  res.json({ email });
});

const RESET_MINUTES = 30;
const RESET_TRIES = 5;
const codeHash = (userId: string, code: string) => createHash('sha256').update(`${userId}:${code}`).digest('hex');
const loginOf = async (username: string) => (await pool.query<LoginRow>(
  `select id, username, display_name, role, branch, password_hash, active, password_changed_at, is_owner, inventory_access, job_title, email
     from ops.users where lower(username) = lower($1) and active`, [username.trim()])).rows[0] ?? null;
const SAID = 'If that login has an email address, a code is on its way to it. No email? A Senior Manager resets the password in Settings.';

authRouter.post('/forgot', byIp, async (req, res) => {
  const { username } = parse(z.object({ username: z.string().trim().min(1, 'Enter your username.').max(80) }), req.body);
  const user = await loginOf(username);
  if (!user?.email || user.password_hash === 'no-login') return res.json({ said: SAID });
  const { rows: [recent] } = await pool.query<{ n: string }>(
    `select count(*)::text as n from ops.password_resets where user_id = $1 and created_at > now() - interval '1 hour'`, [user.id]);
  if (Number(recent?.n ?? 0) >= 3) return res.json({ said: SAID });
  const code = String(randomInt(0, 1_000_000)).padStart(6, '0');
  await pool.query(`update ops.password_resets set used_at = now() where user_id = $1 and used_at is null`, [user.id]);
  await pool.query(`insert into ops.password_resets (user_id, code_hash, expires_at) values ($1, $2, now() + make_interval(mins => $3))`,
    [user.id, codeHash(user.id, code), RESET_MINUTES]);
  /* Not waited for: the answer takes as long whether or not a code went. */
  void sendMail({ to: user.email, subject: 'Your Puriflow Ops reset code',
    text: [`Hi ${user.display_name.split(' ')[0]},`, '', `Your code to reset your Puriflow Ops password: ${code}`, '',
      `It works for ${RESET_MINUTES} minutes. Didn't ask for it? Ignore this email: your password stays as it is.`, '', 'Puriflow Ops'].join('\n') })
    .then((sent) => { if (!sent.ok) console.error(`[forgot] code not sent: ${sent.why ?? sent.error}`); })
    .catch((e) => console.error(`[forgot] code not sent: ${String(e).slice(0, 200)}`));
  res.json({ said: SAID });
});

authRouter.post('/forgot/reset', byIp, async (req, res) => {
  const b = parse(z.object({
    username: z.string().trim().min(1, 'Enter your username.').max(80),
    code: z.string().trim().regex(/^\d{6}$/, 'The code is 6 digits.'),
    next: z.string().min(1, 'Choose a new password.').max(200)
  }), req.body);
  const user = await loginOf(b.username);
  const wrong = () => new ApiError(400, 'invalid_request', 'That code is not right, or it has expired. Ask for a new one.');
  if (!user) throw wrong();
  const { rows: [r] } = await pool.query<{ id: string; code_hash: string; tries: number }>(
    `select id, code_hash, tries from ops.password_resets
      where user_id = $1 and used_at is null and expires_at > now() order by created_at desc limit 1`, [user.id]);
  if (!r) throw wrong();
  if (r.code_hash !== codeHash(user.id, b.code)) {
    await pool.query(`update ops.password_resets set tries = tries + 1, used_at = case when tries + 1 >= $2 then now() end where id = $1`,
      [r.id, RESET_TRIES]);
    throw wrong();
  }
  const problem = passwordProblem(b.next, user.username);
  if (problem) throw badRequest(problem, { next: problem });
  const who: Principal = { id: user.id, username: user.username, displayName: user.display_name, role: user.role, branch: user.branch, isOwner: user.is_owner };
  const hash = await hashPassword(b.next);
  await withTransaction(async (c) => {
    await c.query(`update ops.password_resets set used_at = now() where id = $1`, [r.id]);
    await c.query(`update ops.users set password_hash = $2, password_changed_at = now(), password_kept_at = null where id = $1`, [user.id, hash]);
    await supersede(c, 'office', user.id, 'chose their own (by email)');
    await c.query(`delete from ops.login_failures where lower(username) = lower($1)`, [user.username]);
    await revokeAllSessions(c, user.id);
    await audit(c, who, { entity: 'user', entityId: user.id, action: 'update', field: 'password', newValue: 'reset by email' });
    await notify(c, who, { category: 'logins', title: `Password reset by email · ${user.display_name}`,
      lines: [`Username ${user.username}`, 'With a code sent to their own email. Signed out everywhere.'], entity: 'user', entityId: user.id });
  });
  res.json({ ok: true });
});
