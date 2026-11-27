import { useCallback, useEffect, useRef, useState } from 'react';
import { CirclePlus, Droplet, Ellipsis, Gift, Stamp, Undo2, UserPen } from 'lucide-react';
import { api, messageOf, newKey } from '../lib/api';
import { dayYear, plural, rand, when } from '../lib/format';
import { REWARD_LABEL } from '../lib/rules';
import type { Card, Config, HistoryItem, Me, MemberDetail } from '../lib/types';
import { FillCard } from '../components/FillCard';
import { FixCharge, MoneyPanel } from '../components/MoneyDialogs';
import { initials } from '../components/MemberList';
import { FlagsBanner, NotesAndOps, NumberFix } from '../components/CustomerExtras';
import { RedeemDialog } from '../components/RedeemDialog';
import { ProofButton } from '../components/ProofButton';
import { Busy, Empty, Field, Modal, Spinner, useToast } from '../components/ui';
import { UndoButton } from './Counter';

/* One customer: their card, their money, their history, and the corrections the person's role allows. */
export function Customer({ id, me, config, onRefill }: { id: string; me: Me; config: Config; onRefill: (id: string) => void }) {
  const toast = useToast();
  const [m, setM] = useState<MemberDetail | null>(null);
  const [redeeming, setRedeeming] = useState<MemberDetail['rewards'][number] | null>(null);
  const [dialog, setDialog] = useState<null | 'edit' | 'adjust' | 'merge' | 'erase' | 'credit' | { reverse: HistoryItem } | { unredeem: HistoryItem } | { moneyReverse: HistoryItem }>(null);

  const load = useCallback(async () => {
    try {
      const d = await api<MemberDetail>('GET', `/members/${id}`);
      if (d.status === 'merged' && d.mergedInto) { location.hash = `#/customer/${d.mergedInto}`; return; }
      setM(d);
    } catch (e) { toast(messageOf(e), 'bad'); }
  }, [id, toast]);
  useEffect(() => { setM(null); void load(); }, [load]);

  if (!m) return <div className="page"><Spinner /></div>;
  const onCard = (c: Card) => { setM((x) => (x ? { ...x, ...c } : x)); void load(); };

  return (
    <div className="page">
      <div className="page__head customer__head">
        <div className="customer__who">
          <span className="avatar customer__avatar" aria-hidden="true">{initials(m.name)}</span>
          <div>
            <h1>{m.name}</h1>
            <p className="page__sub">{m.phoneDisplay} · since {dayYear(m.since)} · {plural(m.visits, 'visit')}{m.status === 'erased' ? ' · erased' : ''}</p>
          </div>
        </div>
      </div>
      {/* The everyday actions at the top, next to who the customer is (the owner, 16 Nov: "administrators should not have
          to scroll through the entire customer profile simply to make routine corrections"); the rarer ones under ⋯. */}
      {m.status === 'active' && (
        <div className="actionbar" role="toolbar" aria-label="Customer actions">
          <button className="btn btn--primary" onClick={() => onRefill(m.id)}><Droplet size={18} aria-hidden="true" /> Record refill</button>
          <button className="btn btn--soft" onClick={() => setDialog('credit')}><CirclePlus size={17} aria-hidden="true" /> Add credit</button>
          {me.can.manage && <button className="btn btn--soft" onClick={() => setDialog('adjust')}><Stamp size={17} aria-hidden="true" /> Adjust stamps</button>}
          {me.can.correct && <button className="btn btn--soft" onClick={() => setDialog('edit')}><UserPen size={17} aria-hidden="true" /> Correct details</button>}
          <MoreActions m={m} me={me} onMerge={() => setDialog('merge')} onErase={() => setDialog('erase')} onDone={() => void load()} />
        </div>
      )}
      <div className="customer">
        <div className="customer__side">
          <FlagsBanner card={m} onCard={onCard} />
          <NumberFix card={m} onCard={onCard} />
          <FillCard card={m} />
          {m.rewards.length > 0 && (
            <section className="panel">
              <h2 className="section-title">Rewards ready</h2>
              <ul className="rewards">{m.rewards.map((r) => (
                <li key={r.id} className="reward-row"><Gift size={16} aria-hidden="true" /> <span>{r.title}</span>
                  {m.status === 'active' && <button className="btn btn--soft btn--small rewards__use" onClick={() => setRedeeming(r)}>Use</button>}
                </li>
              ))}</ul>
            </section>
          )}
          {redeeming && <RedeemDialog reward={redeeming} config={config} onClose={() => setRedeeming(null)} onDone={load} />}
          {/* Add credit is in the action bar at the top here */}
          {m.status === 'active' && <MoneyPanel card={m} config={config} onCard={onCard} addHere={false} />}
          <NotesAndOps m={m} config={config} onChange={() => void load()} />
        </div>
        <section className="panel customer__history" aria-label="History">
          <h2 className="section-title">History</h2>
          {m.history.length === 0 ? <Empty title="Nothing yet" /> : (
            <ol className="history">
              {m.history.map((h) => <HistoryRow key={`${h.kind}-${h.ref}-${h.at}`} h={h} me={me} active={m.status === 'active'} onAct={(d: any) => (d === 'reload' ? void load() : setDialog(d))} />)}
            </ol>
          )}
        </section>
      </div>
      {dialog === 'credit' && <FixCharge card={m} config={config} onClose={() => setDialog(null)} onDone={onCard} />}
      {dialog === 'edit' && <EditDialog m={m} onClose={() => setDialog(null)} onDone={load} />}
      {dialog === 'adjust' && <ReasonDialog title="Adjust stamps" path={`/members/${m.id}/adjust`} withDelta onClose={() => setDialog(null)} onDone={load} />}
      {dialog === 'merge' && <MergeDialog m={m} onClose={() => setDialog(null)} />}
      {dialog === 'erase' && <ReasonDialog title="Erase customer" danger path={`/members/${m.id}/erase`} label="Why (for example, the customer asked)" confirm="Erase for good" onClose={() => setDialog(null)} onDone={load} />}
      {dialog && typeof dialog === 'object' && 'reverse' in dialog && <ReasonDialog title="Reverse visit" path={`/visits/${dialog.reverse.ref}/reverse`} confirm="Reverse" onClose={() => setDialog(null)} onDone={load} />}
      {dialog && typeof dialog === 'object' && 'unredeem' in dialog && <ReasonDialog title="Undo redemption" path={`/rewards/${dialog.unredeem.ref}/unredeem`} confirm="Make ready again" onClose={() => setDialog(null)} onDone={load} />}
      {dialog && typeof dialog === 'object' && 'moneyReverse' in dialog && <ReasonDialog title="Reverse entry" path={`/money/${dialog.moneyReverse.ref}/reverse`} confirm="Reverse" onClose={() => setDialog(null)} onDone={load} />}
    </div>
  );
}

