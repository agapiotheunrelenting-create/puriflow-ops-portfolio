import { Router } from 'express';
import { z } from 'zod';
import { pool, withTransaction } from '../db/pool.js';
import { requireAuth } from '../auth/middleware.js';
import { isSenior } from '../auth/roles.js';
import { ApiError, forbidden, notFound } from '../lib/errors.js';
import { parse } from '../lib/validate.js';
import { audit } from '../lib/audit.js';
import { rateLimit } from '../http/rateLimit.js';
import { checkOrigin } from '../http/origin.js';
import { CODE_HOURS, codeHash, forgetDevice, forgetLock, isRescueCode, lockForcedOff, lockOn, newCode, registerDevice, rescueSet,
  UNUSED_DAYS } from '../auth/devices.js';

/*
 * v202 — registered devices (auth/devices.ts).
 *
 *   POST /device/register        the code typed on an unregistered device: a Senior Manager's one-time code, or the
 *                                emergency code in Render. Open (it is how a device gets in), ten tries per 15 minutes.
 *   GET  /devices                Settings → Devices: the lock, the devices, the codes waiting, who has no device yet
 *   POST /devices/codes          a one-time code for one device (shown once, works for 24 hours)
 *   POST /devices/codes/:id/cancel
 *   POST /devices/:id/remove     off the list; signed out on it
 *   PUT  /devices/lock           only registered devices: on or off (the owner)
 * Senior Managers for all but the lock, which is the owner's.
 */
export const deviceAccessRouter = Router();
deviceAccessRouter.use(checkOrigin);
const tries = rateLimit({ windowMs: 15 * 60_000, max: 10, message: 'Too many tries. Wait 15 minutes.' });
const wrong = () => new ApiError(400, 'bad_code', "That code doesn't work.");

deviceAccessRouter.post('/register', tries, async (req, res) => {
  const { code } = parse(z.object({ code: z.string().trim().min(1).max(40) }), req.body);
  if (req.device) return res.json({ ok: true });
  if (isRescueCode(code)) {
    const id = await registerDevice(null, req, res, { via: 'rescue', by: null, name: 'Emergency code' });
    await audit(null, null, { entity: 'device', entityId: id, action: 'create', field: 'device', newValue: 'Registered with the emergency code in Render' });
    console.warn('[devices] a device was registered with the emergency code');
    return res.json({ ok: true });
  }
  const out = await withTransaction(async (c) => {
    const { rows: [k] } = await c.query<{ id: string; name: string; made_by: string; maker: string }>(
      `select k.id, k.name, k.made_by, u.display_name as maker
         from ops.device_codes k join ops.users u on u.id = k.made_by
        where k.code_hash = $1 and k.used_at is null and k.cancelled_at is null and k.expires_at > now()
        for update of k`, [codeHash(code)]);
    if (!k) return null;
    const id = await registerDevice(c, req, res, { via: 'code', by: k.made_by, name: k.name });
    await c.query(`update ops.device_codes set used_at = now(), device_id = $2 where id = $1`, [k.id, id]);
    await audit(c, null, { entity: 'device', entityId: id, action: 'create', field: 'device', newValue: `${k.name}: registered with the code ${k.maker} made` });
    return id;
  });
  if (!out) throw wrong();
  res.json({ ok: true });
});

export const devicesRouter = Router();
devicesRouter.use(requireAuth, (req, _res, next) => {
  if (!isSenior(req.user!)) throw forbidden('Devices are for Senior Managers.');
  next();
});

devicesRouter.get('/', async (req, res) => {
  const [devices, codes, missing] = await Promise.all([
    pool.query(
      `select d.id, d.name, d.kind, d.via, d.registered_at, d.last_seen_at, r.display_name as registered_by,
              coalesce((select array_agg(u.display_name order by du.last_at desc) from ops.device_users du join ops.users u on u.id = du.user_id
                         where du.device_id = d.id), '{}') as used_by
         from ops.devices d left join ops.users r on r.id = d.registered_by
        where d.removed_at is null
        order by d.last_seen_at desc`),
    pool.query(
      `select k.id, k.name, k.made_at, k.expires_at, u.display_name as made_by
         from ops.device_codes k join ops.users u on u.id = k.made_by
        where k.used_at is null and k.cancelled_at is null and k.expires_at > now()
        order by k.made_at desc`),
    /* Who has signed in in the last 30 days on no registered device: the people the lock would stop. */
    pool.query<{ name: string }>(
      `select u.display_name as name from ops.users u
        where u.active and u.last_seen_at > now() - interval '30 days' and u.username not like 'system:%'
          and not exists (select 1 from ops.device_users du join ops.devices d on d.id = du.device_id
                           where du.user_id = u.id and d.removed_at is null)
        order by u.display_name`)
  ]);
  res.json({
    on: await lockOn(), forcedOff: lockForcedOff(), rescue: rescueSet(), mayLock: !!req.user!.isOwner,
    thisDevice: req.device?.id ?? null, unusedDays: UNUSED_DAYS,
    devices: devices.rows, codes: codes.rows, missing: missing.rows.map((r) => r.name)
  });
});

