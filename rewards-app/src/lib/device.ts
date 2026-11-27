/* The app on this device: installing it as an app, a new version, and the Christmas look. */
import { useEffect, useState } from 'react';

/* ── Install (Chrome and Edge on Windows and Android offer it; iPhone uses Share → Add to Home Screen) ── */
interface InstallEvent extends Event { prompt: () => Promise<void>; userChoice: Promise<{ outcome: string }> }
let deferred: InstallEvent | null = null;
const subs = new Set<() => void>();
const tell = () => subs.forEach((f) => f());

if (typeof window !== 'undefined') {
  window.addEventListener('beforeinstallprompt', (e) => {
    e.preventDefault();
    deferred = e as InstallEvent;
    tell();
  });
  window.addEventListener('appinstalled', () => {
    deferred = null;
    tell();
  });
}

export const installed = () =>
  typeof window !== 'undefined' && (window.matchMedia('(display-mode: standalone)').matches || window.matchMedia('(display-mode: window-controls-overlay)').matches || (navigator as any).standalone === true);
export const isIOS = () => /iPhone|iPad|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);

export function useInstall() {
  const [, force] = useState(0);
  useEffect(() => {
    const f = () => force((n) => n + 1);
    subs.add(f);
    return () => { subs.delete(f); };
  }, []);
  return {
    canPrompt: !!deferred,
    installed: installed(),
    ios: isIOS(),
    async install() {
      if (!deferred) return false;
      await deferred.prompt();
      const { outcome } = await deferred.userChoice;
      deferred = null;
      tell();
      return outcome === 'accepted';
    }
  };
}

/* ── A new version waiting ─────────────────────────────────────── */
let waiting: ServiceWorker | null = null;
const updateSubs = new Set<() => void>();
export function registerWorker() {
  if (!('serviceWorker' in navigator) || !import.meta.env.PROD) return;
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('/sw.js').then((reg) => {
      const watch = (w: ServiceWorker | null) => {
        if (!w) return;
        w.addEventListener('statechange', () => {
          if (w.state === 'installed' && navigator.serviceWorker.controller) { waiting = w; updateSubs.forEach((f) => f()); }
        });
      };
      if (reg.waiting && navigator.serviceWorker.controller) { waiting = reg.waiting; updateSubs.forEach((f) => f()); }
      reg.addEventListener('updatefound', () => watch(reg.installing));
      /* A new release is looked for every 2 minutes (23 November 2026; was 10) and whenever the app comes back to the
         screen, so the Update button and the bar show soon after it is out. sw.js is a few hundred bytes. */
      setInterval(() => reg.update().catch(() => undefined), 2 * 60_000);
      document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') reg.update().catch(() => undefined); });
    }).catch(() => undefined);
    /* Reload only when a new version takes over from an older one: the very first install on a device takes the page
       without a reload, so nothing typed on the sign-in is lost (found 16 November 2026). */
    let controlled = !!navigator.serviceWorker.controller;
    let reloaded = false;
    navigator.serviceWorker.addEventListener('controllerchange', () => {
      if (!controlled) { controlled = true; return; }
      if (!reloaded) { reloaded = true; location.reload(); }
    });
  });
}
export function useUpdate() {
  const [ready, setReady] = useState(!!waiting);
  useEffect(() => {
    const f = () => setReady(true);
    updateSubs.add(f);
    return () => { updateSubs.delete(f); };
  }, []);
  return { ready, apply: () => waiting?.postMessage('update') };
}

/* ── Christmas: Auto from 5 November to 26 December (as the office app), or on, or off ── */
export function christmasOn(setting: 'auto' | 'on' | 'off' | undefined, at = new Date()): boolean {
  if (setting === 'on') return true;
  if (setting === 'off') return false;
  const d = new Date(at.getTime() + 2 * 3_600_000);
  const m = d.getUTCMonth() + 1;
  const day = d.getUTCDate();
  return (m === 11 && day >= 5) || (m === 12 && day <= 26);
}

/** The reload button (the owner, 16 November 2026: "an active reload button … when new changes are released"): the
    newest version of the app if there is one, otherwise the page again. The look, the sign-in and the screen stay. */
export async function reloadApp() {
  try {
    const reg = await navigator.serviceWorker?.getRegistration?.();
    if (reg && navigator.serviceWorker.controller) {
      await reg.update().catch(() => undefined);
      const fresh = reg.waiting ?? (reg.installing ? await new Promise<ServiceWorker | null>((res) => {
        const w = reg.installing!;
        const t = setTimeout(() => res(null), 5000);
        w.addEventListener('statechange', () => { if (w.state === 'installed') { clearTimeout(t); res(w); } });
      }) : null);
      if (fresh) {
        fresh.postMessage('update'); /* the page reloads itself when the new version takes over (registerWorker) */
        setTimeout(() => location.reload(), 4000);
        return;
      }
    }
  } catch { /* the page again, below */ }
  location.reload();
}

/** Which install directions fit this browser, when it does not offer the install itself. */
export function installKind(): 'ios' | 'android' | 'desktop' {
  if (isIOS()) return 'ios';
  return /Android/i.test(navigator.userAgent) ? 'android' : 'desktop';
}
