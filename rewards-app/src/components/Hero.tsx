import { useEffect, useRef, useState } from 'react';
import { Cloud, CloudDrizzle, CloudFog, CloudLightning, CloudRain, CloudSun, Moon, Snowflake, Sun } from 'lucide-react';
import { useLook, type Period } from '../lib/appearance';
import { greetingAt, periodAt } from '../lib/daypart';
import { useWeather } from '../lib/weather';
import type { Condition } from '../lib/types';
import { Ambience } from './Ambience';

/* The dashboard's welcome (the owner's pack, 14 November 2026; corrected 15 November: every theme and scene chosen
   shows at once). Its picture follows the theme on this device:
     Christmas — the approved Christmas banners: the light one in the morning, by day and at sunset, the navy one at night;
     Nature its waterfall, Techno its banner;
     Classic, Gradient and Black Professional — the four approved times of day (morning, daytime, sunset, night), with a
     soft crossfade.
   Classic, Gradient and Black Professional cycle through the four pictures by the branch's time (or the scene chosen).
   No colour is laid over any picture (the owner, 15 November 2026: the washes made them too bright, unnatural); only
   the weather is drawn over it, and a soft shade behind the words so they can be read.
   Over it, when effects are on, the branch's weather (src/components/Ambience.tsx). The words are live: a greeting with
   the person's name and only the weather actually read, never words from a mock-up. Decoration only: it takes no
   click, and it is short enough that the quick refill below stays on screen. */
const LABEL: Record<Condition, string> = { clear: 'Clear', partly: 'Partly cloudy', cloudy: 'Cloudy', fog: 'Misty', drizzle: 'Drizzle', rain: 'Rain', storm: 'Thunderstorms', snow: 'Snow' };
const ICON = { partly: CloudSun, cloudy: Cloud, fog: CloudFog, drizzle: CloudDrizzle, rain: CloudRain, storm: CloudLightning, snow: Snowflake } as const;
/* Said in the present, from the current reading only (the seventh review, F9): never a forecast for the day. */
const PHRASE: Partial<Record<Condition, string>> = { rain: 'raining now', drizzle: 'drizzling now', storm: 'stormy outside', fog: 'misty outside' };

function useNow(every = 60_000) {
  const [now, setNow] = useState(() => new Date());
  useEffect(() => { const t = setInterval(() => setNow(new Date()), every); return () => clearInterval(t); }, [every]);
  return now;
}

export function Hero({ christmas, name, branch }: { christmas: boolean; name: string; branch: string }) {
  const look = useLook();
  const weather = useWeather(branch);
  const now = useNow();
  const period: Period = look.scene === 'auto' ? periodAt(now, weather) : look.scene;
  const art = look.shown === 'christmas' ? 'xmas' : look.shown === 'nature' ? 'nature' : look.shown === 'techno' ? 'techno' : 'tod';
  /* Christmas follows the clock at the branch, not the colour mode: its light picture by day, its navy one at night. */
  const xmasNight = art === 'xmas' && periodAt(now, weather) === 'night';

  /* The time-of-day picture crossfades: the old one stays underneath while the new one fades in. */
  const [layers, setLayers] = useState<{ p: Period; id: number }[]>([{ p: period, id: 0 }]);
  useEffect(() => {
    setLayers((ls) => (ls[ls.length - 1]!.p === period ? ls : [...ls.slice(-1), { p: period, id: ls[ls.length - 1]!.id + 1 }]));
    const t = setTimeout(() => setLayers((ls) => ls.slice(-1)), 1600);
    return () => clearTimeout(t);
  }, [period]);

  /* Effects pause when the welcome is off screen or the app is in the background. */
  const ref = useRef<HTMLElement>(null);
  const [paused, setPaused] = useState(false);
  useEffect(() => {
    const el = ref.current;
    if (!el || typeof IntersectionObserver === 'undefined') return;
    let seen = true;
    const update = () => setPaused(!seen || document.visibilityState !== 'visible');
    const io = new IntersectionObserver(([e]) => { seen = !!e?.isIntersecting; update(); });
    io.observe(el);
    document.addEventListener('visibilitychange', update);
    return () => { io.disconnect(); document.removeEventListener('visibilitychange', update); };
  }, []);

  const first = name.split(' ')[0] ?? name;
  const w = weather;
  const phrase = !w ? null : w.tempC >= 30 ? 'hot outside' : w.tempC <= 8 ? 'chilly outside' : w.condition === 'clear' && w.isDay ? 'sunny outside' : w.condition === 'partly' && w.isDay ? 'mostly sunny' : PHRASE[w.condition] ?? null;
  const greeting = `${christmas ? 'Merry Christmas' : greetingAt(now)}, ${first}${phrase ? ` · ${phrase}` : ''}`;
  const WxIcon = w ? (w.condition === 'clear' ? (w.isDay ? Sun : Moon) : ICON[w.condition]) : null;

  return (
    <section ref={ref} className={`hero hero--${art}${xmasNight ? ' hero--xmas-night' : ''}${paused ? ' is-paused' : ''}`} aria-label="Welcome" data-period={period} data-weather={w?.condition ?? 'none'}>
      <div className="hero__bg" aria-hidden="true">
        {art === 'tod'
          ? layers.map((l, i) => <div key={l.id} className={`hero__scene hero__scene--${l.p}${i < layers.length - 1 ? ' is-under' : layers.length > 1 ? ' is-in' : ''}`} />)
          : <div className="hero__scene" />}
        {art !== 'xmas' && <div className="hero__scrim" />}
        {art === 'nature' && <img className="hero__leaves" src="/scenes/nature-corner.webp" width="380" height="185" alt="" />}
      </div>
      {look.effects && w && <Ambience weather={w} period={period} />}
      <div className="hero__words">
        <p className={`hero__greet${art === 'xmas' ? '' : ' hero__greet--day'}`}>{greeting}</p>
        <p className="hero__hello">Welcome to</p>
        <h1 className="hero__title">Puriflow <span>Rewards</span></h1>
        {w && WxIcon && (
          <p className="hero__wx"><WxIcon size={16} aria-hidden="true" /> {w.tempC}° · {w.label ?? (w.isDay && w.condition === 'clear' ? 'Sunny' : w.isDay && w.condition === 'partly' ? 'Mostly sunny' : LABEL[w.condition])} · {w.branch}</p>
        )}
      </div>
    </section>
  );
}
