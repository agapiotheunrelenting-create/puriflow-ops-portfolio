import { Router, type Request } from 'express';
import { z } from 'zod';
import { pool } from '../db/pool.js';
import { parse } from '../lib/validate.js';
import { forbidden, notFound } from '../lib/errors.js';
import { audit } from '../lib/audit.js';
import { requireAuth } from '../auth/middleware.js';
import { atLeast, isSenior, type Principal } from '../auth/roles.js';
import { grantStepUp } from '../auth/resetCode.js';
import { checkCodeOrTrusted, trustSession, trustedNow, trustedUntil } from '../auth/trust.js';
import { notify } from '../services/notifications.js';
import { rateLimit } from '../http/rateLimit.js';
import { confirm, confirmOptions, passkeysOf, register, registrationOptions, shapePasskey, siteOf } from '../auth/passkeys.js';

/**
 * v135 — passkeys (auth/passkeys.ts says why).
 *
 *   GET    /auth/passkeys                   this login's passkeys, and whether this site can use them
 *   POST   /auth/passkeys/register/options  the authorisation code (or a passkey's key) first, then the device is asked
 *   POST   /auth/passkeys/register          the device's answer, checked and kept (the public half only)
 *   POST   /auth/passkeys/confirm/options   ask the device to confirm
 *   POST   /auth/passkeys/confirm           its answer, checked: a key good for five minutes in place of the code
 *   DELETE /auth/passkeys/:id               taken off (with the code or a passkey's key)
 *
 * A Senior Manager's: theirs are the actions the authorisation code guards. v215.2 (6-F-14): a Manager's own list and
 * taking one off too (below).
 *
 * v192.11 (auth/trust.ts): a confirmation also holds for the session (12 hours), so routine admin stops asking; adding or
 * taking off one's own passkey takes the session's passkey in place of the code. A Manager who has just confirmed with
 * a passkey from another device (their phone) may save one on this device too, from the sign-in screen.
 */
export const passkeysRouter = Router();
passkeysRouter.use(requireAuth);
passkeysRouter.use(rateLimit({ windowMs: 60_000, max: 30, message: 'Too many tries: wait a minute.' }));

const senior = (u: Principal) => { if (!isSenior(u)) throw forbidden('Passkeys confirm a Senior Manager\'s sensitive actions.'); };
/* v192.11: adding a passkey — a Senior Manager, or a Manager whose session a passkey has just confirmed. */
const mayAdd = (req: Request) => {
  const u = req.user!;
  if (isSenior(u)) return;
  if (atLeast(u.role, 'Manager') && trustedNow(req)) return;
  throw forbidden('Passkeys confirm a Senior Manager\'s sensitive actions.');
};
const keyOf = (req: Request) => req.sessionId ?? req.user!.id;
/* Five wrong codes lock the code for 15 minutes, as everywhere it is asked for. */
async function codeOrTell(req: Request, code: unknown) {
  const me = req.user!;
  try { checkCodeOrTrusted(req, code); }
  catch (err) {
    if ((err as { locked?: boolean }).locked) {
      await notify(null, me, { category: 'logins', title: `Passkeys locked · ${me.displayName}`,
        lines: ['Five wrong authorisation codes in a row', 'No passkey was added or removed. Locked for 15 minutes'], entity: 'user', entityId: me.id });
    }
    throw err;
  }
}

/* v215.2 (6-F-14): a Manager confirms with a passkey at sign-in (auth/signinStep.ts), so a Manager sees their own passkeys
   too, and takes one off on the rule that adds one (mayAdd: a Senior Manager, or a Manager whose session a passkey has
   confirmed). Each login's own passkeys only, as before. */
const mine = (u: Principal) => { if (!atLeast(u.role, 'Manager')) throw forbidden('Passkeys are for Managers and Senior Managers.'); };
passkeysRouter.get('/', async (req, res) => {
  mine(req.user!);
  let site: string | null = null;
  try { site = siteOf(req.get('origin')).rpId; } catch { site = null; }
  res.json({ site, passkeys: (await passkeysOf(req.user!.id)).map(shapePasskey), trustedUntil: trustedUntil(req) });
});

passkeysRouter.post('/register/options', async (req, res) => {
  const me = req.user!;
  mayAdd(req);
  await codeOrTell(req, req.body?.code);
  res.json({ options: await registrationOptions(me, keyOf(req), req.get('origin')) });
});

passkeysRouter.post('/register', async (req, res) => {
  const me = req.user!;
  mayAdd(req);
  const body = parse(z.object({ response: z.record(z.unknown()), name: z.string().trim().min(1).max(60) }), req.body);
  await register(me.id, keyOf(req), body.response as never, body.name);
  await audit(null, me, { entity: 'user', entityId: me.id, action: 'update', field: 'passkey', newValue: `Passkey added: ${body.name}` });
  await notify(null, me, { category: 'logins', title: `Passkey added · ${me.displayName}`, lines: [body.name, 'It can now confirm their sensitive actions'],
    entity: 'user', entityId: me.id });
  res.status(201).json({ passkeys: (await passkeysOf(me.id)).map(shapePasskey) });
});

passkeysRouter.post('/confirm/options', async (req, res) => {
  const me = req.user!;
  senior(me);
  res.json({ options: await confirmOptions(me.id, keyOf(req), req.get('origin')) });
});

passkeysRouter.post('/confirm', async (req, res) => {
  const me = req.user!;
  senior(me);
  const body = parse(z.object({ response: z.record(z.unknown()) }), req.body);
  const device = await confirm(me.id, keyOf(req), body.response as never);
  const { key, until } = grantStepUp(me.id);
  /* v192.11: and the session, for routine admin, until sign-out or 12 hours (auth/trust.ts). */
  const sessionUntil = await trustSession(null, req.sessionId);
  res.setHeader('Cache-Control', 'no-store');
  res.json({ key, until: new Date(until).toISOString(), device, trustedUntil: sessionUntil ? sessionUntil.toISOString() : null });
});

passkeysRouter.delete('/:id', async (req, res) => {
  const me = req.user!;
  mayAdd(req);
  const id = parse(z.string().trim().min(8).max(1400), req.params.id);
  await codeOrTell(req, req.body?.code);
  const { rows } = await pool.query<{ name: string }>(`delete from ops.passkeys where id = $1 and user_id = $2 returning name`, [id, me.id]);
  if (!rows[0]) throw notFound('That passkey');
  await audit(null, me, { entity: 'user', entityId: me.id, action: 'update', field: 'passkey', oldValue: rows[0].name, newValue: 'removed' });
  res.json({ passkeys: (await passkeysOf(me.id)).map(shapePasskey) });
});
