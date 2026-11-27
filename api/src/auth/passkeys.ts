import {
  generateAuthenticationOptions, generateRegistrationOptions, verifyAuthenticationResponse, verifyRegistrationResponse,
  type AuthenticationResponseJSON, type AuthenticatorTransportFuture, type RegistrationResponseJSON
} from '@simplewebauthn/server';
import { pool } from '../db/pool.js';
import { config } from '../config.js';
import { ApiError, badRequest } from '../lib/errors.js';

/**
 * v135 — PASSKEYS FOR A SENIOR MANAGER'S SENSITIVE ACTIONS (the owner's
 * pre-launch brief, §24–26).
 *
 * The authorisation code was typed (copied, pasted) for every password
 * reset, every manager added and the owner's erases. A passkey replaces the
 * typing: the person confirms with what unlocks their phone or laptop —
 * fingerprint, face or PIN — and the browser hands Ops a signature made by
 * a key that never leaves the device. Ops keeps only the public half. No
 * fingerprint or face ever reaches Ops; the browser and the device keep
 * them. Compared with the options in the brief:
 *  · an authenticator app (TOTP) is still a code to copy, and its secret
 *    has to be kept on the server;
 *  · a code kept in the browser's storage is readable by anything that runs
 *    in the page — refused by the brief, and rightly;
 *  · a passkey is bound to this site (a look-alike site cannot use it),
 *    needs the device in hand and its owner's finger, face or PIN, and
 *    nothing reusable is ever typed or stored in the page.
 * The code stays as the fallback, for a device without a passkey.
 *
 * A passkey is added only with the authorisation code (or another passkey):
 * a screen left signed in must not be able to add a stranger's device.
 */
const RP_NAME = 'Puriflow Ops';
const CHALLENGE_MS = 5 * 60_000;
const challenges = new Map<string, { challenge: string; until: number; kind: 'register' | 'confirm'; origin: string; rpId: string }>();
const sweep = () => { const now = Date.now(); for (const [k, v] of challenges) if (v.until <= now) challenges.delete(k); };

/** The site the browser is on, when it is one Ops publishes; its host is the passkey's home. */
export function siteOf(origin: string | undefined): { origin: string; rpId: string } {
  const own = (process.env.WEBAUTHN_ORIGIN ?? '').trim().replace(/\/+$/, '');
  const o = (origin ?? '').trim().replace(/\/+$/, '') || own || config.corsOrigins[0] || '';
  if (!o || !(config.corsOrigins.includes(o) || o === own)) {
    throw new ApiError(400, 'passkey_site', 'Passkeys work on the office site itself. Open Puriflow Ops at its own address and try again.');
  }
  return { origin: o, rpId: new URL(o).hostname };
}

/** Puriflow Rewards' sign-in (the owner, 16 Nov 2026: a Senior Manager confirms with their Ops passkey, "same as Ops"):
    the page is on the Rewards site, the passkey's home is this (Ops) site. The browser allows it because Ops names the
    Rewards site in GET /.well-known/webauthn (WebAuthn related origins; app.ts). Only Rewards' own addresses. */
export function rewardsPasskeySite(origin: string | undefined): { origin: string; rpId: string } {
  const o = (origin ?? '').trim().replace(/\/+$/, '');
  if (!o || !config.rewardsOrigins.includes(o)) throw new ApiError(400, 'passkey_site', 'Open Puriflow Rewards at its own address and try again.');
  const own = (process.env.WEBAUTHN_ORIGIN ?? '').trim().replace(/\/+$/, '') || config.corsOrigins[0] || '';
  return { origin: o, rpId: new URL(own).hostname };
}

interface Row { id: string; user_id: string; public_key: Buffer; counter: string; transports: string[]; name: string; rp_id: string;
  created_at: Date; last_used_at: Date | null; device_type: string | null; backed_up: boolean | null }
const transportsOf = (t: string[]) => t as AuthenticatorTransportFuture[];

export async function passkeysOf(userId: string, rpId?: string) {
  const { rows } = await pool.query<Row>(`select * from ops.passkeys where user_id = $1 ${rpId ? 'and rp_id = $2' : ''} order by created_at`,
    rpId ? [userId, rpId] : [userId]);
  return rows;
}
export const shapePasskey = (r: Row) => ({ id: r.id, name: r.name, site: r.rp_id, addedAt: r.created_at, lastUsedAt: r.last_used_at,
  synced: r.backed_up === true });

export async function registrationOptions(user: { id: string; username: string; displayName: string }, sessionKey: string, origin: string | undefined) {
  sweep();
  const site = siteOf(origin);
  const mine = await passkeysOf(user.id, site.rpId);
  const options = await generateRegistrationOptions({
    rpName: RP_NAME, rpID: site.rpId, userName: user.username, userDisplayName: user.displayName,
    userID: new Uint8Array(Buffer.from(user.id.replace(/-/g, ''), 'hex')),
    attestationType: 'none',
    excludeCredentials: mine.map((p) => ({ id: p.id, transports: transportsOf(p.transports) })),
    authenticatorSelection: { residentKey: 'preferred', userVerification: 'required' }
  });
  challenges.set(sessionKey, { challenge: options.challenge, until: Date.now() + CHALLENGE_MS, kind: 'register', ...site });
  /* V9.1 S5 (the owner, 22 November: "No USB. Let them just take their phone and scan"): the browser is asked to offer the
     phone (scan the code) first, then this computer's own Windows Hello or Touch ID — never a USB key first. */
  return { ...options, hints: PASSKEY_HINTS };
}

