import { pool } from '../db/pool.js';
import { activePass } from '../services/afterHours.js';

/**
 * The office's operating hours, enforced here rather than only on the
 * screen.
 *
 * The office app has always hidden itself outside hours. In the live
 * setup that is not enough: the screen runs on the person's own
 * computer, and anything it hides can be un-hidden. So when Management
 * has switched the lock on (Settings → Access control → Operating
 * hours), the server refuses sign-in and every request from anyone
 * below Management outside those hours. Management is never locked
 * out — someone has to be able to switch it off again.
 *
 * Hours are read in Johannesburg time. The server runs in UTC on
 * Render; "opens at 08:30" means 08:30 in the shop.
 */
export interface OfficeHours {
  enabled?: boolean;
  openAt?: string;
  lockAt?: string;
  weekends?: boolean;
  /** Settings → Access control → Sign out after inactivity, in minutes ("0" never). */
  idleMinutes?: string;
}

/* v142 (the owner, 20 October: an hour with no use signs out): the office's own figure once saved; an hour until then. */
export const IDLE_MINUTES_DEFAULT = 60;
export async function idleMinutes(): Promise<number> {
  const raw = (await officeHours()).idleMinutes;
  const n = raw === undefined || raw === null || String(raw).trim() === '' ? IDLE_MINUTES_DEFAULT : Number(raw);
  return Number.isFinite(n) && n >= 0 ? Math.floor(n) : IDLE_MINUTES_DEFAULT;
}

const minutes = (hhmm: unknown): number | null => {
  const m = /^(\d{1,2}):(\d{2})$/.exec(String(hhmm ?? ''));
  if (!m) return null;
  const h = Number(m[1]);
  const mm = Number(m[2]);
  return h <= 24 && mm < 60 ? h * 60 + mm : null;
};

/** The shop's clock: weekday and minutes past midnight in Johannesburg. */
export function shopClock(at: Date): { weekend: boolean; minute: number } {
  const parts = new Intl.DateTimeFormat('en-ZA', {
    timeZone: 'Africa/Johannesburg', weekday: 'short', hour: '2-digit', minute: '2-digit', hourCycle: 'h23'
  }).formatToParts(at);
  const get = (t: string) => parts.find((p) => p.type === t)?.value ?? '';
  const day = get('weekday');
  return { weekend: day === 'Sat' || day === 'Sun', minute: Number(get('hour')) * 60 + Number(get('minute')) };
}

/**
 * Why the office is closed right now, or null when it is open. Pure, so
 * it is tested against fixed times rather than whatever the clock says.
 * A time that is missing or unreadable never locks anyone out: a lock
 * nobody can explain is worse than none.
 */
export function closedReason(h: OfficeHours, at: Date = new Date()): string | null {
  if (!h?.enabled) return null;
  const open = minutes(h.openAt);
  const lock = minutes(h.lockAt);
  if (open === null || lock === null || open >= lock) return null;
  const now = shopClock(at);
  if (!h.weekends && now.weekend) return 'The office system is closed at weekends. Management can still sign in.';
  if (now.minute < open) return `The office system opens at ${h.openAt}. Management can still sign in.`;
  if (now.minute >= lock) return `The office system locked at ${h.lockAt}. Management can still sign in.`;
  return null;
}

/* Read on every signed-in request, so kept for half a minute rather
   than asked of the database each time. Saving the settings forgets it
   at once, so a change applies on the next request. */
let cached: { at: number; hours: OfficeHours } | null = null;
const KEEP_MS = 30_000;

export const forgetOfficeHours = () => {
  cached = null;
};

export async function officeHours(): Promise<OfficeHours> {
  if (cached && Date.now() - cached.at < KEEP_MS) return cached.hours;
  const { rows } = await pool.query<{ value: OfficeHours }>(
    `select value from ops.settings where key = 'access'`
  );
  cached = { at: Date.now(), hours: rows[0]?.value ?? {} };
  return cached.hours;
}

/**
 * Null when this person may work now; otherwise the reason they may not.
 * With the id, an approved after-hours pass that has not run out lets
 * them through (v93, services/afterHours.ts); the pass is only looked
 * for when the office is closed, so inside hours this costs nothing.
 */
export async function outOfHours(role: string, userId?: string): Promise<string | null> {
  if (role === 'Management') return null;
  const reason = closedReason(await officeHours());
  if (!reason || !userId) return reason;
  return (await activePass(userId)) ? null : reason;
}
