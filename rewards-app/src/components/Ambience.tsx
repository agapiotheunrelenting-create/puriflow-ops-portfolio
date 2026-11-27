import { useEffect, useState } from 'react';
import type { Period } from '../lib/appearance';
import type { Weather } from '../lib/types';

/* The weather over the dashboard's scene, only from a recent reading at the branch (src/lib/weather.ts), drawn the way
   Crate Diggers Radio draws its sky (the owner, 15 November 2026: "the app … is not showing any thunder, just rain … the
   radio does it very well"): clouds, rain as light, moderate or heavy as reported and slanted by the wind, and in a
   thunderstorm real lightning — a flash, a second fainter one, often a forked bolt — at random moments, about one every
   9 seconds in a full storm, never two within 1.2 seconds. A warm glow for sun, a tint for heat or cold. It takes no
   clicks, has no lightning or falling rain with reduced motion, pauses when off screen, and is not drawn at all when
   effects are off. */
const DROPS = Array.from({ length: 44 }, (_, i) => ({ left: (i * 37 + (i > 21 ? 13 : 0)) % 100, delay: ((i * 53) % 100) / 100, dur: 0.7 + ((i * 29) % 40) / 100 }));
const rand = (a: number, b: number) => a + Math.random() * (b - a);
const expo = (mean: number) => -Math.log(1 - Math.random()) * mean;
const still = () => typeof window !== 'undefined' && !!window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;

/** A jagged bolt from the top of the scene, with a fork from its middle half the time (the radio's strike). */
function boltPath(): { main: string; fork: string | null } {
  const x0 = Math.random() < 0.5 ? rand(27, 39) : rand(61, 86), y1 = rand(45, 75);
  const pts: [number, number][] = [[x0, 0]];
  for (let y = 0, x = x0; y < y1;) { y += rand(0.06, 0.14) * y1; x += rand(-0.09, 0.09) * y1 * 0.6; pts.push([x, Math.min(y, y1)]); }
  const side = Math.random() < 0.5 ? -1 : 1;
  const fork = pts.length > 3 ? pts.slice(Math.floor(pts.length / 2)).map(([x, y], i) => [x + i * rand(1.2, 2.6) * side, y] as [number, number]) : null;
  const d = (p: [number, number][]) => p.map(([x, y], i) => `${i ? 'L' : 'M'}${x.toFixed(1)} ${y.toFixed(1)}`).join(' ');
  return { main: d(pts), fork: fork ? d(fork) : null };
}

function Lightning({ strength }: { strength: number }) {
  const [strike, setStrike] = useState<{ n: number; bolt: ReturnType<typeof boltPath> | null } | null>(null);
  useEffect(() => {
    if (strength <= 0.3 || still()) return;
    let timer = 0, n = 0;
    const next = (first: boolean) => {
      const wait = first ? expo(9000 / strength) : Math.max(1200, expo(9000 / strength));
      timer = window.setTimeout(() => {
        /* nothing while the page is hidden; the next one is still scheduled */
        if (document.visibilityState === 'visible') setStrike({ n: ++n, bolt: Math.random() < 0.65 ? boltPath() : null });
        next(false);
      }, wait);
    };
    next(true);
    return () => window.clearTimeout(timer);
  }, [strength]);
  if (!strike) return null;
  return (
    <span key={strike.n} className="amb__strike">
      <span className="amb__flash" />
      {strike.bolt && (
        <svg className="amb__bolt" viewBox="0 0 100 100" preserveAspectRatio="none">
          <path d={strike.bolt.main} />
          {strike.bolt.fork && <path d={strike.bolt.fork} className="amb__fork" />}
        </svg>
      )}
    </span>
  );
}

export function Ambience({ weather, period }: { weather: Weather & { tempC: number }; period: Period }) {
  const c = weather.condition;
  if (!c) return null;
  const cloudy = c === 'partly' || c === 'cloudy' || c === 'fog' || c === 'drizzle' || c === 'rain' || c === 'storm' || c === 'snow';
  const wet = c === 'drizzle' || c === 'rain' || c === 'storm';
  /* rain as strong as reported (the radio's strengths); an older reading without them as before */
  const rain = weather.rain ?? (c === 'storm' ? 0.85 : c === 'rain' ? 0.6 : 0);
  const drizzle = weather.drizzle ?? (c === 'drizzle' ? 0.65 : 0);
  const count = c === 'drizzle' || (rain === 0 && drizzle > 0) ? Math.round(10 + 10 * Math.min(1, drizzle)) : Math.round(12 + 30 * Math.min(1, rain));
  const fast = rain >= 0.9 ? 0.78 : 1;
  const storm = weather.storm ?? (c === 'storm' ? 1 : 0);
  /* the wind's slant: + blows the rain to the right (the radio's wind) */
  const wind = weather.wind ?? -0.21;
  const tilt = Math.max(-26, Math.min(26, (-Math.atan(wind) * 180) / Math.PI));
  const tint = weather.tempC >= 30 ? ' amb--hot' : weather.tempC <= 8 ? ' amb--cold' : '';
  const heavy = rain >= 0.9 ? ' amb--heavy' : '';
  return (
    <div className={`amb amb--${c}${heavy}${tint}${period === 'night' ? ' amb--night' : ''}`} aria-hidden="true" data-testid="ambience"
      data-rain={wet ? count : 0} data-storm={storm > 0.3 ? 'on' : 'off'}
      style={{ ['--amb-tilt' as string]: `${tilt.toFixed(1)}deg`, ['--amb-dx' as string]: `${(wind * 190).toFixed(0)}px` }}>
      {(c === 'clear' || c === 'partly') && period !== 'night' && weather.isDay && <span className="amb__sun" />}
      {cloudy && <><span className="amb__cloud amb__cloud--a" /><span className="amb__cloud amb__cloud--b" />{c !== 'partly' && <span className="amb__cloud amb__cloud--c" />}</>}
      {wet && (
        <span className="amb__rain">
          {DROPS.slice(0, count).map((d, i) => (
            <i key={i} style={{ left: `${d.left}%`, animationDelay: `${-d.delay}s`, animationDuration: `${(d.dur * fast).toFixed(2)}s` }} />
          ))}
        </span>
      )}
      {storm > 0.3 && <Lightning strength={storm} />}
    </div>
  );
}
