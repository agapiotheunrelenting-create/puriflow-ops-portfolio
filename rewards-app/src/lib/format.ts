/* How figures read on screen (South African conventions: R 1 234.50, 14:05, 12 Nov). */

/* As the till prints it: R 1 234.50 (a point for cents; the browser's own en-ZA form uses a comma). */
export const rand = (cents: number) => {
  const neg = cents < 0;
  const [whole, part] = (Math.abs(cents) / 100).toFixed(2).split('.');
  return `${neg ? '-' : ''}R ${whole!.replace(/\B(?=(\d{3})+(?!\d))/g, ' ')}.${part}`;
};

/** Rand typed by a person ("45", "45.5", "R45,50") as cents, or null. */
export function toCents(typed: string): number | null {
  const t = typed.replace(/[R\s]/gi, '').replace(',', '.');
  if (!t || !/^\d+(\.\d{0,2})?$/.test(t)) return null;
  return Math.round(Number(t) * 100);
}

const tz = 'Africa/Johannesburg';
export const time = (iso: string) => new Date(iso).toLocaleTimeString('en-ZA', { timeZone: tz, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
export const day = (iso: string) => new Date(iso).toLocaleDateString('en-ZA', { timeZone: tz, day: 'numeric', month: 'short' });
export const dayYear = (iso: string) => new Date(iso).toLocaleDateString('en-ZA', { timeZone: tz, day: 'numeric', month: 'short', year: 'numeric' });
export const shopToday = () => new Date(Date.now() + 2 * 3_600_000).toISOString().slice(0, 10);
export const isToday = (iso: string) => new Date(new Date(iso).getTime() + 2 * 3_600_000).toISOString().slice(0, 10) === shopToday();

export function when(iso: string): string {
  if (isToday(iso)) return `Today ${time(iso)}`;
  const days = Math.floor((Date.now() - new Date(iso).getTime()) / 86_400_000);
  if (days < 7) return `${new Date(iso).toLocaleDateString('en-ZA', { timeZone: tz, weekday: 'short' })} ${time(iso)}`;
  return dayYear(iso);
}

export function ago(iso: string | null): string {
  if (!iso) return 'No visits yet';
  const days = Math.floor((Date.now() - new Date(iso).getTime()) / 86_400_000);
  if (days <= 0) return 'Today';
  if (days === 1) return 'Yesterday';
  if (days < 30) return `${days} days ago`;
  const months = Math.floor(days / 30);
  return months === 1 ? 'A month ago' : `${months} months ago`;
}

export const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
export const firstName = (name: string) => name.trim().split(/\s+/)[0] ?? name;

/** A typed number in its usual SA spacing while it is being typed: 082 555 1234. */
export function looksLikePhone(q: string) {
  const d = q.replace(/[\s()+-]/g, '');
  return /^\d{9,12}$/.test(d);
}