function HistoryRow({ h, me, active, onAct }: { h: HistoryItem; me: Me; active: boolean; onAct: (d: any) => void }) {
  let what: string;
  let detail = '';
  let action: React.ReactNode = null;
  if (h.kind === 'visit') {
    const lines = (h.lines ?? []) as { water: string; size: string; qty: number; free: boolean }[];
    what = h.stamps ? `Refill · +${plural(h.stamps, 'stamp')}` : 'Refill · no stamp';
    detail = lines.map((l) => `${l.qty} × ${l.size} ${l.water === 'Alkaline' ? 'alkaline' : 'mineralised'}${l.free ? ' (free)' : ''}`).join(', ');
    if (h.reversed) { what = `Refill ${h.reversed.kind === 'undo' ? 'undone' : 'reversed'}`; detail += ` · ${h.reversed.reason}`; }
    else if (h.byUser === me.user.id && Date.now() - Date.parse(h.at) < 120_000) action = <UndoButton visitId={h.ref} at={h.at} seconds={120} onUndone={() => onAct('reload')} />;
    else if (me.can.correct) action = <button className="btn btn--link btn--small" onClick={() => onAct({ reverse: h })}><Undo2 size={14} aria-hidden="true" /> Reverse</button>;
  } else if (h.kind === 'stamps') {
    const k = h.stampKind as string;
    what = k === 'import' ? `Carried over: ${h.delta} stamps` : k === 'adjust' ? `Stamps adjusted ${h.delta > 0 ? '+' : ''}${h.delta}` : k === 'merge_in' ? `Card merged in: ${h.delta} stamps` : `Merged away: ${h.delta} stamps`;
    detail = h.reason ?? '';
  } else if (h.kind === 'reward') {
    const label = REWARD_LABEL[h.reward as keyof typeof REWARD_LABEL];
    what = { earned: `Unlocked ${label}`, imported: `Carried over: ${label}`, redeemed: `Used ${label}`, unredeemed: `${label} made ready again`, voided: `${label} withdrawn`, moved: `${label} moved here`, lapsed: `${label} lapsed (not used that day)` }[h.action as string] ?? label;
    detail = [h.choiceTitle, h.receipt ? `receipt ${h.receipt}` : null, h.reason].filter(Boolean).join(' · ');
    if (h.action === 'redeemed' && me.can.correct) action = <button className="btn btn--link btn--small" onClick={() => onAct({ unredeem: h })}><Undo2 size={14} aria-hidden="true" /> Undo</button>;
  } else {
    const k = h.moneyKind as string;
    const amt = rand(Math.abs(h.amount));
    /* 22 Nov: paid extra (kept as credit or to be refunded), a refund paid, credit refunded; how paid and its reference. */
    const how = h.method ? `${h.method === 'eft' ? 'EFT' : h.method}${h.paymentRef ? ` ref ${h.paymentRef}` : ''}` : null;
    what = {
      issue: h.account === 'credit' ? (h.method ? `Paid extra ${amt}, kept as credit` : `Credit ${amt}`) : h.account === 'refund' ? (h.method ? `Paid extra ${amt}, to refund` : `Refund due ${amt}`) : `Owes ${amt}`,
      apply: `Credit used ${amt}`, pay: h.account === 'refund' ? `Refunded ${amt}` : `Paid ${amt}`, write_off: `Written off ${amt}`, refund: `Credit to refund ${amt}`,
      reverse: `Reversed ${amt}`, merge_in: `Moved in ${amt}`, merge_out: `Moved away ${amt}`
    }[k] ?? amt;
    detail = [h.charged != null ? `charged ${rand(h.charged)}, should be ${rand(h.correct)}` : null, h.receipt ? `receipt ${h.receipt}` : null, how, h.reason].filter(Boolean).join(' · ');
    if (['issue', 'apply', 'pay', 'write_off'].includes(k) && !h.reversed && me.can.correct) action = <button className="btn btn--link btn--small" onClick={() => onAct({ moneyReverse: h })}><Undo2 size={14} aria-hidden="true" /> Reverse</button>;
    if (h.reversed) detail += ' · reversed';
    if (h.proof) action = <>{action}<ProofButton entry={h.ref} /></>;
  }
  if (!active) action = null; /* a merged or erased card takes no correction (the server refuses it too) */
  return (
    <li className={`history__row history__row--${h.kind}`}>
      <span className="history__when">{when(h.at)}</span>
      <span className="history__what"><strong>{what}</strong>{detail && <span>{detail}</span>}</span>
      <span className="history__who">{h.by} · {h.branch}</span>
      {action}
    </li>
  );
}

