/* The time of day at the branch (South African time, whatever the device's clock zone), for the dashboard's scene and
   greeting. The sun's times come from the branch's weather when there is a recent reading; otherwise Johannesburg's
   usual sunrise and sunset for the month. */
import type { Period } from './appearance';

const SAST = new Intl.DateTimeFormat('en-ZA', { timeZone: 'Africa/Johannesburg', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
export function minutesSast(d: Date): number {
  const parts = SAST.formatToParts(d);
  const h = Number(parts.find((p) => p.type === 'hour')?.value ?? 0);
  const m = Number(parts.find((p) => p.type === 'minute')?.value ?? 0);
  return (h % 24) * 60 + m;
}
const MONTH = new Intl.DateTimeFormat('en-ZA', { timeZone: 'Africa/Johannesburg', month: 'numeric' });
/* Johannesburg, the middle of each month (minutes after midnight): sunrise, sunset. */
const USUAL: [number, number][] = [[320, 1140], [345, 1125], [365, 1095], [380, 1070], [400, 1050], [415, 1045], [415, 1055], [395, 1070], [365, 1080], [330, 1095], [310, 1120], [310, 1135]];

/** Morning from half an hour before sunrise to 11:00; daytime to two hours before sunset; sunset to 40 minutes after
    it; night after that. */
export function periodAt(now: Date, sun?: { sunrise?: string | null; sunset?: string | null } | null): Period {
  const usual = USUAL[Number(MONTH.format(now)) - 1] ?? [330, 1110];
  const rise = sun?.sunrise ? minutesSast(new Date(sun.sunrise)) : usual[0];
  const set = sun?.sunset ? minutesSast(new Date(sun.sunset)) : usual[1];
  const m = minutesSast(now);
  if (m < rise - 30 || m >= set + 40) return 'night';
  if (m < 11 * 60) return 'morning';
  if (m < set - 120) return 'day';
  return 'sunset';
}

export function greetingAt(now: Date): string {
  const m = minutesSast(now);
  return m < 12 * 60 && m >= 4 * 60 ? 'Good morning' : m >= 12 * 60 && m < 17 * 60 ? 'Good afternoon' : 'Good evening';
}
