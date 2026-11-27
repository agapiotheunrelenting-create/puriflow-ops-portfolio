/* The Rewards API (Puriflow Ops, /rewards). One place for the token, the request key that makes a repeated press
   safe, and what the screens are told when something goes wrong. */

const BASE = String(import.meta.env?.VITE_API_BASE ?? '').replace(/\/+$/, '') + '/rewards';
const STORE = 'pr.session';
/* This device's own key once a Senior Manager's code let it in (the owner, 15 November 2026): sent with every call. */
const DEVICE_STORE = 'pr.device';

export interface Session {
  token: string;
  expiresAt: string;
}

export class ApiError extends Error {
  constructor(readonly status: number, readonly code: string, message: string, readonly detail?: any, readonly fields?: Record<string, string>) {
    super(message);
  }
}

let session: Session | null = load();
const listeners = new Set<(reason: 'signed_out' | 'closed' | 'expired', message?: string) => void>();

function load(): Session | null {
  try {
    const raw = localStorage.getItem(STORE);
    if (!raw) return null;
    const s = JSON.parse(raw) as Session;
    if (!s?.token || !s.expiresAt || Date.parse(s.expiresAt) <= Date.now()) {
      localStorage.removeItem(STORE);
      return null;
    }
    return s;
  } catch {
    return null;
  }
}

export const getSession = () => session;

let deviceKey: string | null = (() => { try { return localStorage.getItem(DEVICE_STORE); } catch { return null; } })();
export const getDeviceKey = () => deviceKey;
export function setDeviceKey(k: string | null) {
  deviceKey = k;
  try {
    if (k) localStorage.setItem(DEVICE_STORE, k);
    else localStorage.removeItem(DEVICE_STORE);
  } catch {
    /* private window: the device is let in for as long as the tab is open */
  }
}
/** Told when the server answers that this device is not on Rewards' list (the lock is on). */
const blockedListeners = new Set<() => void>();
export function onDeviceBlocked(fn: () => void) {
  blockedListeners.add(fn);
  return () => { blockedListeners.delete(fn); };
}
export function setSession(s: Session | null) {
  session = s;
  try {
    if (s) localStorage.setItem(STORE, JSON.stringify(s));
    else localStorage.removeItem(STORE);
  } catch {
    /* private window: the session lasts as long as the tab */
  }
}
/** Told when the server ends the session (signed out elsewhere, revoked, the lock). */
export function onSessionEnd(fn: (reason: 'signed_out' | 'closed' | 'expired', message?: string) => void) {
  listeners.add(fn);
  return () => { listeners.delete(fn); };
}
const ended = (reason: 'signed_out' | 'closed' | 'expired', message?: string) => listeners.forEach((fn) => fn(reason, message));

/** A request key: made once for an action and sent again unchanged on a retry, so the server does it only once. */
export const newKey = () => `rw:${crypto.randomUUID()}`;

export async function api<T = any>(method: string, path: string, body?: unknown, opts: { key?: string; signal?: AbortSignal; auth?: boolean } = {}): Promise<T> {
  const headers: Record<string, string> = { Accept: 'application/json' };
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  /* The sign-in this request carries. Only a refusal of that one ends it: an answer to an older or token-less request
     that lands after a fresh sign-in leaves the fresh one alone (the owner, 16 November 2026: "during the day, they
     shouldn't get logged out"). */
  const sent = opts.auth !== false ? session : null;
  if (sent) headers.Authorization = `Bearer ${sent.token}`;
  if (deviceKey) headers['X-Rewards-Device'] = deviceKey;
  if (method !== 'GET') headers['Idempotency-Key'] = opts.key ?? newKey();
  let res: Response;
  try {
    /* No cache mode here (the owner, 16 Nov: "this app is really slow"): Chromium skips its preflight cache for a
       no-store request, so every call paid a second trip first. The server's own Cache-Control: no-store and Vary: *
       still keep every answer out of the browser's cache. */
    res = await fetch(BASE + path, { method, headers, body: body === undefined ? undefined : JSON.stringify(body), signal: opts.signal, credentials: 'omit' });
  } catch (err) {
    if ((err as Error).name === 'AbortError') throw err;
    throw new ApiError(0, 'network', 'No connection. Check the internet and try again.');
  }
  /* The answer read whole, or not at all (the seventh review, F3): an interrupted read is an interruption, and a
     success whose answer cannot be read is a lost reply — the screen keeps its request key and is told to press again,
     so the server answers the retry with what it already did, never doing it twice. */
  let data: any = null;
  let unreadable = false;
  try {
    const text = await res.text();
    data = text ? JSON.parse(text) : null;
  } catch (err) {
    if ((err as Error).name === 'AbortError') throw err;
    unreadable = true;
  }
  if (res.ok && (unreadable || data === null || typeof data !== 'object')) {
    throw new ApiError(0, 'network', 'The answer did not arrive whole. Press again: it is done once.');
  }
  if (!res.ok) {
    const e = data?.error ?? {};
    const error = new ApiError(res.status, e.code ?? 'error', e.message ?? 'Something went wrong. Try again.', e.detail, e.fields);
    const current = !!sent && session?.token === sent.token;
    if (res.status === 401 && current) {
      setSession(null);
      ended('expired');
    }
    if (res.status === 403 && e.code === 'outside_hours' && current) ended('closed', error.message);
    if (res.status === 403 && e.code === 'device_not_registered') blockedListeners.forEach((fn) => fn());
    throw error;
  }
  return data as T;
}

export const isNetwork = (e: unknown) => e instanceof ApiError && e.code === 'network';
export const messageOf = (e: unknown) => (e instanceof Error ? e.message : 'Something went wrong. Try again.');
