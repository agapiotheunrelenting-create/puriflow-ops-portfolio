import { useLoginLook } from './components/LoginFx';
import { Fragment, useCallback, useEffect, useRef, useState } from 'react';
import { Moon } from 'lucide-react';
import { ApiError, api, getSession, messageOf, onDeviceBlocked, onSessionEnd, setDeviceKey, setSession } from './lib/api';
import { christmasOn, installKind, useUpdate } from './lib/device';
import { UpdateBar } from './components/UpdateBar';
import { setBlackAllowed, setChristmasSeason, setTechnoAllowed } from './lib/appearance';
import { unsaved, setUnsaved } from './lib/draft';
import type { Config, Me } from './lib/types';
import { Shell, clock12, type Route } from './components/Shell';
import { Busy, Modal, Spinner, ToastProvider } from './components/ui';
import { Login, PasskeyStep } from './screens/Login';
import { Counter } from './screens/Counter';
import { Customers } from './screens/Customers';
import { Credit } from './screens/Credit';
import { Customer } from './screens/Customer';
import { Settings } from './screens/Manage';
import { Activity } from './screens/Activity';
import { Home } from './screens/Home';

function useHash() {
  const [hash, setHash] = useState(location.hash);
  useEffect(() => {
    const f = () => setHash(location.hash);
    window.addEventListener('hashchange', f);
    return () => window.removeEventListener('hashchange', f);
  }, []);
  return hash;
}

export function App() {
  return <ToastProvider><Root /></ToastProvider>;
}

