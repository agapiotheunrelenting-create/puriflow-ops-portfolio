/* Light, dark, or following the device — chosen per device in the top bar, kept on this device only. */
import { useEffect, useState } from 'react';
import { applyLook } from './appearance';

export type ThemeChoice = 'auto' | 'light' | 'dark';
const KEY = 'pr.theme';

function read(): ThemeChoice {
  try {
    const v = localStorage.getItem(KEY);
    return v === 'light' || v === 'dark' ? v : 'auto';
  } catch {
    return 'auto';
  }
}
const systemDark = () => typeof window !== 'undefined' && window.matchMedia('(prefers-color-scheme: dark)').matches;

export function applyTheme(choice: ThemeChoice = read()) {
  const dark = choice === 'dark' || (choice === 'auto' && systemDark());
  /* The colour mode, with the theme family's own rule (Techno is always dark; Nature has no dark look). */
  applyLook(dark);
}

export function useTheme() {
  const [choice, setChoice] = useState<ThemeChoice>(read);
  useEffect(() => {
    applyTheme(choice);
    try { if (choice === 'auto') localStorage.removeItem(KEY); else localStorage.setItem(KEY, choice); } catch { /* private window */ }
    if (choice !== 'auto') return;
    const mq = window.matchMedia('(prefers-color-scheme: dark)');
    const f = () => applyTheme('auto');
    mq.addEventListener('change', f);
    return () => mq.removeEventListener('change', f);
  }, [choice]);
  const dark = choice === 'dark' || (choice === 'auto' && systemDark());
  /* Three presses go round: following the device → the other look → the device's own look → following the device again. */
  const sys: ThemeChoice = systemDark() ? 'dark' : 'light';
  const next = () => setChoice(choice === 'auto' ? (sys === 'dark' ? 'light' : 'dark') : choice !== sys ? sys : 'auto');
  return { choice, dark, next, set: setChoice };
}
