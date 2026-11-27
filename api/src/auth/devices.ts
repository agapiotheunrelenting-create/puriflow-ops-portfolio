import type { NextFunction, Request, Response } from 'express';
import type { PoolClient } from 'pg';
import { createHash, randomBytes, randomInt, timingSafeEqual } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { pool } from '../db/pool.js';
import { config, pasted } from '../config.js';
import { loadSession, SESSION_COOKIE, tokenHash } from './session.js';

/*
 * Only registered devices (the owner, 4 November 2026: "if someone happens to get the link by accident and they open
 * the app … show a blank screen, sorry, don't have access … if I input a certain code … then it can open the login.
 * Only for new unregistered devices"; the answers of the same day: one-time codes, made by Senior Managers, the code box
 * hidden; the owner's doors photo behind the line. Built 4 November as v202 on a branch that was never released; fitted
 * into today's Ops on 14 November, when the owner found it missing: "There's lack of security").
 *
 * A registered device carries its own random key in a cookie (only its hash is kept here). With the lock on, a device
 * that is not registered cannot open the office site, sign in, or use an office session: a page is answered with
 * "Sorry, you don't have access." on the owner's photo (tap the line five times for the code box), anything else with
 * 403 device_not_registered.
 *
 * Only what the office's own people use is guarded: the office site's page and its files, signing in (/auth), and an
 * office session. Everything else carries no office session and is never stopped here — a customer's page and rating
 * link, Puriflow Rewards, the Driver App's and Expansion's signed calls, Zoho, RoboTill, the health check, the server's
 * own calls — so an outside caller added later cannot be broken by the lock.
 *
 * Every device signed in (or opening the app signed in) is registered by itself, with the lock on or off, so the owner
 * turns the lock on once the office's phones and computers are in the list (Settings → Devices).
 */

declare global {
  // eslint-disable-next-line @typescript-eslint/no-namespace
  namespace Express {
    interface Request {
      /** The registered device this request came from. */
      device?: { id: string };
      /** The cookie names a device a Senior Manager removed (or unused for six months): it is not registered again by itself. */
      deviceRemoved?: boolean;
    }
  }
}

export const DEVICE_COOKIE = 'pf_ops_device';
/* The longest a browser keeps a cookie (Chrome's cap); renewed whenever the device is used. */
const COOKIE_DAYS = 400;
/* A device nobody has used for six months is taken off the list (housekeeping, below). */
export const UNUSED_DAYS = 180;
export const CODE_HOURS = 24;

const cookieOptions = () => ({
  httpOnly: true, secure: config.cookieSecure, sameSite: config.cookieSameSite, path: '/', maxAge: COOKIE_DAYS * 86400_000
} as const);

/* ── The lock: on, or off ─────────────────────────────────────────────── */
/** DEVICE_GATE=off in Render turns the lock off whatever Settings says: the way back if the owner is ever locked out. */
export const lockForcedOff = () => pasted('DEVICE_GATE').toLowerCase() === 'off';
let lockSeen: { on: boolean; since: string | null; at: number } | null = null;
/** On or off, and since when it is on (a session made before that may register its device; none made after). */
async function lockState(): Promise<{ on: boolean; since: string | null }> {
  if (lockForcedOff()) return { on: false, since: null };
  if (lockSeen && Date.now() - lockSeen.at < 10_000) return lockSeen;
  const { rows } = await pool.query<{ on: boolean | null; since: string | null }>(
    `select (value->>'on')::boolean as on, value->>'at' as since from ops.settings where key = 'device_gate'`);
  lockSeen = { on: rows[0]?.on === true, since: rows[0]?.since ?? null, at: Date.now() };
  return lockSeen;
}
export async function lockOn(): Promise<boolean> {
  return (await lockState()).on;
}
export const forgetLock = () => { lockSeen = null; };

