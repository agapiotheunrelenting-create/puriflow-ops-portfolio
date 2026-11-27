import { useEffect, useRef, useState, type ReactNode } from 'react';
import { ChevronDown, Clock, Download, Ellipsis, History, LayoutDashboard, LogOut, MapPin, Monitor, Moon, RefreshCw, Settings, Sun, Users, Wallet } from 'lucide-react';
import type { Me } from '../lib/types';
import { useInstall, useUpdate } from '../lib/device';
import { safeReload } from './UpdateBar';
import { useTheme } from '../lib/theme';
import { BottleIcon } from './Art';
import { LookMenu } from './LookMenu';
import { useLook } from '../lib/appearance';
import { useToast } from './ui';

export type Route = 'counter' | 'customers' | 'customer' | 'credit' | 'flags' | 'activity' | 'dashboard' | 'settings';

const roleName = (r: string) => (r === 'Management' ? 'Senior Manager' : r);
/** "18:30" → "6:30 PM", as the approved design writes the hours. */
export const clock12 = (hhmm: string) => {
  const [h, m] = hhmm.split(':').map(Number) as [number, number];
  if (h === 24 || (h === 0 && m === 0 && hhmm === '24:00')) return '12:00 AM';
  return `${((h + 11) % 12) + 1}:${String(m).padStart(2, '0')} ${h < 12 ? 'AM' : 'PM'}`;
};

/* The frame: the navy menu on the left (a bottom bar on a phone), a slim top bar with the branch, whether Rewards is
   open, the hours, the light/dark switch and who is signed in. The menu follows what the server lets the person do. */
