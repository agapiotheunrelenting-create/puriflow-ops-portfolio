import { useLoginLook } from '../components/LoginFx';
import { useEffect, useRef, useState } from 'react';
import { Download, Fingerprint, Lock } from 'lucide-react';
import { ApiError, api, messageOf, setSession } from '../lib/api';
import type { Me } from '../lib/types';
import { useInstall } from '../lib/device';
import { Busy, Field } from '../components/ui';
import { askPasskey, canUsePasskey } from '../lib/webauthn';

/* The browser keeps the login (the owner, 16 November 2026: "it needs to remember passwords"). Chrome, Edge and Samsung
   Internet, installed or not, are handed it once the server has accepted it and ask "Save password?"; Safari and
   Firefox offer it from the form itself (its names and autocomplete). Never after a refused sign-in. Rewards itself
   keeps no password anywhere. */
function offerToSave(id: string, password: string, name: string) {
  try {
    const PasswordLogin = (window as unknown as { PasswordCredential?: new (d: { id: string; password: string; name: string }) => Credential }).PasswordCredential;
    if (!PasswordLogin || !navigator.credentials?.store) return;
    void navigator.credentials.store(new PasswordLogin({ id, password, name })).catch(() => undefined);
  } catch { /* the browser does not keep passwords this way */ }
}

/* Signing in: the branch first, then the person's own Puriflow Ops username and password (the owner, 16 November 2026:
   "they must select the branch, put the username, password, log in"). A login that belongs to a branch must choose its
   own; a Senior Manager (all branches) chooses where they are working. Once a day: the sign-in lasts until Rewards locks at 18:30. A login still on the
   password it was issued chooses its own here, then carries on (the owner, 12 November). */
export function Login({ onSignedIn, note, christmas, onInstallHelp }: { onSignedIn: (me: Me) => void; note: string | null; christmas: boolean; onInstallHelp: () => void }) {
  const look = useLoginLook(christmas);
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [branches, setBranches] = useState<string[] | null>(null);
  const [branch, setBranch] = useState<string | null>(null);
  /* The branches, read before anyone signs in (names only). One branch: chosen already. */
  useEffect(() => {
    let live = true;
    api<{ branches: string[] }>('GET', '/branches', undefined, { auth: false })
      .then((r) => { if (!live) return; setBranches(r.branches); if (r.branches.length === 1) setBranch(r.branches[0]!); })
      .catch(() => undefined); /* not read: the server asks for the branch after the password, as before */
    return () => { live = false; };
  }, []);
  const [choose, setChoose] = useState(false);
  const [next, setNext] = useState('');
  const nextBox = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const pwd = useRef<HTMLInputElement>(null);
  const install = useInstall();
  /* A Senior Manager's passkey after the password (the owner, 16 Nov): the step the server opened. */
  const [step, setStep] = useState<{ ticket: string; name: string } | null>(null);
  const finish = (r: Me & { token: string }) => {
    setSession({ token: r.token, expiresAt: r.expiresAt });
    const { token: _t, ...me } = r;
    void _t;
    /* The password they will use from now on: their own new one when they have just chosen it. */
    offerToSave(username.trim(), choose ? next : password, me.user.name);
    onSignedIn(me);
  };

  const submit = async (chosen = branch) => {
    setError(null);
    if (branches && branches.length > 0 && !chosen) { setError('Choose your branch.'); return; }
    if (!username.trim() || !password) { setError('Enter your username and password.'); return; }
    if (choose && !next) { setError('Choose your own password.'); nextBox.current?.focus(); return; }
    setBusy(true);
    try {
      const r = await api<(Me & { token: string }) | { step: 'passkey'; ticket: string; name: string }>('POST', '/auth/login', { username: username.trim(), password, branch: chosen, ...(choose ? { newPassword: next } : {}) }, { auth: false });
      if ('step' in r) { setStep({ ticket: r.ticket, name: r.name }); return; }
      finish(r);
    } catch (e) {
      if (e instanceof ApiError && e.code === 'branch_needed') { setBranches(e.detail?.branches ?? []); setError('Choose your branch.'); }
      else if (e instanceof ApiError && e.code === 'password_change') {
        setChoose(true);
        requestAnimationFrame(() => nextBox.current?.focus());
      } else { setError(messageOf(e)); if (e instanceof ApiError && e.status === 401) { setPassword(''); pwd.current?.focus(); } }
    } finally {
      setBusy(false);
    }
  };

  if (step) {
    return (
      <div className={`login${look.cls}`}>
        {look.fx}
        <div className="login__card">
          <span className="login__logo-wrap"><img className="login__logo" src="/brand/logo-240.webp" width="92" height="92" alt="" /></span>
          <h1 className="login__title">Puriflow <span>Rewards</span></h1>
          <PasskeyStep<Me & { token: string }> ticket={step.ticket} name={step.name} onDone={finish}
            onRestart={(why) => { setStep(null); setPassword(''); setError(why); requestAnimationFrame(() => pwd.current?.focus()); }} />
        </div>
      </div>
    );
  }

  return (
    <div className={`login${look.cls}`}>
      {look.fx}
      <form className="login__card" method="post" name="signin" onSubmit={(e) => { e.preventDefault(); void submit(); }}>
        <span className="login__logo-wrap"><img className="login__logo" src="/brand/logo-240.webp" width="92" height="92" alt="" /></span>
        <h1 className="login__title">Puriflow <span>Rewards</span></h1>
        {note && <p className="login__note" role="status">{note}</p>}
        {branches && branches.length > 0 && (
          <div className="field">
            <span className="field__label">Branch</span>
            <div className="chips login__branches" role="radiogroup" aria-label="Branch">
              {branches.map((b) => (
                <button type="button" key={b} role="radio" aria-checked={branch === b} className="chip" onClick={() => { setBranch(b); setError(null); }}>{b}</button>
              ))}
            </div>
          </div>
        )}
        <label className="field">
          <span className="field__label">Username</span>
          <input className="input" id="username" name="username" type="text" value={username} onChange={(e) => setUsername(e.target.value)} autoComplete="username" autoCapitalize="off" spellCheck={false} />
        </label>
        <label className="field">
          <span className="field__label">Password</span>
          <input ref={pwd} className="input" id="password" name="password" type="password" value={password} onChange={(e) => setPassword(e.target.value)} autoComplete="current-password" />
        </label>
        {choose && (
          <label className="field">
            <span className="field__label">Choose your own password</span>
            <input ref={nextBox} className="input" id="new-password" name="new-password" type="password" value={next} onChange={(e) => setNext(e.target.value)} autoComplete="new-password" />
            <span className="field__hint">At least 8 characters, not your username.</span>
          </label>
        )}
        {error && <p className="form-error" role="alert">{error}</p>}
        <Busy busy={busy} type="submit" className="btn btn--primary btn--big btn--block"><Lock size={18} aria-hidden="true" /> Sign in</Busy>
        <p className="login__foot">Your Puriflow Ops login.</p>
        {!install.installed && (install.canPrompt || install.ios) && (
          <button type="button" className="btn btn--ghost btn--block" onClick={() => (install.canPrompt ? void install.install() : onInstallHelp())}>
            <Download size={18} aria-hidden="true" /> Install the app
          </button>
        )}
      </form>
    </div>
  );
}

