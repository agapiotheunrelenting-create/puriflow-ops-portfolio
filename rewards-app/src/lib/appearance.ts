/* The look, in layers that never touch one another (the owner's pack, 14 November 2026): the colour mode (light or
   dark, src/lib/theme.ts), the theme family (Classic Water, Gradient Aqua, Nature, Techno), Christmas (the shop's
   setting), the time of day and the weather. The family, the scene and the effects are chosen per device and kept on
   this device only; changing them changes attributes on <html> and nothing else, so a customer or a refill on screen
   is never reset.
   The owner, 15 November 2026 ("when you switch between Techno, Classic and Nature the dashboard doesn't update"):
   every choice shows at once. Christmas is one of the themes while the shop's Christmas is on (and the first look on a
   device that has not chosen one); the scene changes every theme's banner; Nature is always light, Techno always dark,
   so neither is ever replaced by another theme. */
import { useEffect, useState } from 'react';
import { christmasOn } from './device';

export type Family = 'christmas' | 'classic' | 'gradient' | 'nature' | 'black' | 'techno';
export type Period = 'morning' | 'day' | 'sunset' | 'night';
export type SceneChoice = 'auto' | Period;
export const FAMILY_LABEL: Record<Family, string> = { christmas: 'Christmas', classic: 'Classic Water', gradient: 'Gradient Aqua', nature: 'Nature', black: 'Black & Blue', techno: 'Techno' };
export const SCENE_LABEL: Record<SceneChoice, string> = { auto: 'Auto', morning: 'Morning', day: 'Daytime', sunset: 'Sunset', night: 'Night' };

const KEYS = { family: 'pr.family', effects: 'pr.effects', scene: 'pr.scene', techno: 'pr.techno', black: 'pr.black' } as const;
const get = (k: string) => { try { return localStorage.getItem(k); } catch { return null; } };
const put = (k: string, v: string | null) => { try { if (v === null) localStorage.removeItem(k); else localStorage.setItem(k, v); } catch { /* private window */ } };
/** null: this device has not chosen a theme (Christmas while the season is on, otherwise Classic). */
const asFamily = (v: string | null): Family | null => (v === 'christmas' || v === 'classic' || v === 'gradient' || v === 'nature' || v === 'black' || v === 'techno' ? v : null);
/** The season this device last read from the shop (App.tsx keeps it), so the first frame already shows it. */
const seasonKept = () => { const v = get('pr.season'); return v === 'on' || v === 'off' ? v : 'auto'; };
const asScene = (v: string | null): SceneChoice => (v === 'morning' || v === 'day' || v === 'sunset' || v === 'night' ? v : 'auto');

/* Movement (the weather on the dashboard, the sign-in's smoke, lights and droplets): 'auto' follows the device (none when
   it asks for less motion, as Android's battery saver and "Remove animations" do); 'on' shows it anyway (the owner, 16
   November 2026: "literally no animations"); 'off' never. */
export type Motion = 'auto' | 'on' | 'off';
const asMotion = (v: string | null): Motion => (v === 'on' || v === 'off' ? v : 'auto');
const lessMotion = () => typeof window !== 'undefined' && !!window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
interface Stored { chosen: Family | null; motion: Motion; scene: SceneChoice; technoAllowed: boolean; blackAllowed: boolean; season: boolean }
export interface Look { family: Family; effects: boolean; motion: Motion; scene: SceneChoice; technoAllowed: boolean; blackAllowed: boolean; season: boolean }
/* Techno and Black & Blue may be chosen unless the shop says otherwise (the server's own default): a device that has not
   read the settings yet already shows the look chosen on it, from the first paint, instead of Classic for a moment. */