export function Shell({ me, route, christmas, branches, onBranch, onSignOut, children, onInstallHelp }: {
  me: Me; route: Route; christmas: boolean; branches: string[]; onBranch: (branch: string) => Promise<void>; onSignOut: () => void; children: ReactNode; onInstallHelp: () => void;
}) {
  const install = useInstall();
  const theme = useTheme();
  const shownLook = useLook().shown;
  const xmasLook = shownLook === 'christmas';
  /* Black & Blue and Techno are always dark: there the light/dark button would change nothing. Nature has both (16 Nov). */
  const fixedMode = shownLook === 'black' || shownLook === 'techno';
  const update = useUpdate();
  const toast = useToast();
  /* The owner's order (11 November): Dashboard, Customers, Counter, Activity, Flags; Settings for a Senior Manager.
     Counter named Quick Refill, straight under Customers, with a bottle; Credit next; Flags inside Activity
     (12 November). The route stays #/counter. */
  const items: { id: Route; label: string; icon: typeof Users; show: boolean }[] = [
    { id: 'dashboard', label: 'Dashboard', icon: LayoutDashboard, show: true },
    { id: 'customers', label: 'Customers', icon: Users, show: true },
    { id: 'counter', label: 'Quick Refill', icon: BottleIcon as unknown as typeof Users, show: true },
    { id: 'credit', label: 'Credit', icon: Wallet, show: true },
    { id: 'activity', label: 'Activity', icon: History, show: me.can.correct },
    { id: 'settings', label: 'Settings', icon: Settings, show: me.can.admin }
  ];
  const active = route === 'customer' ? 'customers' : route === 'flags' ? 'activity' : route;
  /* A phone's bottom bar holds five at most: past that, the first four and More (Activity, Flags, Settings). */
  const shown = items.filter((i) => i.show);
  const extra = shown.length > 5 ? shown.slice(4) : [];
  const [moreOpen, setMoreOpen] = useState(false);
  useEffect(() => { setMoreOpen(false); }, [route]);
  useEffect(() => {
    if (!moreOpen) return;
    const esc = (e: KeyboardEvent) => { if (e.key === 'Escape') setMoreOpen(false); };
    window.addEventListener('keydown', esc);
    return () => window.removeEventListener('keydown', esc);
  }, [moreOpen]);
  const ThemeIcon = theme.choice === 'auto' ? Monitor : theme.dark ? Moon : Sun;
  return (
    <div className={`app${xmasLook ? ' is-xmas' : ''}`}>
      <aside className="side">
        <div className="side__stars" aria-hidden="true" />
        <a className="brand" href="#/dashboard" aria-label="Puriflow Rewards, dashboard">
          <span className="brand__mark">
            <img src="/brand/logo-112.webp" width="56" height="56" alt="" />
          </span>
          <span className="brand__text"><span>Puriflow<sup>®</sup></span><strong>Rewards</strong></span>
        </a>
        <nav className="nav" aria-label="Main">
          {shown.map((i) => (
            <a key={i.id} href={`#/${i.id}`} className={`nav__item${extra.includes(i) ? ' nav__item--extra' : ''}`} aria-current={active === i.id ? 'page' : undefined}>
              <i.icon size={21} aria-hidden="true" /><span className="nav__label">{i.label}</span>
            </a>
          ))}
          {extra.length > 0 && (
            <button className={`nav__more${extra.some((i) => i.id === active) ? ' is-on' : ''}`} aria-expanded={moreOpen} aria-haspopup="true" onClick={() => setMoreOpen((o) => !o)}>
              <Ellipsis size={21} aria-hidden="true" /><span className="nav__label">More</span>
            </button>
          )}
        </nav>
        {moreOpen && extra.length > 0 && <>
          <div className="more__backdrop" onClick={() => setMoreOpen(false)} aria-hidden="true" />
          <div className="more" role="menu" aria-label="More">
            {extra.map((i) => (
              <a key={i.id} role="menuitem" href={`#/${i.id}`} aria-current={active === i.id ? 'page' : undefined} onClick={() => setMoreOpen(false)}>
                <i.icon size={20} aria-hidden="true" />{i.label}
              </a>
            ))}
          </div>
        </>}
        <div className="side__foot">
          {!install.installed && (
            <button className="side__btn" onClick={() => (install.canPrompt ? void install.install() : onInstallHelp())}>
              <Download size={18} aria-hidden="true" /><span className="nav__label">Install app</span>
            </button>
          )}
          <button className="side__btn" onClick={onSignOut}><LogOut size={18} aria-hidden="true" /><span className="nav__label">Sign out</span></button>
        </div>
        {/* The owner's tree, bottles and gifts (no waves), anchored to the bottom, with the Christmas theme; each other
            theme shows its own, with no bottle (the owner, 15 November 2026). It gives way to the menu on a short screen. */}
        <div className={`side__scene${xmasLook ? ' side__scene--xmas' : ''}`} aria-hidden="true" />
      </aside>
      <div className="main">
        <header className="top">
          {me.user.allBranches && branches.length > 1
            ? <BranchMenu me={me} branches={branches} onBranch={onBranch} />
            : <span className="top__branch"><MapPin size={18} aria-hidden="true" /><span><span className="top__brandword">Puriflow </span>{me.branch}</span></span>}
          {/* No open/closed badge in the header (the owner, 16 Nov: "Keep the header clean"); the dashboard's Operating Hours
              panel keeps it. Only the last quarter hour's warning stays, so a refill is not lost to the lock. */}
          <ClosingSoon me={me} />
          <span className="top__hours"><Clock size={17} aria-hidden="true" /> {clock12(me.hours.openAt)} – {clock12(me.hours.lockAt)}</span>
          <span className="top__spacer" />
          {/* A new version: the button says so in words (the owner, 23 Nov: "prominent"); never over an unsaved refill. */}
          <button className={`icon-btn top__reload${update.ready ? ' has-update' : ''}`} onClick={() => { const held = safeReload(); if (held) toast(held, 'bad'); }} aria-label={update.ready ? 'Update: a new version is ready' : 'Reload'} title={update.ready ? 'A new version is ready' : 'Reload'}>
            <RefreshCw size={19} />{update.ready && <span className="top__reload-word">Update</span>}
          </button>
          <LookMenu />
          {!fixedMode && <button className="icon-btn top__theme" onClick={theme.next} aria-label={`Appearance: ${theme.choice === 'auto' ? 'follows this device' : theme.choice}. Change`} title={theme.choice === 'auto' ? 'Follows this device' : theme.dark ? 'Dark' : 'Light'}>
            <ThemeIcon size={19} />
          </button>}
          {!install.installed && (
            <button className="icon-btn top__phone-only" onClick={() => (install.canPrompt ? void install.install() : onInstallHelp())} aria-label="Install app" title="Install app"><Download size={19} /></button>
          )}
          <button className="icon-btn top__phone-only" onClick={onSignOut} aria-label="Sign out" title="Sign out"><LogOut size={19} /></button>
          <span className="top__user">
            <span className="avatar" aria-hidden="true">{initials(me.user.name)}</span>
            <span className="top__who"><strong>{me.user.name}</strong><em>{roleName(me.user.role)}</em></span>
          </span>
        </header>
        <main className="content" id="content">{children}</main>
      </div>
    </div>
  );
}

const initials = (name: string) => name.split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0]!.toUpperCase()).join('') || '?';