/* The passkey step: their Ops passkey (on a till the browser offers "use a phone": the phone scans the QR code), or the
   owner's authorisation code where the browser cannot use it here or the login has no passkey yet. */
export function PasskeyStep<T>({ ticket, name, onDone, onRestart, base = '/auth' }: { ticket: string; name: string; onDone: (r: T) => void; onRestart: (why: string | null) => void; base?: '/auth' | '/device/owner' }) {
  const [mode, setMode] = useState<'passkey' | 'code'>(canUsePasskey() ? 'passkey' : 'code');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [code, setCode] = useState('');
  const over = (e: unknown) => e instanceof ApiError && e.code === 'step_expired';
  const usePasskey = async () => {
    setError(null);
    setBusy(true);
    try {
      const { options } = await api<{ options: Parameters<typeof askPasskey>[0] }>('POST', `${base}/passkey/options`, { ticket }, { auth: false });
      const response = await askPasskey(options);
      onDone(await api<T>('POST', `${base}/passkey`, { ticket, response }, { auth: false }));
    } catch (e) {
      if (over(e)) return onRestart('Sign in again.');
      if (e instanceof ApiError && e.code === 'no_passkey') { setMode('code'); setError(e.message); }
      else if (e instanceof DOMException && e.name === 'NotAllowedError') setError('Not confirmed. Try again, or use the authorisation code.');
      else if (e instanceof DOMException) { setMode('code'); setError('This browser cannot use your Ops passkey here. Use the authorisation code.'); }
      else setError(messageOf(e));
    } finally { setBusy(false); }
  };
  const useCode = async () => {
    setError(null);
    if (!code.trim()) return setError('Enter the authorisation code.');
    setBusy(true);
    try { onDone(await api<T>('POST', `${base}/passkey/code`, { ticket, code: code.trim() }, { auth: false })); }
    catch (e) { if (over(e)) return onRestart('Sign in again.'); setError(messageOf(e)); setCode(''); }
    finally { setBusy(false); }
  };
  return (
    <div className="stack passkey-step">
      <p className="passkey-step__who">{name}</p>
      {mode === 'passkey' ? (
        <>
          <Busy busy={busy} className="btn btn--primary btn--big btn--block" onClick={() => void usePasskey()} autoFocus><Fingerprint size={18} aria-hidden="true" /> Use my passkey</Busy>
          <button type="button" className="btn btn--link btn--small" onClick={() => { setMode('code'); setError(null); }}>Use the authorisation code</button>
        </>
      ) : (
        <form className="stack" onSubmit={(e) => { e.preventDefault(); void useCode(); }}>
          <Field label="Authorisation code"><input className="input" id="auth-code" value={code} onChange={(e) => setCode(e.target.value)} autoComplete="one-time-code" autoCapitalize="characters" spellCheck={false} autoFocus /></Field>
          <Busy busy={busy} type="submit" className="btn btn--primary btn--big btn--block">Confirm</Busy>
          {canUsePasskey() && <button type="button" className="btn btn--link btn--small" onClick={() => { setMode('passkey'); setError(null); }}>Use my passkey</button>}
        </form>
      )}
      {error && <p className="form-error" role="alert">{error}</p>}
      <button type="button" className="btn btn--ghost btn--block" onClick={() => onRestart(null)}>Back</button>
    </div>
  );
}