/* ── Which device a cookie names ──────────────────────────────────────── */
type Seen = { id: string; removed: boolean; at: number };
const known = new Map<string, Seen>();
const KNOWN_MS = 30_000;
async function deviceOf(token: string): Promise<Seen | null> {
  if (typeof token !== 'string' || !/^[A-Za-z0-9_-]{40,64}$/.test(token)) return null;
  const h = tokenHash(token);
  const hit = known.get(h);
  if (hit && Date.now() - hit.at < KNOWN_MS) return hit;
  const { rows: [r] } = await pool.query<{ id: string; removed: boolean }>(
    `select id, removed_at is not null as removed from ops.devices where token_hash = $1`, [h]);
  const seen = r ? { id: r.id, removed: r.removed, at: Date.now() } : null;
  if (seen) known.set(h, seen); else known.delete(h);
  if (known.size > 5000) for (const [k, v] of known) if (Date.now() - v.at > KNOWN_MS) known.delete(k);
  return seen;
}
/** Removing a device takes effect on its next request, not after the cache's half-minute. */
export function forgetDevice(id: string) {
  for (const [k, v] of known) if (v.id === id) known.delete(k);
}

/* "Chrome on Windows": what kind of device, for the list. */
export function kindOf(ua: string | undefined): string {
  const s = ua ?? '';
  const os = /iPhone/.test(s) ? 'iPhone' : /iPad/.test(s) ? 'iPad' : /Android/.test(s) ? 'Android' : /Windows/.test(s) ? 'Windows'
    : /Mac OS X/.test(s) ? 'Mac' : /CrOS/.test(s) ? 'Chromebook' : /Linux/.test(s) ? 'Linux' : '';
  const browser = /Edg\//.test(s) ? 'Edge' : /Firefox\/|FxiOS/.test(s) ? 'Firefox' : /SamsungBrowser/.test(s) ? 'Samsung Internet'
    : /Chrome\/|CriOS/.test(s) ? 'Chrome' : /Safari\//.test(s) ? 'Safari' : '';
  return [browser, os].filter(Boolean).join(' on ').slice(0, 60);
}

export type Via = 'code' | 'signed-in' | 'rescue';
/** A new device: its key in a cookie on this device, its hash here. */
export async function registerDevice(c: PoolClient | null, req: Request, res: Response,
  d: { via: Via; by: string | null; name: string; userId?: string | null }): Promise<string> {
  const token = randomBytes(32).toString('base64url');
  const q = c ?? pool;
  const { rows: [r] } = await q.query<{ id: string }>(
    `insert into ops.devices (token_hash, name, kind, via, registered_by, last_user_id)
     values ($1, $2, $3, $4, $5, $6) returning id`,
    [tokenHash(token), d.name.slice(0, 80), kindOf(req.get('user-agent')), d.via, d.by, d.userId ?? null]);
  if (d.userId) await q.query(`insert into ops.device_users (device_id, user_id) values ($1, $2) on conflict do nothing`, [r!.id, d.userId]);
  res.cookie(DEVICE_COOKIE, token, cookieOptions());
  req.device = { id: r!.id };
  /* Cached at once only outside a transaction; inside one (a code), the next request reads it after the commit. */
  if (!c) known.set(tokenHash(token), { id: r!.id, removed: false, at: Date.now() });
  return r!.id;
}

/* ── What the lock guards ─────────────────────────────────────────────── */
/* The office site's page and the files that make it, its own pictures (the sign-in films, the guide's and the
   tutorials' screenshots, Clara's, the season's), and signing in. Read as Express routes them: in any letter case,
   with or without a slash at the end. */
const OFFICE_FILES = new Set(['/', '/index.html', '/app.js', '/config.js', '/sw.js', '/manifest.webmanifest']);
const OFFICE_UNDER = ['/auth', '/films', '/guide', '/training', '/clara', '/season'];
const CUSTOMER_LINKS = ['/c', '/rate'];
const routed = (req: Request) => req.path.toLowerCase().replace(/\/+$/, '') || '/';
export const guarded = (req: Request) => {
  const p = routed(req);
  return OFFICE_FILES.has(p) || OFFICE_UNDER.some((b) => p === b || p.startsWith(`${b}/`));
};

/* The no-access page's photo (the owner's, 4 November 2026): wide screens, and phones held upright. */
const PHOTOS = new Map<string, Buffer | null>(['no-access.webp', 'no-access-phone.webp'].map((f) => {
  const at = new URL(`../../assets/${f}`, import.meta.url);
  return [`/${f}`, existsSync(at) ? readFileSync(at) : null];
}));

