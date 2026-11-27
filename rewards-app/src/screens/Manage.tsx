import { useCallback, useEffect, useRef, useState } from 'react';
import { Check, Download, RotateCcw, Upload } from 'lucide-react';
import { api, messageOf, newKey, setDeviceKey } from '../lib/api';
import { setBlackAllowed, setTechnoAllowed } from '../lib/appearance';
import { reloadApp, useInstall } from '../lib/device';
import { when } from '../lib/format';
import type { Config, Me } from '../lib/types';
import { Busy, Empty, Field, Modal, Spinner, useToast } from '../components/ui';
import { clock12 } from '../components/Shell';

/* ── Flags (everyone at the counter) ─────────────────────────────── */
export function Flags() {
  const toast = useToast();
  const [all, setAll] = useState(false);
  const [items, setItems] = useState<any[] | null>(null);
  const [reviewing, setReviewing] = useState<any>(null);
  const load = useCallback(() => { api<{ items: any[] }>('GET', `/flags${all ? '?all=1' : ''}`).then((r) => setItems(r.items)).catch((e) => toast(messageOf(e), 'bad')); }, [all, toast]);
  useEffect(() => { setItems(null); load(); }, [load]);
  return (
    <div className="stack">
      <div className="row row--end">
        <label className="check"><input type="checkbox" checked={all} onChange={(e) => setAll(e.target.checked)} /> Show reviewed</label>
      </div>
      {!items ? <Spinner /> : items.length === 0 ? <Empty title="Nothing to look at" /> : (
        <ul className="list">
          {items.map((f) => (
            <li key={f.key} className="list__item flag">
              <a className="list__row" href={`#/customer/${f.memberId}`}>
                <span className="list__main"><strong>{f.title}</strong><span>{f.member} · {f.detail}</span></span>
                <span className="list__side"><span>{when(f.at)}</span><span className="muted">{f.by} · {f.branch}</span></span>
              </a>
              {f.review ? <span className="flag__review"><Check size={14} aria-hidden="true" /> {f.review.by}: {f.review.note}</span>
                : <span className="list__actions"><button className="btn btn--soft btn--small" onClick={() => setReviewing(f)}>Reviewed</button></span>}
            </li>
          ))}
        </ul>
      )}
      {reviewing && <ReviewDialog flag={reviewing} onClose={() => setReviewing(null)} onDone={load} />}
    </div>
  );
}
function ReviewDialog({ flag, onClose, onDone }: { flag: any; onClose: () => void; onDone: () => void }) {
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const save = async () => {
    if (busy) return;
    if (note.trim().length < 3) return setError('Write what you found.');
    setBusy(true);
    try { await api('POST', '/flags/review', { key: flag.key, note: note.trim() }); onDone(); onClose(); }
    catch (e) { setError(messageOf(e)); } finally { setBusy(false); }
  };
  return (
    <Modal title={flag.title} onClose={onClose} footer={<><button className="btn btn--ghost" onClick={onClose}>Cancel</button><Busy busy={busy} onClick={save}>Save</Busy></>}>
      <form className="stack" onSubmit={(e) => { e.preventDefault(); void save(); }}>
        <p>{flag.member} · {flag.detail}</p>
        <Field label="What you found"><input className="input" value={note} onChange={(e) => setNote(e.target.value)} maxLength={500} autoFocus /></Field>
        {error && <p className="form-error" role="alert">{error}</p>}
        <button type="submit" hidden />
      </form>
    </Modal>
  );
}