let stored: Stored = { chosen: asFamily(get(KEYS.family)), motion: asMotion(get(KEYS.effects)), scene: asScene(get(KEYS.scene)), technoAllowed: get(KEYS.techno) !== '0', blackAllowed: get(KEYS.black) !== '0', season: christmasOn(seasonKept()) };
let modeDark = false;
const lookOf = (s: Stored): Look => ({ family: s.chosen ?? (s.season ? 'christmas' : 'classic'), effects: s.motion === 'on' || (s.motion === 'auto' && !lessMotion()), motion: s.motion, scene: s.scene, technoAllowed: s.technoAllowed, blackAllowed: s.blackAllowed, season: s.season });
const subs = new Set<() => void>();

/** The family actually shown: Techno and Black & Blue only while a Senior Manager allows them, Christmas only in its
    season. */
export function shownFamily(l: Look = lookOf(stored)): Family {
  if (l.family === 'techno') return l.technoAllowed ? 'techno' : 'classic';
  if (l.family === 'black') return l.blackAllowed ? 'black' : 'classic';
  if (l.family === 'christmas') return l.season ? 'christmas' : 'classic';
  return l.family;
}

/** Puts the look on <html>: called by the colour mode whenever it is worked out, and by every change here. */
export function applyLook(dark = modeDark) {
  modeDark = dark;
  const family = shownFamily();
  const el = document.documentElement;
  /* Techno and Black & Blue are dark designs and Nature a light one (its dark revision was rejected): each always
     wears its own tokens.
     Christmas wears Classic's colours with its own pictures. */
  /* Nature follows light and dark like Classic (the owner, 16 Nov: "light and dark mode switching works correctly within
     the Nature theme"; it replaces the pack's "no dark Nature"). */
  const isDark = family === 'techno' || family === 'black' || dark;
  el.dataset.theme = isDark ? 'dark' : 'light';
  el.dataset.family = family === 'christmas' ? 'classic' : family;
  el.dataset.look = family;
  el.dataset.effects = stored.motion;
  document.querySelector('meta[name="theme-color"]')?.setAttribute('content', family === 'techno' ? '#050d2a' : family === 'black' ? '#0a0b0d' : isDark ? '#041427' : '#062b51');
}

function change(patch: Partial<Stored>) {
  stored = { ...stored, ...patch };
  put(KEYS.family, stored.chosen);
  put(KEYS.effects, stored.motion === 'auto' ? null : stored.motion);
  put(KEYS.scene, stored.scene === 'auto' ? null : stored.scene);
  put(KEYS.techno, stored.technoAllowed ? null : '0');
  put(KEYS.black, stored.blackAllowed ? null : '0');
  applyLook();
  subs.forEach((f) => f());
}
export const setFamily = (family: Family) => change({ chosen: family });
export const setEffects = (on: boolean) => change({ motion: on ? 'on' : 'off' });
export const setScene = (scene: SceneChoice) => change({ scene });
/** The themes whose welcome cycles through the four times of day; the others have one picture (Christmas its day and
    night pair, by the clock). */
export const cycles = (f: Family) => f === 'classic' || f === 'gradient' || f === 'black';
/** From the server's settings, at sign-in and whenever they are read again. */
export const setTechnoAllowed = (ok: boolean) => { if (ok !== stored.technoAllowed) change({ technoAllowed: ok }); };
export const setBlackAllowed = (ok: boolean) => { if (ok !== stored.blackAllowed) change({ blackAllowed: ok }); };
/** The shop's Christmas (or this device's own season setting), from the app whenever it is worked out. */
export const setChristmasSeason = (on: boolean) => { if (on !== stored.season) change({ season: on }); };

if (typeof window !== 'undefined' && window.matchMedia) {
  window.matchMedia('(prefers-reduced-motion: reduce)').addEventListener?.('change', () => subs.forEach((f) => f()));
}

export function useLook() {
  const [, tick] = useState(0);
  useEffect(() => {
    const f = () => tick((n) => n + 1);
    subs.add(f);
    return () => { subs.delete(f); };
  }, []);
  const l = lookOf(stored);
  return { ...l, shown: shownFamily(l), dark: modeDark };
}