/* The header's one hours line: "Closes in N min" in the last quarter hour before the lock, for those it locks out. */
function ClosingSoon({ me }: { me: Me }) {
  const [now, setNow] = useState(Date.now());
  useEffect(() => { const t = setInterval(() => setNow(Date.now()), 20_000); return () => clearInterval(t); }, []);
  if (me.hours.lock === false || me.user.role === 'Management') return null;
  const mins = Math.ceil((Date.parse(me.passUntil ?? me.lockAt) - now) / 60_000);
  /* On a phone only the minutes show (21 Nov: the full words pushed the top bar 30 px past a 390 px screen). */
  return mins <= 15 && mins > 0 ? <span className="pill pill--warn pill--closing" role="status" aria-label={`Closes in ${mins} min`}><Clock size={13} aria-hidden="true" /><span className="pill__long">Closes in </span>{mins} min</span> : null;
}

/* Open, until the lock; a gentle warning in the last quarter of an hour. */
export function OpenPill({ me }: { me: Me }) {
  const [now, setNow] = useState(Date.now());
  useEffect(() => { const t = setInterval(() => setNow(Date.now()), 20_000); return () => clearInterval(t); }, []);
  const lock = Date.parse(me.passUntil ?? me.lockAt);
  const mins = Math.ceil((lock - now) / 60_000);
  const senior = me.user.role === 'Management';
  /* The lock switched off by a Senior Manager (Settings): open at any hour, and said so. */
  if (me.hours.lock === false) return <span className="pill pill--open"><span className="dot" aria-hidden="true" />Open – lock off</span>;
  if (!senior && mins <= 15 && mins > 0) return <span className="pill pill--warn pill--closing" role="status" aria-label={`Closes in ${mins} min`}><Clock size={13} aria-hidden="true" /><span className="pill__long">Closes in </span>{mins} min</span>;
  if (me.passUntil) return <span className="pill pill--info">After-hours pass</span>;
  if (mins <= 0) return <span className="pill pill--muted">After hours</span>;
  /* before the day's opening (only a Senior Manager is signed in then) */
  const [oh, om] = me.hours.openAt.split(':').map(Number) as [number, number];
  const [lh, lm] = me.hours.lockAt.split(':').map(Number) as [number, number];
  if (now < lock - ((lh * 60 + lm) - (oh * 60 + om)) * 60_000) return <span className="pill pill--muted">Before hours</span>;
  return <span className="pill pill--open"><span className="dot" aria-hidden="true" />Open – Operating Hours</span>;
}

/* The branch in the top bar, for a login of every branch (a Senior Manager): tap it, choose the other branch; no new
   sign-in (the owner, 16 Nov: switching branches was slow). Its chevron was there before and did nothing. */
function BranchMenu({ me, branches, onBranch }: { me: Me; branches: string[]; onBranch: (branch: string) => Promise<void> }) {
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const box = useRef<HTMLDivElement>(null);
  const toast = useToast();
  useEffect(() => {
    if (!open) return;
    const esc = (e: KeyboardEvent) => { if (e.key === 'Escape') setOpen(false); };
    const out = (e: PointerEvent) => { if (box.current && !box.current.contains(e.target as Node)) setOpen(false); };
    window.addEventListener('keydown', esc);
    window.addEventListener('pointerdown', out);
    return () => { window.removeEventListener('keydown', esc); window.removeEventListener('pointerdown', out); };
  }, [open]);
  const choose = async (b: string) => {
    if (b === me.branch) { setOpen(false); return; }
    setBusy(b);
    try { await onBranch(b); setOpen(false); }
    catch (e) { toast(e instanceof Error ? e.message : 'Something went wrong. Try again.', 'bad'); }
    finally { setBusy(null); }
  };
  return (
    <div className="look top__branchwrap" ref={box}>
      <button type="button" className="top__branch top__branch--btn" aria-haspopup="true" aria-expanded={open} aria-label={`Branch: ${me.branch}. Change branch`} onClick={() => setOpen((o) => !o)}>
        <MapPin size={18} aria-hidden="true" /><span><span className="top__brandword">Puriflow </span>{me.branch}</span><ChevronDown className="top__chev" size={16} aria-hidden="true" />
      </button>
      {open && (
        <div className="look__pop top__branchpop" role="dialog" aria-label="Branch">
          <div className="chips" role="radiogroup" aria-label="Branch">
            {branches.map((b) => <button key={b} type="button" role="radio" aria-checked={b === me.branch} className="chip" disabled={!!busy} onClick={() => void choose(b)}>{busy === b ? '…' : b}</button>)}
          </div>
        </div>
      )}
    </div>
  );
}