/* The rarer actions, one tap away under ⋯: merging two cards, the win-back messages, erasing (each by role). */
function MoreActions({ m, me, onMerge, onErase, onDone }: { m: MemberDetail; me: Me; onMerge: () => void; onErase: () => void; onDone: () => void }) {
  const toast = useToast();
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const esc = (e: KeyboardEvent) => { if (e.key === 'Escape') setOpen(false); };
    const out = (e: PointerEvent) => { if (box.current && !box.current.contains(e.target as Node)) setOpen(false); };
    window.addEventListener('keydown', esc);
    window.addEventListener('pointerdown', out);
    return () => { window.removeEventListener('keydown', esc); window.removeEventListener('pointerdown', out); };
  }, [open]);
  const messages = async () => {
    setOpen(false);
    try { await api('POST', `/members/${m.id}/opt-out`, { optOut: !m.winBackOptOut }); onDone(); }
    catch (e) { toast(messageOf(e), 'bad'); }
  };
  return (
    <div className="look actionbar__more" ref={box}>
      <button type="button" className="btn btn--soft" aria-haspopup="menu" aria-expanded={open} onClick={() => setOpen((o) => !o)}><Ellipsis size={18} aria-hidden="true" /> More</button>
      {open && (
        <div className="look__pop actionbar__menu" role="menu" aria-label="More actions">
          {me.can.manage && <button type="button" role="menuitem" className="menu-item" onClick={() => { setOpen(false); onMerge(); }}>Merge with another card</button>}
          <button type="button" role="menuitem" className="menu-item" onClick={() => void messages()}>{m.winBackOptOut ? 'Allow messages again' : 'No messages'}</button>
          {me.can.admin && <button type="button" role="menuitem" className="menu-item menu-item--danger" onClick={() => { setOpen(false); onErase(); }}>Erase customer</button>}
        </div>
      )}
    </div>
  );
}