/** Before the office site and the API: a registered device goes on; with the lock on, any other may not use the office. */
export async function deviceGate(req: Request, res: Response, next: NextFunction) {
  const photo = PHOTOS.get(req.path);
  if (photo !== undefined && (req.method === 'GET' || req.method === 'HEAD')) {
    if (!photo) return next();
    res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
    return res.type('image/webp').send(photo);
  }
  if (req.method === 'OPTIONS') return next();
  const token = req.cookies?.[DEVICE_COOKIE];
  const sid = req.cookies?.[SESSION_COOKIE];
  const guard = guarded(req);
  /* The code box's own route: the way in, for an unregistered or a removed device (ten tries per 15 minutes there). */
  const codeBox = routed(req) === '/device/register';
  /* Nothing of the office's in it (no device, no office session, not the office site): never stopped, and no database
     work, so a slow or stopped database never stops the health check, a customer's page or an outside caller. */
  if (!token && !sid && !guard) return next();
  try {
    const d = token ? await deviceOf(token) : null;
    if (d && !d.removed) req.device = { id: d.id };
    else if (d?.removed) req.deviceRemoved = true;
    /* A registered device typing a code does not use it up (the route sees it is registered already). */
    if (req.device || codeBox) return next();
    const lock = await lockState();
    if (!lock.on) return next();
    if (sid) {
      const s = await loadSession(sid);
      if (s) {
        /* A live office session on a device not on the list. Signed in on this device before the lock went on (the
           session tied to no device yet): registered now, so nobody already working is stopped. Anything else — a
           session tied to another device (a copied cookie), one made after the lock went on, or a removed device's —
           is refused, whatever it asks. */
        const { rows: [row] } = await pool.query<{ device_id: string | null; before: boolean }>(
          `select device_id, ($2::timestamptz is null or issued_at < $2::timestamptz) as before from ops.sessions where id = $1`,
          [s.sessionId, lock.since]);
        if (!req.deviceRemoved && row && row.device_id === null && row.before
          && (await ensureDevice(req, res, s.user.id, s.user.displayName, tokenHash(sid)))) return next();
        return refuse(req, res);
      }
      /* A removed device's open Ops (its session ended when it was removed): refused at every call, so it reloads into
         the page. A customer's link opened there (a customer's page, a rating link: the only pages of Ops a person
         opens outside the office) is still the customer's. */
      if (req.deviceRemoved) return CUSTOMER_LINKS.some((b) => routed(req) === b || routed(req).startsWith(`${b}/`)) ? next() : refuse(req, res);
    }
    return guard ? refuse(req, res) : next();
  } catch (e) {
    /* The lock or the device list could not be read. Last known off (as it ships, or switched off): nothing changes
       for anyone. Last known on, or not known yet: the office's own use waits (503, a page for a page); everything
       else goes on. */
    console.error('[devices] the lock could not be read', e);
    if (!guard || (lockSeen && !lockSeen.on)) return next();
    res.setHeader('Cache-Control', 'no-store');
    const page = (req.method === 'GET' || req.method === 'HEAD') && /text\/html/.test(req.get('accept') ?? '');
    if (page) return res.status(503).type('html').send(WAIT_PAGE);
    return res.status(503).json({ error: { code: 'unavailable', message: 'Ops cannot check this device just now. Try again in a minute.' } });
  }
}

export function refuse(req: Request, res: Response) {
  res.setHeader('Cache-Control', 'no-store');
  const page = (req.method === 'GET' || req.method === 'HEAD') && /text\/html/.test(req.get('accept') ?? '');
  if (!page) return res.status(403).json({ error: { code: 'device_not_registered', message: "Sorry, you don't have access." } });
  res.setHeader('Content-Security-Policy', NO_ACCESS_POLICY);
  return res.status(403).type('html').send(NO_ACCESS_PAGE);
}

/* ── After the session is read: who uses the device, and the devices signed in before the lock ─────────────────── */
const TOUCH_MS = 5 * 60_000;
const touched = new Map<string, number>();
const linked = new Set<string>();
/* One registration per session, even when the app opens with several requests at once. */
const pending = new Map<string, Promise<string | null>>();

export function rememberDevice(req: Request, res: Response, next: NextFunction) {
  const u = req.user;
  const sid = req.sessionId;
  if (!u || !sid) return next();
  if (req.device) {
    touchDevice(req.device.id, u.id, req, res);
    linkSession(sid, req.device.id);
    return next();
  }
  /* A removed device stays removed: signed in before the lock, it is not put back on the list by itself. Any other
     device signed in is registered at its first request (once, however many arrive together). */
  if (req.deviceRemoved) return next();
  void ensureDevice(req, res, u.id, u.displayName).then(() => next(), next);
}