function Root() {
  const [me, setMe] = useState<Me | null>(null);
  const [config, setConfig] = useState<Config | null>(null);
  const [booting, setBooting] = useState(!!getSession());
  const [note, setNote] = useState<string | null>(null);
  const [closed, setClosed] = useState<{ reason: string; lost: string | null } | null>(null);
  const [openId, setOpenId] = useState<string | null>(null);
  /* The shop's Christmas setting as last read on this device, so the sign-in screen follows it too (15 November 2026). */
  const [season, setSeasonState] = useState<'auto' | 'on' | 'off'>(() => { try { const v = localStorage.getItem('pr.season'); return v === 'on' || v === 'off' ? v : 'auto'; } catch { return 'auto'; } });
  const setSeason = useCallback((v: 'auto' | 'on' | 'off') => { setSeasonState(v); try { if (v === 'auto') localStorage.removeItem('pr.season'); else localStorage.setItem('pr.season', v); } catch { /* private window */ } }, []);
  const [installHelp, setInstallHelp] = useState(false);
  /* Rewards' own device lock (the owner, 15 November 2026): this device is not on the list. */
  const [blocked, setBlocked] = useState(false);
  /* A link a Senior Manager sent (…/?device=ABCD-EFGH) lets this device in at once. */
  const [linkCode, setLinkCode] = useState<string | null>(() => { try { return new URLSearchParams(location.search).get('device'); } catch { return null; } });
  const hash = useHash();
  const update = useUpdate();

  const applyConfig = useCallback((c: Config) => {
    setConfig(c);
    setSeason(c.theme.season);
    setTechnoAllowed(c.theme.techno === true); setBlackAllowed(c.theme.black === true);
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  /* The settings come with the sign-in and with "who am I" (the owner, 16 Nov: "things need to load quickly"): the first
     screen starts loading at once instead of after a second trip. An older server without them: read them as before. */
  const signedIn = useCallback(async (m: Me & { config?: Config }) => {
    const { config: sent, ...who } = m;
    setMe(who);
    setNote(null);
    setClosed(null);
    if (sent) { applyConfig(sent); return; }
    try { applyConfig(await api<Config>('GET', '/config')); } catch (e) { setNote(messageOf(e)); }
  }, [applyConfig]);
  /* A Senior Manager's other branch, from the top bar: no new sign-in; every screen loads again for that branch. Not in
     the middle of a refill (it would be lost). */
  const switchBranch = useCallback(async (branch: string) => {
    const lost = unsaved();
    if (lost) throw new Error(`Record or clear the refill first (${lost}).`);
    await signedIn(await api<Me & { config: Config }>('PUT', '/auth/branch', { branch }));
  }, [signedIn]);

  /* The shop's settings read again every 15 minutes and on coming back to the app (the seventh review, F11): a change
     to the Christmas or Techno look reaches every signed-in device without a new sign-in. Quiet: a failed read changes
     nothing. */
  useEffect(() => {
    if (!me) return;
    let last = Date.now();
    const refresh = () => {
      last = Date.now();
      api<Config>('GET', '/config').then((c) => { setConfig(c); setSeason(c.theme.season); setTechnoAllowed(c.theme.techno === true); setBlackAllowed(c.theme.black === true); }).catch(() => undefined);
    };
    const t = setInterval(refresh, 15 * 60_000);
    const back = () => { if (document.visibilityState === 'visible' && Date.now() - last > 15 * 60_000) refresh(); };
    document.addEventListener('visibilitychange', back);
    return () => { clearInterval(t); document.removeEventListener('visibilitychange', back); };
  }, [me?.user.id]); // eslint-disable-line react-hooks/exhaustive-deps

  /* Coming back to an open app the same day: the token is still good until the lock. */
  useEffect(() => {
    if (!getSession()) return;
    api<Me & { config?: Config }>('GET', '/auth/me').then((m) => signedIn(m)).catch((e) => {
      if (e instanceof ApiError && e.code === 'outside_hours') setClosed({ reason: e.message, lost: null });
      else if (e instanceof ApiError && e.code === 'network') setNote(e.message);
    }).finally(() => setBooting(false));
  }, [signedIn]);

  useEffect(() => onDeviceBlocked(() => { setBlocked(true); setMe(null); setBooting(false); }), []);

  /* The server ended the session (another device signed it out, a password change), or Rewards locked. */
  useEffect(() => onSessionEnd((why, message) => {
    const lost = unsaved();
    const lapsed = meRef.current && Date.now() >= Date.parse(meRef.current.expiresAt) - 60_000;
    if (why === 'closed' || lapsed) {
      setSession(null);
      setClosed({ reason: message ?? (meRef.current ? `Rewards closed at ${clock12(meRef.current.hours.lockAt)}. It opens again at ${clock12(meRef.current.hours.openAt)}.` : 'Rewards is closed now.'), lost });
      setMe(null);
    } else { setMe(null); setNote(lost ? `Signed out. Not saved: ${lost}.` : 'Signed out. Sign in again.'); }
  }), []);
  const meRef = useRef<Me | null>(null);
  useEffect(() => { meRef.current = me; }, [me]);

  /* At the lock (or a pass's end) the screen closes by itself: no customer details stay up after hours. */
  useEffect(() => {
    if (!me) return;
    const ms = Date.parse(me.expiresAt) - Date.now();
    const t = setTimeout(() => {
      setSession(null);
      setMe(null);
      setClosed({ reason: me.user.role === 'Management' || me.hours.lock === false ? 'Your sign-in for today has ended.' : `Rewards closed at ${clock12(me.hours.lockAt)}. It opens again at ${clock12(me.hours.openAt)}.`, lost: unsaved() });
    }, Math.max(0, Math.min(ms, 2_147_000_000)));
    return () => clearTimeout(t);
  }, [me]);

  const signOut = async () => {
    try { await api('POST', '/auth/logout', {}); } catch { /* signing out works offline too */ }
    setSession(null);
    setUnsaved(null);
    setMe(null);
    setConfig(null);
  };

  const christmas = christmasOn(season);
  /* The Christmas theme is offered while the season is on (src/lib/appearance.ts). */
  useEffect(() => { setChristmasSeason(christmas); }, [christmas]);

  if (linkCode) return <LetIn code={linkCode} christmas={christmas} onDone={() => { setLinkCode(null); setBlocked(false); history.replaceState(null, '', location.pathname + location.hash); }} />;
  if (blocked) return <LetIn code={null} christmas={christmas} onDone={() => setBlocked(false)} />;
  if (booting) return <div className="boot"><Spinner /></div>;
  if (closed) return <Closed reason={closed.reason} lost={closed.lost} onSignIn={() => { setClosed(null); setUnsaved(null); }} christmas={christmas} />;
  if (!me) return <><Login onSignedIn={(m) => void signedIn(m)} note={note} christmas={christmas} onInstallHelp={() => setInstallHelp(true)} />{installHelp && <InstallHelp onClose={() => setInstallHelp(false)} />}</>;
  if (!config) return <div className="boot"><Spinner />{note && <p className="form-error">{note}</p>}</div>;

  const [, r, arg] = hash.replace(/^#/, '').split('/');
  /* The Credit and Owes lists moved from Customers to Credit (12 November): an old link still lands on them. */
  const moved = r === 'customers' && (arg === 'credit' || arg === 'owed');
  const route = (moved ? 'credit' : ['counter', 'customers', 'customer', 'credit', 'flags', 'activity', 'dashboard', 'settings'].includes(r ?? '') ? r : 'dashboard') as Route;
  const allowed = route === 'flags' || route === 'activity' ? me.can.correct : route === 'settings' ? me.can.admin : true;

  return (
    <Shell me={me} route={route} christmas={christmas} branches={config.branches} onBranch={switchBranch} onSignOut={() => void signOut()} onInstallHelp={() => setInstallHelp(true)}>
      {update.ready && <UpdateBar />}
      <Fragment key={me.branch}>
      {!allowed ? <div className="page"><p className="empty__title">Your access does not cover this.</p></div>
        : route === 'counter' ? (
          <>
            {christmas && <Banner name={me.user.name} />}
            <Counter me={me} config={config} openId={openId} onOpened={() => setOpenId(null)} closed={null}
              startNew={arg === 'new'} onStartedNew={() => history.replaceState(null, '', '#/counter')} />
          </>
        )
          : route === 'dashboard' ? <Home me={me} config={config} christmas={christmas} openId={openId} onOpened={() => setOpenId(null)} />
          : route === 'customers' ? <Customers me={me} list={(['recent', 'rewards', 'winback', 'duplicates'].includes(arg ?? '') ? arg : 'recent') as never} />
          : route === 'credit' ? <Credit list={arg === 'owed' ? 'owed' : arg === 'refund' ? 'refund' : 'credit'} />
            : route === 'customer' && arg ? <Customer id={arg} me={me} config={config} onRefill={(id) => { setOpenId(id); location.hash = '#/counter'; }} />
                : route === 'flags' ? <Activity me={me} config={config} tab="flags" />
                  : route === 'activity' ? <Activity me={me} config={config} tab={arg === 'log' || arg === 'flags' ? arg : 'overview'} />
                    : route === 'settings' ? <Settings me={me} config={config} onTheme={setSeason} onInstallHelp={() => setInstallHelp(true)} onHours={() => { void api<Me & { config?: Config }>('GET', '/auth/me').then((m) => signedIn(m)).catch(() => undefined); }} />
                      : null}
      </Fragment>
      {installHelp && <InstallHelp onClose={() => setInstallHelp(false)} />}
    </Shell>
  );
}

/* A slim, quiet seasonal greeting above the counter (live text; the artwork is decoration only). */
function Banner({ name }: { name: string }) {
  return (
    <div className="xmas-banner" aria-label="Season's greetings">
      <img className="xmas-banner__flake" src="/season/snowflake.webp" alt="" aria-hidden="true" />
      <p><strong>Merry Christmas</strong> <span>from Puriflow, {name.split(' ')[0]}</span></p>
      <img className="xmas-banner__pine" src="/season/pine.webp" alt="" aria-hidden="true" />
    </div>
  );
}

function Closed({ reason, lost, onSignIn, christmas }: { reason: string; lost: string | null; onSignIn: () => void; christmas: boolean }) {
  const look = useLoginLook(christmas);
  return (
    <div className={`login${look.cls}`}>
      {look.fx}
      <div className="login__card login__card--closed" role="status">
        <span className="login__logo-wrap"><img className="login__logo" src="/brand/logo-240.webp" width="92" height="92" alt="" /></span>
        <h1 className="login__title"><Moon size={22} aria-hidden="true" /> Closed</h1>
        <p className="login__note">{reason}</p>
        {lost && <p className="form-error">Not saved: {lost}.</p>}
        <button className="btn btn--primary btn--block" onClick={onSignIn}>Sign in</button>
      </div>
    </div>
  );
}

/* A device not on Rewards' list: "Sorry, you don't have access." and a box for a Senior Manager's one-time code. From
   a link (…/?device=CODE) the code is used at once. */
function LetIn({ code, christmas, onDone }: { code: string | null; christmas: boolean; onDone: () => void }) {
  const look = useLoginLook(christmas);
  const [typed, setTyped] = useState(code ?? '');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<string | null>(null);
  const [owner, setOwner] = useState(false);
  const tried = useRef(false);
  const submit = useCallback(async (value: string) => {
    if (!value.trim()) { setError('Enter the code.'); return; }
    setBusy(true);
    setError(null);
    try {
      const r = await api<{ ok: boolean; key?: string; name?: string; already?: boolean }>('POST', '/device/register', { code: value.trim() }, { auth: false });
      if (r.key) setDeviceKey(r.key);
      setDone(r.name ?? 'This device');
    } catch (e) { setError(messageOf(e)); }
    finally { setBusy(false); }
  }, []);
  useEffect(() => { if (code && !tried.current) { tried.current = true; void submit(code); } }, [code, submit]);
  return (
    <div className={`login${look.cls}`}>
      {look.fx}
      <div className="login__card">
        <span className="login__logo-wrap"><img className="login__logo" src="/brand/logo-240.webp" width="92" height="92" alt="" /></span>
        {done ? (
          <>
            <h1 className="login__title">Device added</h1>
            <p className="login__note" role="status">{done} can use Puriflow Rewards now.</p>
            <button type="button" className="btn btn--primary btn--big btn--block" onClick={onDone}>Sign in</button>
          </>
        ) : (
          <>
            <h1 className="login__title">Sorry, you don't have access.</h1>
            {owner ? <OwnerAdds onAdded={(r) => { setDeviceKey(r.key); setDone(r.name); }} onCancel={() => setOwner(false)} /> : (
              <form className="stack" onSubmit={(e) => { e.preventDefault(); void submit(typed); }}>
                <label className="field">
                  <span className="field__label">Code</span>
                  <input className="input" value={typed} onChange={(e) => setTyped(e.target.value)} autoComplete="one-time-code" autoCapitalize="characters" spellCheck={false} autoFocus placeholder="ABCD-EFGH" />
                </label>
                {error && <p className="form-error" role="alert">{error}</p>}
                <button type="submit" className="btn btn--primary btn--big btn--block" disabled={busy}>{busy ? 'Checking…' : 'Add this device'}</button>
                <button type="button" className="btn btn--link btn--small letin__owner" onClick={() => setOwner(true)}>Senior Manager? Use your login</button>
              </form>
            )}
          </>
        )}
      </div>
    </div>
  );
}

/* When the browser does not offer the install itself: its own steps, for this kind of device (the owner, 15 November 2026:
   the install on a desktop too). */
function InstallHelp({ onClose }: { onClose: () => void }) {
  const kind = installKind();
  return (
    <Modal title="Install Puriflow Rewards" onClose={onClose}>
      {kind === 'ios' ? (
        <ol className="steps">
          <li>Tap <strong>Share</strong> at the bottom of Safari.</li>
          <li>Tap <strong>Add to Home Screen</strong>, then <strong>Add</strong>.</li>
        </ol>
      ) : kind === 'android' ? (
        <ol className="steps">
          <li>In Chrome, tap the <strong>⋮</strong> menu at the top right.</li>
          <li>Tap <strong>Install app</strong> (or <strong>Add to Home screen</strong>), then <strong>Install</strong>.</li>
        </ol>
      ) : (
        <ol className="steps">
          <li>In Chrome or Edge, click the <strong>install icon</strong> at the right of the address bar.</li>
          <li>Or open the <strong>⋮</strong> menu → <strong>Cast, save and share</strong> → <strong>Install page as app</strong> (Edge: <strong>Apps</strong> → <strong>Install this site as an app</strong>).</li>
        </ol>
      )}
    </Modal>
  );
}

/* The owner's way in for the device in hand (the owner, 17 Nov: "Since I am the owner, I need to add … the device I'm
   using now", not through Render): a Senior Manager's own username and password, then their passkey or the
   authorisation code. A group of fields with its own buttons; Enter adds. */
function OwnerAdds({ onAdded, onCancel }: { onAdded: (r: { key: string; name: string }) => void; onCancel: () => void }) {
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [step, setStep] = useState<{ ticket: string; name: string } | null>(null);
  const go = async () => {
    setError(null);
    if (!username.trim() || !password) return setError('Enter your username and password.');
    setBusy(true);
    try {
      const r = await api<{ key: string; name: string } | { step: 'passkey'; ticket: string; name: string }>('POST', '/device/owner', { username: username.trim(), password }, { auth: false });
      if ('step' in r) setStep({ ticket: r.ticket, name: r.name }); else onAdded(r);
    } catch (e) { setError(messageOf(e)); setPassword(''); }
    finally { setBusy(false); }
  };
  if (step) return <PasskeyStep<{ key: string; name: string }> base="/device/owner" ticket={step.ticket} name={step.name} onDone={onAdded} onRestart={(why) => { setStep(null); setPassword(''); setError(why); }} />;
  return (
    <div className="stack" role="group" aria-label="Add this device with your login">
      <label className="field"><span className="field__label">Username</span>
        <input className="input" id="owner-username" value={username} onChange={(e) => setUsername(e.target.value)} autoComplete="username" autoCapitalize="off" spellCheck={false} autoFocus
          onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); void go(); } }} /></label>
      <label className="field"><span className="field__label">Password</span>
        <input className="input" id="owner-password" type="password" value={password} onChange={(e) => setPassword(e.target.value)} autoComplete="current-password"
          onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); void go(); } }} /></label>
      {error && <p className="form-error" role="alert">{error}</p>}
      <Busy busy={busy} type="button" className="btn btn--primary btn--big btn--block" onClick={() => void go()}>Add this device</Busy>
      <button type="button" className="btn btn--ghost btn--block" onClick={onCancel}>Use a code</button>
    </div>
  );
}