/* ── Activity (everyone at the counter): corrections, credit, rewards used ── */
/** Every correction, credit, redemption and reversal: who, when and why (Activity → Log). */
export function ActivityLog() {
  const toast = useToast();
  const [items, setItems] = useState<any[] | null>(null);
  useEffect(() => { api<{ items: any[] }>('GET', '/activity').then((r) => setItems(r.items)).catch((e) => toast(messageOf(e), 'bad')); }, [toast]);
  return (
    <div className="stack">
      {!items ? <Spinner /> : items.length === 0 ? <Empty title="Nothing yet" /> : (
        <div className="table-wrap">
          <table className="table">
            <thead><tr><th>When</th><th>What</th><th>Customer</th><th>By</th><th>Why</th></tr></thead>
            <tbody>
              {items.map((a, i) => (
                <tr key={i}>
                  <td className="nowrap">{when(a.at)}</td>
                  <td>{a.what}</td>
                  <td><a href={`#/customer/${a.memberId}`}>{a.member}</a></td>
                  <td className="nowrap">{a.by} · {a.branch}</td>
                  <td>{a.reason ?? ''}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

/* ── Settings (a Senior Manager): the Christmas look, signed-in devices, the import, the checks ── */
export function Settings({ me, config, onTheme, onInstallHelp, onHours }: { me: Me; config: Config; onTheme: (s: 'auto' | 'on' | 'off') => void; onInstallHelp: () => void; onHours: () => void }) {
  const install = useInstall();
  const [resetting, setResetting] = useState(false);
  const toast = useToast();
  const [season, setSeason] = useState(config.theme.season);
  const [techno, setTechno] = useState(config.theme.techno);
  const [black, setBlack] = useState(config.theme.black !== false);
  const [lock, setLock] = useState(config.hours.lock !== false);
  const [devices, setDevices] = useState<any[] | null>(null);
  const [checks, setChecks] = useState<any>(null);
  const loadDevices = useCallback(() => { api<{ items: any[] }>('GET', '/admin/sessions').then((r) => setDevices(r.items)).catch((e) => toast(messageOf(e), 'bad')); }, [toast]);
  useEffect(() => { loadDevices(); }, [loadDevices]);
  const theme = async (s: 'auto' | 'on' | 'off') => {
    try { await api('PUT', '/admin/theme', { season: s }); setSeason(s); onTheme(s); } catch (e) { toast(messageOf(e), 'bad'); }
  };
  const allowTechno = async (on: boolean) => {
    try { const r = await api<{ techno: boolean }>('PUT', '/admin/theme', { techno: on }); setTechno(r.techno); setTechnoAllowed(r.techno); } catch (e) { toast(messageOf(e), 'bad'); }
  };
  const setHoursLock = async (on: boolean) => {
    try { const r = await api<{ lock: boolean }>('PUT', '/admin/lock', { lock: on }); setLock(r.lock); onHours(); } catch (e) { toast(messageOf(e), 'bad'); }
  };
  const allowBlack = async (on: boolean) => {
    try { const r = await api<{ black: boolean }>('PUT', '/admin/theme', { black: on }); setBlack(r.black); setBlackAllowed(r.black); } catch (e) { toast(messageOf(e), 'bad'); }
  };
  const revoke = async (id: string) => {
    try { await api('POST', `/admin/sessions/${id}/revoke`, {}); loadDevices(); toast('Signed out'); } catch (e) { toast(messageOf(e), 'bad'); }
  };
  return (
    <div className="page">
      <div className="page__head"><h1>Settings</h1></div>
      <div className="settings">
        <section className="panel">
          <h2 className="section-title">Christmas look</h2>
          <div className="chips" role="radiogroup" aria-label="Christmas look">
            {([['auto', '5 Nov – 26 Dec'], ['on', 'On'], ['off', 'Off']] as const).map(([v, l]) => (
              <button key={v} role="radio" aria-checked={season === v} className="chip" onClick={() => void theme(v)}>{l}</button>
            ))}
          </div>
        </section>
        <section className="panel">
          <h2 className="section-title">Techno look</h2>
          <div className="chips" role="radiogroup" aria-label="Techno look">
            <button role="radio" aria-checked={!techno} className="chip" onClick={() => void allowTechno(false)}>Off</button>
            <button role="radio" aria-checked={techno} className="chip" onClick={() => void allowTechno(true)}>May be chosen</button>
          </div>
        </section>
        <HoursPanel config={config} onSaved={onHours} />
        <section className="panel">
          <h2 className="section-title">After-hours lock</h2>
          <div className="chips" role="radiogroup" aria-label="After-hours lock">
            <button role="radio" aria-checked={lock} className="chip" onClick={() => void setHoursLock(true)}>On</button>
            <button role="radio" aria-checked={!lock} className="chip" onClick={() => void setHoursLock(false)}>Off</button>
          </div>
          {!lock && <p className="form-hint">Anyone with a login can use Rewards at any hour.</p>}
        </section>
        <section className="panel">
          <h2 className="section-title">Black &amp; Blue look</h2>
          <div className="chips" role="radiogroup" aria-label="Black & Blue look">
            <button role="radio" aria-checked={!black} className="chip" onClick={() => void allowBlack(false)}>Off</button>
            <button role="radio" aria-checked={black} className="chip" onClick={() => void allowBlack(true)}>May be chosen</button>
          </div>
        </section>
        <section className="panel">
          <h2 className="section-title">This device</h2>
          <div className="row">
            {install.installed ? <span className="form-hint"><Check size={16} aria-hidden="true" /> Installed on this device</span> : (
              <button className="btn btn--ghost" onClick={() => (install.canPrompt ? void install.install() : onInstallHelp())}><Download size={18} aria-hidden="true" /> Install app</button>
            )}
            <button className="btn btn--ghost" disabled={resetting} onClick={() => { setResetting(true); void reloadApp(); }}><RotateCcw size={18} aria-hidden="true" /> Reload</button>
          </div>
        </section>
        <WeatherPlaces />
        <section className="panel">
          <h2 className="section-title">Hours and rewards</h2>
          <p className="muted-line">Open every day {clock12(config.hours.openAt)} – {clock12(config.hours.lockAt)}. Any paid refill: 1 stamp; more than three 20 L bottles: 2.</p>
          <ul className="rewards">{config.milestones.map((m) => <li key={m.at}><strong>{m.at}</strong> {m.title}</li>)}</ul>
          {config.priceSource !== 'ops' && <p className="form-error">Refill prices could not be read from Ops.</p>}
        </section>
        <Devices />
        <section className="panel">
          <h2 className="section-title">Signed in now</h2>
          {!devices ? <Spinner /> : devices.length === 0 ? <Empty title="Nobody" /> : (
            <ul className="list">
              {devices.map((d) => (
                <li key={d.id} className="list__item">
                  <span className="list__row list__row--static"><span className="list__main"><strong>{d.name}</strong><span>{d.branch} · {d.device} · until {when(d.endsAt)}</span></span></span>
                  <span className="list__actions"><button className="btn btn--ghost btn--small" onClick={() => void revoke(d.id)}>Sign out</button></span>
                </li>
              ))}
            </ul>
          )}
        </section>
        <Import branches={config.branches} working={me.branch} />
        <section className="panel">
          <h2 className="section-title">Data checks</h2>
          {!checks ? <button className="btn btn--soft" onClick={() => api('GET', '/admin/checks').then(setChecks).catch((e) => toast(messageOf(e), 'bad'))}>Run the checks</button> : (
            <ul className="checks">
              {checks.checks.map((c: any) => <li key={c.key} className={c.count ? 'is-bad' : 'is-good'}><span>{c.title}</span><strong>{c.count}</strong></li>)}
            </ul>
          )}
        </section>
      </div>
    </div>
  );
}

/* Rewards' own registered devices (the owner, 15 November 2026): the lock, a one-time code (and its link) for each new
   device, the devices let in, the codes not used yet. Apart from Ops' list. */
function Devices() {
  const toast = useToast();
  const [d, setD] = useState<any>(null);
  const [name, setName] = useState('');
  const [made, setMade] = useState<{ name: string; code: string; expiresAt: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const load = useCallback(() => { api('GET', '/admin/devices').then(setD).catch((e) => toast(messageOf(e), 'bad')); }, [toast]);
  useEffect(() => { load(); }, [load]);
  const linkOf = (code: string) => `${location.origin}/?device=${encodeURIComponent(code)}`;
  const copy = async (text: string, what: string) => {
    try { await navigator.clipboard.writeText(text); toast(`${what} copied`); } catch { toast('Copy did not work: select it and copy it by hand.', 'bad'); }
  };
  const share = async (m: { name: string; code: string }) => {
    try { await navigator.share({ title: 'Puriflow Rewards', text: `Open this on ${m.name} to add it to Puriflow Rewards:`, url: linkOf(m.code) }); } catch { /* closed */ }
  };
  const make = async () => {
    if (!name.trim()) { toast('Say who the device is for.', 'bad'); return; }
    setBusy(true);
    try { const r = await api<{ name: string; code: string; expiresAt: string }>('POST', '/admin/devices/codes', { name: name.trim() }); setMade(r); setName(''); load(); }
    catch (e) { toast(messageOf(e), 'bad'); }
    finally { setBusy(false); }
  };
  const lock = async (on: boolean) => {
    try {
      const r = await api<{ on: boolean; key?: string }>('PUT', '/admin/devices/lock', { on });
      if (r.key) setDeviceKey(r.key);
      load();
    } catch (e) { toast(messageOf(e), 'bad'); }
  };
  const cancel = async (id: string) => { try { await api('POST', `/admin/devices/codes/${id}/cancel`, {}); load(); } catch (e) { toast(messageOf(e), 'bad'); } };
  const remove = async (id: string, n: string) => {
    if (!confirm(`Remove ${n}? It is signed out and cannot open Rewards while the lock is on.`)) return;
    try { await api('POST', `/admin/devices/${id}/remove`, {}); load(); toast('Removed'); } catch (e) { toast(messageOf(e), 'bad'); }
  };
  return (
    <section className="panel" data-testid="rw-devices">
      <h2 className="section-title">Devices</h2>
      {!d ? <Spinner /> : (
        <>
          <div className="chips" role="radiogroup" aria-label="Only registered devices">
            <button role="radio" aria-checked={!d.on} className="chip" onClick={() => void lock(false)}>Any device</button>
            <button role="radio" aria-checked={d.on} className="chip" onClick={() => void lock(true)}>Only registered devices</button>
          </div>
          <div className="device-add">
            <Field label="Add a device">
              <input className="input" value={name} onChange={(e) => setName(e.target.value)} placeholder="Who or where, e.g. Dainfern counter" maxLength={80}
                onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); void make(); } }} data-testid="rw-device-name" />
            </Field>
            <Busy busy={busy} className="btn btn--primary" onClick={() => void make()} data-testid="rw-device-make">Make a code</Busy>
          </div>
          {made && (
            <div className="device-code" role="status" data-testid="rw-device-made">
              <p><strong>{made.name}</strong> · works once, until {when(made.expiresAt)}</p>
              <p className="device-code__code" data-testid="rw-device-code">{made.code}</p>
              <div className="chips">
                <button className="btn btn--soft btn--small" onClick={() => void copy(linkOf(made.code), 'Link')}>Copy link</button>
                <button className="btn btn--ghost btn--small" onClick={() => void copy(made.code, 'Code')}>Copy code</button>
                {typeof navigator.share === 'function' && <button className="btn btn--ghost btn--small" onClick={() => void share(made)}>Share</button>}
              </div>
            </div>
          )}
          {d.codes.length > 0 && (
            <ul className="list" aria-label="Codes not used yet">
              {d.codes.map((k: any) => (
                <li key={k.id} className="list__item">
                  <span className="list__row list__row--static"><span className="list__main"><strong>{k.name}</strong><span>Code not used yet · until {when(k.expiresAt)}</span></span></span>
                  <span className="list__actions"><button className="btn btn--ghost btn--small" onClick={() => void cancel(k.id)}>Cancel</button></span>
                </li>
              ))}
            </ul>
          )}
          {d.devices.length === 0 ? <Empty title="No devices yet" /> : (
            <ul className="list" aria-label="Registered devices">
              {d.devices.map((x: any) => (
                <li key={x.id} className="list__item">
                  <span className="list__row list__row--static"><span className="list__main"><strong>{x.name}{x.id === d.thisDevice ? ' · this device' : ''}</strong><span>{x.device} · last used {when(x.lastSeenAt)}</span></span></span>
                  {x.id !== d.thisDevice && <span className="list__actions"><button className="btn btn--ghost btn--small" onClick={() => void remove(x.id, x.name)}>Remove</button></span>}
                </li>
              ))}
            </ul>
          )}
        </>
      )}
    </section>
  );
}

/* The one-time import from the old app: a CSV with name, number and stamps; a dry run first, in counts only. */
function Import({ branches, working }: { branches: string[]; working: string }) {
  const toast = useToast();
  const [branch, setBranch] = useState(working);
  const [csv, setCsv] = useState<string | null>(null);
  const [file, setFile] = useState('');
  const [report, setReport] = useState<any>(null);
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState<any>(null);
  const [runsSeq, setRunsSeq] = useState(0);
  const key = useRef(newKey());
  const pick = async (f: File | undefined) => {
    if (!f) return;
    if (f.size > 3_000_000) return toast('That file is too big.', 'bad');
    const text = await f.text();
    setFile(f.name); setCsv(text); setDone(null); setReport(null);
    setBusy(true);
    try { setReport((await api<any>('POST', '/admin/import', { csv: text, commit: false, branch })).report); }
    catch (e) { toast(messageOf(e), 'bad'); } finally { setBusy(false); }
  };
  const commit = async () => {
    if (!csv) return;
    setBusy(true);
    try { const r = await api<any>('POST', '/admin/import', { csv, commit: true, branch }, { key: key.current }); setDone(r); setReport(r.report); setRunsSeq((n) => n + 1); toast(`${r.created} customers imported`); }
    catch (e) { toast(messageOf(e), 'bad'); } finally { setBusy(false); }
  };
  return (
    <section className="panel">
      <h2 className="section-title">Import from the old app</h2>
      <div className="stack">
        <div className="field">
          <span className="field__label">The file is from</span>
          <div className="chips" role="radiogroup" aria-label="Branch the file is from">
            {branches.map((b) => <button key={b} role="radio" aria-checked={branch === b} className="chip" disabled={!!report} onClick={() => setBranch(b)}>{b === 'Dainfern' ? 'Dainfern (Fourways)' : b}</button>)}
          </div>
        </div>
        <label className="btn btn--soft file-btn"><Upload size={16} aria-hidden="true" /> {file || 'Choose the CSV file'}<input type="file" accept=".csv,text/csv" onChange={(e) => void pick(e.target.files?.[0])} hidden /></label>
      </div>
      {busy && <Spinner />}
      {report && (
        <div className="stack">
          <ul className="checks">
            <li><span>Rows read</span><strong>{report.rowsRead}</strong></li>
            <li className="is-good"><span>New customers</span><strong>{report.ready}</strong></li>
            <li><span>Already have a card</span><strong>{report.existing}</strong></li>
            <li><span>Stamps carried over</span><strong>{report.stampsTotal}</strong></li>
            {report.format === 'old-app' && <>
              <li><span>Unused rewards carried over</span><strong>{Object.values(report.rewardsCarried as Record<string, number>).reduce((a, b) => a + b, 0)}</strong></li>
              <li><span>Given the new 7-stamp reward</span><strong>{report.sevenGiven}</strong></li>
              {report.phonesFixed > 0 && <li><span>Numbers given back their 0</span><strong>{report.phonesFixed}</strong></li>}
              {report.progressMismatch > 0 && <li className="is-bad"><span>Card position not matching</span><strong>{report.progressMismatch}</strong></li>}
            </>}
            {(['duplicateInFile', 'badPhone', 'badName', 'badStamps'] as const).map((k) => report[k] > 0 && (
              <li key={k} className="is-bad"><span>{{ duplicateInFile: 'Same number twice in the file', badPhone: 'Number not readable', badName: 'No name', badStamps: 'Stamps not a whole number' }[k]}</span><strong>{report[k]}</strong></li>
            ))}
          </ul>
          <p className="muted">Columns: {report.columns.name} · {report.columns.phone} · {report.columns.stamps ?? 'no stamps column'}{report.ignoredColumns.length ? ` · not imported: ${report.ignoredColumns.join(', ')}` : ''}</p>
          {report.numberToCheck > 0 && <p className="muted">{report.numberToCheck} customers come across with a number to check, flagged on their card.</p>}
          {report.problems.length > 0 && <details><summary>Rows to look at ({report.problems.length})</summary><p className="muted">{report.problems.map((p: any) => `row ${p.row}: ${p.reason}`).join(' · ')}</p></details>}
          {!done ? <Busy busy={busy} onClick={commit} disabled={!report.ready}>Import {report.ready} customers</Busy> : <p className="result result--good">{done.created} imported.</p>}
        </div>
      )}
      <PastImports refresh={runsSeq} />
    </section>
  );
}

/* Past imports, and clearing one (the owner, 16 Nov: "you must give an option to clear that import"; answered: only the
   cards nobody has used since). The preview comes first: how many go, and which stay because they were used. */
interface Run { id: string; at: string; by: string; branch: string | null; created: number; cards: number; cleared: { at: string; by: string; cleared: number; kept: number } | null }
function PastImports({ refresh }: { refresh: number }) {
  const toast = useToast();
  const [runs, setRuns] = useState<Run[] | null>(null);
  const [clearing, setClearing] = useState<Run | null>(null);
  const load = useCallback(() => { api<{ runs: Run[] }>('GET', '/admin/imports').then((r) => setRuns(r.runs)).catch((e) => toast(messageOf(e), 'bad')); }, [toast]);
  useEffect(() => { load(); }, [load, refresh]);
  if (!runs || runs.length === 0) return null;
  return (
    <div className="past-imports">
      <h3 className="past-imports__title">Past imports</h3>
      <ul className="list">
        {runs.map((r) => (
          <li key={r.id} className="list__item">
            <span className="list__row list__row--static">
              <span className="list__main"><strong>{when(r.at)}{r.branch ? ` · ${r.branch}` : ''}</strong>
                <span>{r.cleared ? `Cleared ${when(r.cleared.at)} by ${r.cleared.by}: ${r.cleared.cleared} removed, ${r.cleared.kept} kept` : `${r.by} · ${r.cards} ${r.cards === 1 ? 'card' : 'cards'}`}</span></span>
              {!r.cleared && r.cards > 0 && <button className="btn btn--danger-ghost btn--small" onClick={() => setClearing(r)}>Clear</button>}
            </span>
          </li>
        ))}
      </ul>
      {clearing && <ClearImport run={clearing} onClose={() => setClearing(null)} onDone={() => { setClearing(null); load(); }} />}
    </div>
  );
}

function ClearImport({ run, onClose, onDone }: { run: Run; onClose: () => void; onDone: () => void }) {
  const toast = useToast();
  const [pre, setPre] = useState<{ clearable: number; kept: { id: string; name: string; why: string[] }[] } | null>(null);
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const key = useRef(newKey());
  useEffect(() => { api<NonNullable<typeof pre>>('GET', `/admin/imports/${run.id}/clear`).then(setPre).catch((e) => setError(messageOf(e))); }, [run.id]);
  const go = async () => {
    if (busy || !pre) return;
    setError(null);
    if (reason.trim().length < 3) return setError('Say why.');
    setBusy(true);
    try {
      const r = await api<{ cleared: number; kept: unknown[] }>('POST', `/admin/imports/${run.id}/clear`, { reason: reason.trim() }, { key: key.current });
      toast(`${r.cleared} cleared${r.kept.length ? `, ${r.kept.length} kept` : ''}`);
      onDone();
    } catch (e) { setError(messageOf(e)); } finally { setBusy(false); }
  };
  return (
    <Modal title="Clear this import" onClose={onClose} footer={<><button className="btn btn--ghost" onClick={onClose}>Cancel</button>
      <Busy busy={busy} onClick={go} className="btn btn--danger" disabled={!pre || pre.clearable === 0}>{pre ? `Clear ${pre.clearable} ${pre.clearable === 1 ? 'card' : 'cards'}` : 'Clear'}</Busy></>}>
      {!pre ? (error ? <p className="form-error" role="alert">{error}</p> : <Spinner />) : (
        <form className="stack" onSubmit={(e) => { e.preventDefault(); void go(); }}>
          <p className="result result--warn">{pre.clearable === 1 ? '1 card nobody has used since is removed with its' : `${pre.clearable} cards nobody has used since are removed with their`} carried stamps and rewards. This cannot be undone.</p>
          {pre.kept.length > 0 && (
            <details>
              <summary>{pre.kept.length} used since {pre.kept.length === 1 ? 'stays' : 'stay'}</summary>
              <ul className="kept-list">{pre.kept.slice(0, 50).map((k) => <li key={k.id}><a href={`#/customer/${k.id}`}>{k.name}</a> · {k.why.join(', ')}</li>)}</ul>
              {pre.kept.length > 50 && <p className="muted">and {pre.kept.length - 50} more</p>}
            </details>
          )}
          <Field label="Why"><input className="input" value={reason} onChange={(e) => setReason(e.target.value)} maxLength={300} placeholder="For example, the wrong branch's file" /></Field>
          {error && <p className="form-error" role="alert">{error}</p>}
          <button type="submit" hidden />
        </form>
      )}
    </Modal>
  );
}

/* Where each branch's weather is read (the suburb's public place until set here). */
function WeatherPlaces() {
  const toast = useToast();
  const [rows, setRows] = useState<{ name: string; lat: number | null; lon: number | null }[] | null>(null);
  const [edit, setEdit] = useState<Record<string, { lat: string; lon: string }>>({});
  const load = useCallback(() => {
    api<{ branches: { name: string; lat: number | null; lon: number | null }[] }>('GET', '/admin/weather').then((r) => {
      setRows(r.branches);
      setEdit(Object.fromEntries(r.branches.map((b) => [b.name, { lat: b.lat?.toString() ?? '', lon: b.lon?.toString() ?? '' }])));
    }).catch((e) => toast(messageOf(e), 'bad'));
  }, [toast]);
  useEffect(() => { load(); }, [load]);
  const save = async (name: string) => {
    const v = edit[name]!;
    try {
      await api('PUT', '/admin/weather', { branch: name, lat: Number(v.lat.replace(',', '.').replace('−', '-')), lon: Number(v.lon.replace(',', '.').replace('−', '-')) });
      toast(`${name} saved`);
      load();
    } catch (e) { toast(messageOf(e), 'bad'); }
  };
  return (
    <section className="panel">
      <h2 className="section-title">Weather at the branches</h2>
      {!rows ? <Spinner /> : (
        <div className="places">
          {rows.map((b) => (
            <div key={b.name} className="places__row">
              <span className="places__name">{b.name}</span>
              <label className="field"><span className="field__label">Latitude</span>
                <input className="input" inputMode="decimal" placeholder="-26.0930" value={edit[b.name]?.lat ?? ''} onChange={(e) => setEdit((x) => ({ ...x, [b.name]: { ...x[b.name]!, lat: e.target.value } }))} /></label>
              <label className="field"><span className="field__label">Longitude</span>
                <input className="input" inputMode="decimal" placeholder="27.9935" value={edit[b.name]?.lon ?? ''} onChange={(e) => setEdit((x) => ({ ...x, [b.name]: { ...x[b.name]!, lon: e.target.value } }))} /></label>
              <button className="btn btn--soft" onClick={() => void save(b.name)}>Save</button>
            </div>
          ))}
        </div>
      )}
    </section>
  );
}

/* The shop's hours (the owner, 16 Nov: "9:00 AM – 6:00 PM"): every screen shows them and the lock follows them. */
function HoursPanel({ config, onSaved }: { config: Config; onSaved: () => void }) {
  const toast = useToast();
  const [openAt, setOpenAt] = useState(config.hours.openAt);
  const [lockAt, setLockAt] = useState(config.hours.lockAt);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const changed = openAt !== config.hours.openAt || lockAt !== config.hours.lockAt;
  const save = async () => {
    setError(null);
    if (!openAt || !lockAt) return setError('Choose both times.');
    if (openAt >= lockAt) return setError('Rewards must open before it locks.');
    setBusy(true);
    try { await api('PUT', '/admin/hours', { openAt, lockAt }); toast('Hours saved'); onSaved(); }
    catch (e) { setError(messageOf(e)); }
    finally { setBusy(false); }
  };
  return (
    <section className="panel">
      <h2 className="section-title">Hours</h2>
      <form className="hours-form" onSubmit={(e) => { e.preventDefault(); void save(); }}>
        <Field label="Opens"><input className="input" type="time" value={openAt} onChange={(e) => setOpenAt(e.target.value)} required /></Field>
        <Field label="Locks"><input className="input" type="time" value={lockAt} onChange={(e) => setLockAt(e.target.value)} required /></Field>
        <Busy busy={busy} type="submit" className="btn btn--primary" disabled={!changed}>Save</Busy>
      </form>
      {error && <p className="form-error" role="alert">{error}</p>}
    </section>
  );
}
