/* The branch's weather for the dashboard: asked when the dashboard opens and every 5 minutes while it is on screen, as
   Crate Diggers Radio asks (Ops reads the two weather services at most every 5 minutes itself). Never during a search
   or a refill. A reading older than 90 minutes is not used. */
import { useEffect, useState } from 'react';
import { api } from './api';
import type { Weather } from './types';

const EVERY = 5 * 60_000;
const FRESH = 90 * 60_000;
export const usable = (w: Weather | null): w is Weather & { condition: NonNullable<Weather['condition']>; tempC: number } =>
  !!w && !!w.condition && typeof w.tempC === 'number' && !!w.observedAt && Math.abs(Date.now() - Date.parse(w.observedAt)) <= FRESH;

export function useWeather(branch: string) {
  const [w, setW] = useState<Weather | null>(null);
  useEffect(() => {
    let alive = true;
    let last = 0;
    const load = () => {
      if (document.visibilityState !== 'visible') return;
      last = Date.now();
      api<Weather>('GET', '/weather').then((r) => { if (alive) setW(r); }).catch(() => { if (alive) setW(null); });
    };
    load();
    const t = setInterval(load, EVERY);
    const back = () => { if (document.visibilityState === 'visible' && Date.now() - last > EVERY) load(); };
    document.addEventListener('visibilitychange', back);
    return () => { alive = false; clearInterval(t); document.removeEventListener('visibilitychange', back); };
  }, [branch]);
  return usable(w) ? w : null;
}