/** The device a sign-in is made on: registered by itself if it is not yet (the lock was off, or this is its first sign-in
    after a code). Used by the sign-in itself and by the app's first question when it opens (GET /auth/me). */
export async function ensureDevice(req: Request, res: Response, userId: string, name: string, key?: string): Promise<string | null> {
  if (req.device) return req.device.id;
  if (req.deviceRemoved) return null;
  const sid = key ?? req.sessionId;
  if (!sid) return registerDevice(null, req, res, { via: 'signed-in', by: userId, name, userId }).catch(() => null);
  let p = pending.get(sid);
  if (!p) {
    p = registerDevice(null, req, res, { via: 'signed-in', by: userId, name, userId }).catch(() => null);
    pending.set(sid, p);
    setTimeout(() => pending.delete(sid), 60_000).unref?.();
  }
  const id = await p;
  if (id) { req.device = { id }; if (!key) linkSession(sid, id); }
  return id;
}

function touchDevice(id: string, userId: string, req: Request, res: Response) {
  const k = `${id}:${userId}`;
  const now = Date.now();
  if (now - (touched.get(k) ?? 0) < TOUCH_MS) return;
  touched.set(k, now);
  if (touched.size > 5000) for (const [kk, at] of touched) if (now - at > TOUCH_MS) touched.delete(kk);
  /* The cookie again, so a device in daily use never reaches the browser's 400 days. */
  const token = req.cookies?.[DEVICE_COOKIE];
  if (token) res.cookie(DEVICE_COOKIE, token, cookieOptions());
  void pool.query(
    `with d as (update ops.devices set last_seen_at = now(), last_user_id = $2 where id = $1 and removed_at is null returning id)
     insert into ops.device_users (device_id, user_id, last_at) select id, $2, now() from d
     on conflict (device_id, user_id) do update set last_at = now()`, [id, userId]).catch(() => touched.delete(k));
}

function linkSession(sessionId: string, deviceId: string) {
  if (linked.has(sessionId)) return;
  linked.add(sessionId);
  if (linked.size > 20000) linked.clear();
  void pool.query(`update ops.sessions set device_id = $1 where id = $2 and device_id is null`, [deviceId, sessionId])
    .catch(() => linked.delete(sessionId));
}

/* ── One-time codes ───────────────────────────────────────────────────── */
/* No 0/O, 1/I/L, so a code read over the phone or typed from a WhatsApp is not mistyped; eight of these are
   31^8 (850 thousand million) codes, against ten tries per 15 minutes per connection. */
const ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
export function newCode(): string {
  let s = '';
  for (let i = 0; i < 8; i += 1) s += ALPHABET[randomInt(ALPHABET.length)];
  return `${s.slice(0, 4)}-${s.slice(4)}`;
}
/** As typed: case, spaces and the dash do not matter. */
export const codeKey = (typed: string) => String(typed ?? '').toUpperCase().replace(/[\s-]/g, '');
export const codeHash = (typed: string) => createHash('sha256').update(`pf-device:${codeKey(typed)}`).digest('hex');

/** The emergency code in Render (DEVICE_RESCUE_CODE, 12 characters or more): registers the device it is typed on. */
export function isRescueCode(typed: string): boolean {
  const want = pasted('DEVICE_RESCUE_CODE');
  if (want.length < 12) return false;
  const a = createHash('sha256').update(codeKey(typed)).digest();
  const b = createHash('sha256').update(codeKey(want)).digest();
  return timingSafeEqual(a, b);
}
export const rescueSet = () => pasted('DEVICE_RESCUE_CODE').length >= 12;

/* ── Housekeeping (daily, server.ts) ──────────────────────────────────── */
export async function pruneDevices(): Promise<number> {
  const { rows } = await pool.query<{ id: string }>(
    `update ops.devices set removed_at = now(), removed_why = 'unused'
      where removed_at is null and last_seen_at < now() - ($1 || ' days')::interval returning id`, [String(UNUSED_DAYS)]);
  if (rows.length) {
    await pool.query(`update ops.sessions set revoked_at = now() where device_id = any($1::uuid[]) and revoked_at is null`, [rows.map((r) => r.id)]);
    rows.forEach((r) => forgetDevice(r.id));
  }
  return rows.length;
}