function ReasonDialog({ title, path, onClose, onDone, withDelta, label = 'Reason', confirm = 'Save', danger }: {
  title: string; path: string; onClose: () => void; onDone: () => void; withDelta?: boolean; label?: string; confirm?: string; danger?: boolean;
}) {
  const toast = useToast();
  const [reason, setReason] = useState('');
  const [delta, setDelta] = useState('1');
  const [sign, setSign] = useState<1 | -1>(1);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const key = useRef(newKey());
  const save = async () => {
    if (busy) return;
    setError(null);
    if (reason.trim().length < 3) return setError('Say why.');
    const n = Number(delta);
    if (withDelta && (!Number.isInteger(n) || n < 1 || n > 50)) return setError('Enter 1 to 50 stamps.');
    setBusy(true);
    try {
      await api('POST', path, withDelta ? { delta: sign * n, reason: reason.trim() } : { reason: reason.trim() }, { key: key.current });
      toast('Saved');
      onDone();
      onClose();
    } catch (e) { setError(messageOf(e)); /* the same key on a retry: a lost reply is answered, never saved twice */ } finally { setBusy(false); }
  };
  return (
    <Modal title={title} onClose={onClose} footer={<><button className="btn btn--ghost" onClick={onClose}>Cancel</button><Busy busy={busy} onClick={save} className={danger ? 'btn btn--danger' : 'btn btn--primary'}>{confirm}</Busy></>}>
      <form className="stack" onSubmit={(e) => { e.preventDefault(); void save(); }}>
        {withDelta && (
          <div className="row">
            <div className="chips" role="radiogroup" aria-label="Add or take off">
              <button type="button" role="radio" aria-checked={sign === 1} className="chip" onClick={() => setSign(1)}>Add</button>
              <button type="button" role="radio" aria-checked={sign === -1} className="chip" onClick={() => setSign(-1)}>Take off</button>
            </div>
            <input className="input input--qty" inputMode="numeric" value={delta} onChange={(e) => setDelta(e.target.value.replace(/\D/g, ''))} aria-label="Stamps" />
          </div>
        )}
        <Field label={label}><input className="input" value={reason} onChange={(e) => setReason(e.target.value)} maxLength={300} autoFocus /></Field>
        {error && <p className="form-error" role="alert">{error}</p>}
        <button type="submit" hidden />
      </form>
    </Modal>
  );
}

function EditDialog({ m, onClose, onDone }: { m: MemberDetail; onClose: () => void; onDone: () => void }) {
  const toast = useToast();
  const [name, setName] = useState(m.name);
  const [phone, setPhone] = useState(m.phoneDisplay);
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const key = useRef(newKey()); /* a retry after a lost reply is answered, not refused */
  const save = async () => {
    if (busy) return;
    setError(null);
    /* Only what changed is sent: a card whose number is kept as typed can still have its name put right. */
    const body: Record<string, string> = {};
    if (name.trim() !== m.name) body.name = name;
    if (phone.trim() !== m.phoneDisplay) body.phone = phone;
    if (!Object.keys(body).length) return setError('Nothing has changed.');
    if (reason.trim().length < 3) return setError('Say why it is being changed.');
    setBusy(true);
    try {
      await api('PATCH', `/members/${m.id}`, { ...body, reason: reason.trim() }, { key: key.current });
      toast('Saved'); onDone(); onClose();
    } catch (e) { setError(messageOf(e)); } finally { setBusy(false); }
  };
  return (
    <Modal title="Correct name or number" onClose={onClose} footer={<><button className="btn btn--ghost" onClick={onClose}>Cancel</button><Busy busy={busy} onClick={save}>Save</Busy></>}>
      <form className="stack" onSubmit={(e) => { e.preventDefault(); void save(); }}>
        <Field label="Name"><input className="input" value={name} onChange={(e) => setName(e.target.value)} maxLength={120} /></Field>
        <Field label="Mobile number"><input className="input" value={phone} onChange={(e) => setPhone(e.target.value)} inputMode="tel" /></Field>
        <Field label="Reason"><input className="input" value={reason} onChange={(e) => setReason(e.target.value)} maxLength={300} /></Field>
        {error && <p className="form-error" role="alert">{error}</p>}
        <button type="submit" hidden />
      </form>
    </Modal>
  );
}