devicesRouter.post('/codes', rateLimit({ windowMs: 60 * 60_000, max: 30, key: (req) => `device-codes:${req.user?.id}` }), async (req, res) => {
  const { name } = parse(z.object({ name: z.string().trim().min(1, 'Say who the device is for.').max(80) }), req.body);
  const code = newCode();
  const { rows: [k] } = await pool.query<{ id: string; expires_at: Date }>(
    `insert into ops.device_codes (code_hash, name, made_by, expires_at) values ($1, $2, $3, now() + ($4 || ' hours')::interval)
     returning id, expires_at`, [codeHash(code), name, req.user!.id, String(CODE_HOURS)]);
  await audit(null, req.user!, { entity: 'user', entityId: req.user!.id, action: 'create', field: 'device code', newValue: `For ${name}` });
  res.status(201).json({ id: k!.id, code, name, expiresAt: k!.expires_at });
});

devicesRouter.post('/codes/:id/cancel', async (req, res) => {
  const id = parse(z.string().uuid(), req.params.id);
  const { rows: [k] } = await pool.query<{ name: string }>(
    `update ops.device_codes set cancelled_at = now() where id = $1 and used_at is null and cancelled_at is null returning name`, [id]);
  if (!k) throw notFound('That code');
  await audit(null, req.user!, { entity: 'user', entityId: req.user!.id, action: 'update', field: 'device code', newValue: `Cancelled: ${k.name}` });
  res.json({ ok: true });
});

devicesRouter.post('/:id/remove', async (req, res) => {
  const id = parse(z.string().uuid(), req.params.id);
  /* Never the device in hand: with the lock on, its Senior Manager would be locked out. */
  if (req.device?.id === id) throw new ApiError(409, 'this_device', "This is the device you're using.");
  const out = await withTransaction(async (c) => {
    const { rows: [d] } = await c.query<{ name: string }>(
      `update ops.devices set removed_at = now(), removed_by = $2, removed_why = 'removed' where id = $1 and removed_at is null returning name`,
      [id, req.user!.id]);
    if (!d) return null;
    /* Signed out on it, too: whatever was open there stops at its next request. */
    const { rowCount } = await c.query(`update ops.sessions set revoked_at = now() where device_id = $1 and revoked_at is null`, [id]);
    await audit(c, req.user!, { entity: 'device', entityId: id, action: 'deactivate', field: 'device', newValue: `Removed: ${d.name}` });
    return { name: d.name, signedOut: rowCount ?? 0 };
  });
  if (!out) throw notFound('That device');
  forgetDevice(id);
  res.json({ ok: true, ...out });
});

devicesRouter.put('/lock', async (req, res) => {
  if (!req.user!.isOwner) throw forbidden('Only the owner turns this on or off.');
  const { on } = parse(z.object({ on: z.boolean() }), req.body);
  /* Never on from a device that is not on the list itself: it would lock the owner out. */
  if (on && !req.device) throw new ApiError(409, 'not_registered', 'This device is not registered. Sign out and in again first.');
  const before = await lockOn();
  await pool.query(
    `insert into ops.settings (key, value, updated_by) values ('device_gate', jsonb_build_object('on', $1::boolean, 'at', now()), $2)
     on conflict (key) do update set value = excluded.value, updated_by = excluded.updated_by, updated_at = now()`, [on, req.user!.id]);
  forgetLock();
  if (before !== on) {
    await audit(null, req.user!, { entity: 'user', entityId: req.user!.id, action: 'update', field: 'device lock', oldValue: before ? 'on' : 'off', newValue: on ? 'on' : 'off' });
  }
  res.json({ on: await lockOn(), forcedOff: lockForcedOff() });
});