/* ── The page an unregistered device sees ─────────────────────────────── */
/* Nothing on it says what it is in front of. Tapping the line five times shows the code box (the owner's choice: hidden). */
const STYLE = `html,body{height:100%;margin:0}body{display:grid;place-items:center;background:#dfe7ec url(/no-access.webp?v=1) center/cover no-repeat;color:#0d2137;font:16px/1.5 -apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,Arial,sans-serif}@media (max-aspect-ratio:3/4){body{background-image:url(/no-access-phone.webp?v=1)}}main{position:relative;margin:16px;padding:20px 26px;text-align:center;max-width:320px;background:rgba(255,255,255,.74);-webkit-backdrop-filter:blur(12px);backdrop-filter:blur(12px);border-radius:14px;box-shadow:0 10px 34px rgba(13,33,55,.16)}p{margin:0;font-weight:600;cursor:default;-webkit-user-select:none;user-select:none;-webkit-tap-highlight-color:transparent}form{display:grid;gap:10px;margin-top:18px}form[hidden]{display:none}input{font:inherit;font-size:18px;letter-spacing:.12em;text-align:center;text-transform:uppercase;padding:10px 12px;border:1px solid #b9c4cd;border-radius:8px;background:#fff;color:#0d2137}button{font:inherit;font-weight:600;padding:10px 12px;border:0;border-radius:8px;background:#0f766e;color:#fff;cursor:pointer}button:disabled{opacity:.6}#e{min-height:1.5em;font-size:14px;color:#b42318}@media (prefers-color-scheme:dark){body{background-color:#111417}body::before{content:"";position:fixed;inset:0;background:rgba(6,12,20,.5)}main{background:rgba(17,22,28,.74);color:#e6e9ec}input{background:#1b2025;color:#e6e9ec;border-color:#3a434c}#e{color:#ff8a80}}`;
const SCRIPT = `(function(){var m=document.getElementById("m"),f=document.getElementById("f"),i=document.getElementById("c"),b=document.getElementById("b"),e=document.getElementById("e"),n=0,t=0;
m.addEventListener("click",function(){var now=Date.now();n=now-t<1500?n+1:1;t=now;if(n>=5&&f.hidden){f.hidden=false;i.focus();}});
f.addEventListener("submit",function(ev){ev.preventDefault();if(!i.value.trim())return;b.disabled=true;e.textContent="";
fetch("/device/register",{method:"POST",credentials:"same-origin",headers:{"Content-Type":"application/json"},body:JSON.stringify({code:i.value})})
.then(function(r){return r.json().catch(function(){return{}}).then(function(j){if(r.ok){location.reload();return;}
e.textContent=r.status===429?"Too many tries. Wait 15 minutes.":(j&&j.error&&j.error.message)||"That code doesn't work.";i.select();b.disabled=false;});})
.catch(function(){e.textContent="No connection.";b.disabled=false;});});})();`;
const sha = (s: string) => `'sha256-${createHash('sha256').update(s).digest('base64')}'`;
export const NO_ACCESS_POLICY = `default-src 'none'; script-src ${sha(SCRIPT)}; style-src ${sha(STYLE)}; img-src 'self'; connect-src 'self'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'`;
/* The lock could not be checked (the database is slow or stopped) while it is on: one line, and the page tries again. */
export const WAIT_PAGE = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">`
  + `<meta name="robots" content="noindex,nofollow"><meta http-equiv="refresh" content="30"><title>One moment</title></head>`
  + `<body style="margin:0;min-height:100vh;display:grid;place-items:center;font:16px/1.5 -apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Arial,sans-serif;color:#0d2137;background:#dfe7ec">`
  + `<p>Try again in a minute.</p></body></html>`;
export const NO_ACCESS_PAGE = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">`
  + `<meta name="robots" content="noindex,nofollow"><meta name="referrer" content="no-referrer"><title>No access</title><style>${STYLE}</style></head>`
  + `<body><main><p id="m" data-testid="no-access">Sorry, you don't have access.</p>`
  + `<form id="f" hidden autocomplete="off"><input id="c" aria-label="Code" autocomplete="one-time-code" autocapitalize="characters" spellcheck="false" maxlength="40" data-testid="device-code">`
  + `<button id="b" type="submit" data-testid="device-open">Open</button><div id="e" role="alert" data-testid="device-error"></div></form></main>`
  + `<script>${SCRIPT}</script></body></html>`;