/* Two cards that are one person: find the other, see what the merged card will hold, then merge (with a reason). */
function MergeDialog({ m, onClose }: { m: MemberDetail; onClose: () => void }) {
  const toast = useToast();
  const [q, setQ] = useState('');
  const [hits, setHits] = useState<{ id: string; name: string; phoneDisplay: string }[]>([]);
  const [searchFailed, setSearchFailed] = useState(false);
  const [into, setInto] = useState<string | null>(null);
  const [preview, setPreview] = useState<any>(null);
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const key = useRef(newKey());
  useEffect(() => {
    /* rows only for what is typed now: cleared while the next answer comes, and on a failed search (the eighth review) */
    setHits([]); setSearchFailed(false);
    if (!q.trim()) return;
    const ctl = new AbortController();
    const t = setTimeout(() => api<{ results: typeof hits }>('POST', '/members/search', { q }, { signal: ctl.signal })
      .then((r) => setHits(r.results.filter((x) => x.id !== m.id)))
      .catch((e) => { if ((e as Error).name !== 'AbortError') setSearchFailed(true); }), 160);
    return () => { clearTimeout(t); ctl.abort(); };
  }, [q, m.id]);
  useEffect(() => {
    if (!into) { setPreview(null); return; }
    api('GET', `/members/${m.id}/merge-preview?into=${into}`).then(setPreview).catch((e) => setError(messageOf(e)));
  }, [into, m.id]);
  const save = async () => {
    if (!into || busy) return;
    if (reason.trim().length < 3) return setError('Say why they are the same person.');
    setBusy(true);
    try {
      const r = await api<{ unlocked: { short: string }[] }>('POST', `/members/${m.id}/merge`, { into, reason: reason.trim() }, { key: key.current });
      /* The combined stamps may have crossed a milestone neither card reached (the owner, 12 November). */
      toast(r.unlocked.length ? `Cards merged. Unlocked: ${r.unlocked.map((u) => u.short).join(', ')}` : 'Cards merged');
      location.hash = `#/customer/${into}`;
      onClose();
    } catch (e) { setError(messageOf(e)); /* the same key on a retry: a lost reply is answered, never saved twice */ } finally { setBusy(false); }
  };
  return (
    <Modal title={`Merge ${m.name} into…`} onClose={onClose} wide footer={<><button className="btn btn--ghost" onClick={onClose}>Cancel</button><Busy busy={busy} onClick={save} disabled={!into}>Merge</Busy></>}>
      <div className="stack">
        {!into ? (
          <>
            <Field label="The card to keep"><input className="input" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Name or number" autoFocus /></Field>
            {searchFailed && <p className="form-error" role="alert">Search failed</p>}
            <ul className="list">{hits.map((h) => <li key={h.id}><button className="list__row" onClick={() => setInto(h.id)}><span className="list__main"><strong>{h.name}</strong><span>{h.phoneDisplay}</span></span></button></li>)}</ul>
          </>
        ) : preview ? (
          <>
            <p><strong>{preview.from.name}</strong> ({preview.from.phoneDisplay}) goes into <strong>{preview.into.name}</strong> ({preview.into.phoneDisplay}).</p>
            <p className="result result--info">The kept card will have {preview.after.total} stamps, {preview.after.rewards} rewards ready, credit {rand(preview.after.credit)}, owes {rand(preview.after.owed)}.{preview.unlocks?.length ? ` Unlocks: ${preview.unlocks.join(', ')}.` : ''}</p>
            <Field label="Reason"><input className="input" value={reason} onChange={(e) => setReason(e.target.value)} maxLength={300} autoFocus /></Field>
            <button className="btn btn--link btn--small" onClick={() => setInto(null)}>Choose another</button>
          </>
        ) : <Spinner />}
        {error && <p className="form-error" role="alert">{error}</p>}
      </div>
    </Modal>
  );
}

/* A reward used on its own (20% off ice when only ice is bought; a reward given at the till without a refill). */