/** V9.1 S5: the phone first (hybrid: the code to scan), then the device's own. WebAuthn Level 3 hints; a browser that
 *  does not know them ignores them. */
export const PASSKEY_HINTS = ['hybrid', 'client-device'] as ('hybrid' | 'client-device')[];
/** V9.1 S5: a passkey only on a USB, NFC or Bluetooth key is not taken (the owner's "No USB"). PASSKEY_ALLOW_USB=true takes
 *  them again — the way back, should a login need one. A device that says nothing of how it connects is taken. */
export function usbOnly(transports: readonly string[] | undefined | null): boolean {
  if (process.env.PASSKEY_ALLOW_USB === 'true') return false;
  const t = (transports ?? []).map(String);
  return t.length > 0 && t.every((x) => x === 'usb' || x === 'nfc' || x === 'ble' || x === 'smart-card');
}

export async function register(userId: string, sessionKey: string, response: RegistrationResponseJSON, name: string) {
  const c = challenges.get(sessionKey);
  challenges.delete(sessionKey);
  if (!c || c.kind !== 'register' || c.until <= Date.now()) throw badRequest('That took too long. Press Add this device again.');
  let v;
  try {
    v = await verifyRegistrationResponse({ response, expectedChallenge: c.challenge, expectedOrigin: c.origin, expectedRPID: c.rpId,
      requireUserVerification: true });
  } catch (e) {
    throw badRequest(`The device's answer could not be checked (${e instanceof Error ? e.message : 'unknown'}).`);
  }
  if (!v.verified || !v.registrationInfo) throw badRequest('The device did not confirm it. Try again.');
  const { credential, credentialDeviceType, credentialBackedUp } = v.registrationInfo;
  if (usbOnly(credential.transports ?? response.response?.transports)) {
    throw badRequest('A USB security key is not used for Puriflow. Choose your phone and scan the code, or this computer\'s own PIN or fingerprint.');
  }
  await pool.query(
    `insert into ops.passkeys (id, user_id, public_key, counter, transports, device_type, backed_up, name, rp_id)
     values ($1, $2, $3, $4, $5, $6, $7, $8, $9)`,
    [credential.id, userId, Buffer.from(credential.publicKey), credential.counter, credential.transports ?? [],
      credentialDeviceType, credentialBackedUp, name, c.rpId]);
  return credential.id;
}

export async function confirmOptions(userId: string, sessionKey: string, origin: string | undefined, at?: { origin: string; rpId: string }) {
  sweep();
  const site = at ?? siteOf(origin);
  const mine = await passkeysOf(userId, site.rpId);
  if (!mine.length) throw badRequest('This login has no passkey on this site yet. Use the authorisation code, then add this device.');
  const options = await generateAuthenticationOptions({
    rpID: site.rpId, userVerification: 'required',
    allowCredentials: mine.map((p) => ({ id: p.id, transports: transportsOf(p.transports) }))
  });
  challenges.set(sessionKey, { challenge: options.challenge, until: Date.now() + CHALLENGE_MS, kind: 'confirm', ...site });
  /* Ops' own sign-in and confirmations only; Rewards' (at) is left as it was. */
  return at ? options : { ...options, hints: PASSKEY_HINTS };
}

/** Throws unless one of this person's passkeys signed this challenge, with their finger, face or PIN. */
export async function confirm(userId: string, sessionKey: string, response: AuthenticationResponseJSON): Promise<string> {
  const c = challenges.get(sessionKey);
  challenges.delete(sessionKey);
  if (!c || c.kind !== 'confirm' || c.until <= Date.now()) throw badRequest('That took too long. Confirm again.');
  const { rows: [p] } = await pool.query<Row>(`select * from ops.passkeys where id = $1 and user_id = $2`, [response.id, userId]);
  if (!p) throw new ApiError(403, 'passkey_unknown', 'That passkey is not this login\'s.');
  let v;
  try {
    v = await verifyAuthenticationResponse({ response, expectedChallenge: c.challenge, expectedOrigin: c.origin, expectedRPID: c.rpId,
      requireUserVerification: true,
      credential: { id: p.id, publicKey: new Uint8Array(p.public_key), counter: Number(p.counter), transports: transportsOf(p.transports) } });
  } catch (e) {
    throw new ApiError(403, 'passkey_refused', `The device's answer could not be checked (${e instanceof Error ? e.message : 'unknown'}).`);
  }
  if (!v.verified) throw new ApiError(403, 'passkey_refused', 'The device did not confirm it.');
  await pool.query(`update ops.passkeys set counter = $2, last_used_at = now() where id = $1`, [p.id, v.authenticationInfo.newCounter]);
  return p.name;
}
