import { useMemo, useRef, useState } from 'react';
import { ArrowLeftRight, ArrowRight, CirclePlus, Paperclip, Undo2, Wallet } from 'lucide-react';
import { api, messageOf, newKey } from '../lib/api';
import { rand, toCents } from '../lib/format';
import type { Card, Config, Water } from '../lib/types';
import { Busy, Field, Modal, useToast } from './ui';
import { readProof } from '../lib/proof';

/* The counter's money, in three small dialogs.
   · Add credit (was "Fix a charge"; the owner, 16 Nov): what was charged against what it should have been. Over → credit;
     under → owes (never credit). Or (the owner, 22 Nov) the customer paid extra: how they paid, its reference and the
     receipt (card and EFT), kept as credit for the next purchase or to be refunded, with a note for the next shift.
   · Refund due: paid back, how and its reference; credit held can be refunded instead of used.
   · Use credit: given as a discount on RoboTill, its receipt number kept.
   · Owes paid: rung up on RoboTill, its receipt number kept.
   Each keeps one request key from the first press, so a retry after a dropped connection is saved once. */

type Done = (card: Card) => void;

type Method = 'card' | 'eft' | 'cash';
const METHODS: [Method, string][] = [['card', 'Card'], ['eft', 'EFT (bank)'], ['cash', 'Cash']];

/** The payment's how, reference and receipt: shared by Paid extra and Refunded. */
function PaymentFields({ method, setMethod, reference, setReference, proofName, setProof, needProof, onError }: {
  method: Method | null; setMethod: (m: Method) => void; reference: string; setReference: (r: string) => void;
  proofName: string | null; setProof: (dataUrl: string | null, name: string | null) => void; needProof: boolean; onError: (e: string | null) => void;
}) {
  const [reading, setReading] = useState(false);
  return (
    <>
      <div className="field">
        <span className="field__label">How they paid</span>
        <div className="chips" role="radiogroup" aria-label="How they paid">
          {METHODS.map(([id, label]) => <button key={id} type="button" role="radio" aria-checked={method === id} className="chip" onClick={() => setMethod(id)}>{label}</button>)}
        </div>
      </div>
      {method && method !== 'cash' && (
        <Field label={method === 'eft' ? 'Bank reference' : 'Card payment reference'}>
          <input className="input" value={reference} onChange={(e) => setReference(e.target.value)} maxLength={60} placeholder={method === 'eft' ? 'As on the Capitec notification' : 'As on the card slip'} />
        </Field>
      )}
      {method && (
        <div className="field">
          <span className="field__label">{needProof && method !== 'cash' ? 'Receipt or bank notification' : 'Receipt (optional)'}</span>
          <label className="btn btn--soft proof-pick">
            <Paperclip size={16} aria-hidden="true" /> {reading ? 'Reading…' : proofName ? `Attached: ${proofName}` : 'Attach a photo or PDF'}
            <input type="file" accept="image/*,application/pdf" hidden aria-label="Attach the receipt"
              onChange={async (e) => {
                const f = e.target.files?.[0]; e.target.value = '';
                if (!f) return;
                setReading(true); onError(null);
                try { setProof(await readProof(f), f.name); } catch (err) { setProof(null, null); onError((err as Error).message); } finally { setReading(false); }
              }} />
          </label>
        </div>
      )}
    </>
  );
}

export function FixCharge({ card, config, onClose, onDone }: { card: Card; config: Config; onClose: () => void; onDone: Done }) {
  const toast = useToast();
  /* 22 Nov: two ways a customer comes to hold credit: charged too much on the till, or paid more than was due. */
  const [mode, setMode] = useState<'charge' | 'extra'>('charge');
  const [charged, setCharged] = useState('');
  const [correct, setCorrect] = useState('');
  const [receipt, setReceipt] = useState('');
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [water, setWater] = useState<Water>('Re-mineralised');
  const [size, setSize] = useState(config.sizes.find((s) => s.size === '18.9L Dispenser')?.size ?? config.sizes[0]?.size ?? '');
  const [qty, setQty] = useState('1');
  const [extra, setExtra] = useState('');
  const [method, setMethod] = useState<Method | null>(null);
  const [reference, setReference] = useState('');
  const [proof, setProofData] = useState<string | null>(null);
  const [proofName, setProofName] = useState<string | null>(null);
  const [outcome, setOutcome] = useState<'credit' | 'refund' | null>(null);
  const [extraNote, setExtraNote] = useState('');
  const key = useRef(newKey());
  /* A change of what is being recorded is a new request; the same one pressed again keeps its key. */
  const fresh = () => { key.current = newKey(); };

  const c = toCents(charged);
  const k = toCents(correct);
  const diff = c !== null && k !== null ? c - k : null;
  const x = toCents(extra);
  const listPrice = config.sizes.find((s) => s.size === size)?.prices[water] ?? null;
  const suggested = listPrice !== null && Number(qty) > 0 ? Math.round(listPrice * 100) * Number(qty) : null;

  const saveCharge = async () => {
    if (c === null) return setError('Enter what was charged.');
    if (k === null) return setError('Enter what it should have been.');
    if (c === k) return setError('The two amounts are the same.');
    if (!receipt.trim()) return setError('Enter the RoboTill receipt number.');
    if (reason.trim().length < 3) return setError('Say what was wrong.');
    const r = await api<{ account: string; amount: number; card: Card }>('POST', `/members/${card.id}/money`,
      { action: 'difference', charged: c / 100, correct: k / 100, receipt: receipt.trim(), reason: reason.trim() }, { key: key.current });
    toast(r.account === 'credit' ? `${rand(r.amount)} credit saved for ${card.name}` : `${card.name} owes ${rand(r.amount)}`);
    onDone(r.card);
    onClose();
  };
  const saveExtra = async () => {
    if (x === null || x <= 0) return setError('Enter how much more they paid.');
    if (!method) return setError('Choose how they paid.');
    if (method !== 'cash' && reference.trim().length < 3) return setError(method === 'eft' ? 'Enter the bank reference.' : 'Enter the card payment reference.');
    if (method !== 'cash' && !proof) return setError('Attach the receipt or the bank notification.');
    if (!outcome) return setError('Choose: keep it as credit, or refund it.');
    if (extraNote.trim().length < 3) return setError('Write a note for the next shift.');
    const r = await api<{ account: string; amount: number; card: Card }>('POST', `/members/${card.id}/money`,
      { action: 'extra', amount: x / 100, method, paymentRef: method === 'cash' ? undefined : reference.trim(), proof: proof ?? undefined, outcome, note: extraNote.trim() }, { key: key.current });
    toast(r.account === 'credit' ? `${rand(r.amount)} credit saved for ${card.name}` : `${rand(r.amount)} to refund to ${card.name}`);
    onDone(r.card);
    onClose();
  };
  const save = async () => {
    if (busy) return;
    setError(null);
    setBusy(true);
    try { await (mode === 'charge' ? saveCharge() : saveExtra()); }
    catch (e) { setError(messageOf(e)); /* the same key on a retry: a lost reply is answered, never saved twice */ }
    finally { setBusy(false); }
  };

  const label = mode === 'charge'
    ? (diff === null || diff === 0 ? 'Save' : diff > 0 ? `Save ${rand(diff)} credit` : `Save ${rand(-diff)} owed`)
    : (x === null || x <= 0 ? 'Save' : outcome === 'refund' ? `Save ${rand(x)} to refund` : `Save ${rand(x)} credit`);
  return (
    <Modal title="Add credit" onClose={onClose}
      footer={<><button className="btn btn--ghost" onClick={onClose}>Cancel</button>
        <Busy busy={busy} onClick={save} disabled={mode === 'charge' ? diff === null || diff === 0 : x === null || x <= 0}>{label}</Busy></>}>
      <form className="stack" onSubmit={(e) => { e.preventDefault(); void save(); }}>
        <div className="chips" role="radiogroup" aria-label="What happened">
          <button type="button" role="radio" aria-checked={mode === 'charge'} className="chip" onClick={() => { setMode('charge'); setError(null); fresh(); }}>Charged too much</button>
          <button type="button" role="radio" aria-checked={mode === 'extra'} className="chip" onClick={() => { setMode('extra'); setError(null); fresh(); }}>Paid extra</button>
        </div>
        {mode === 'charge' ? (<>
          <div className="grid2">
            <Field label="Charged on the till"><input className="input" inputMode="decimal" value={charged} onChange={(e) => setCharged(e.target.value)} placeholder="R 0.00" autoFocus /></Field>
            <Field label="Should have been"><input className="input" inputMode="decimal" value={correct} onChange={(e) => setCorrect(e.target.value)} placeholder="R 0.00" /></Field>
          </div>
          <details className="calc">
            <summary>Work out the correct price</summary>
            <div className="calc__row">
              <select className="input" value={water} onChange={(e) => setWater(e.target.value as Water)} aria-label="Water">
                {config.waters.map((w) => <option key={w}>{w}</option>)}
              </select>
              <select className="input" value={size} onChange={(e) => setSize(e.target.value)} aria-label="Size">
                {config.sizes.map((s) => <option key={s.size}>{s.size}</option>)}
              </select>
              <input className="input input--qty" inputMode="numeric" value={qty} onChange={(e) => setQty(e.target.value.replace(/\D/g, ''))} aria-label="Bottles" />
              <button type="button" className="btn btn--soft" disabled={suggested === null} onClick={() => suggested !== null && setCorrect((suggested / 100).toFixed(2))}>
                {suggested === null ? 'No price' : `Use ${rand(suggested)}`}
              </button>
            </div>
          </details>
          {diff !== null && diff !== 0 && (
            <p className={`result ${diff > 0 ? 'result--good' : 'result--warn'}`}>
              {diff > 0 ? <>Overcharged: <strong>{rand(diff)} credit</strong> for next time</> : <>Undercharged: <strong>owes {rand(-diff)}</strong></>}
            </p>
          )}
          <Field label="RoboTill receipt no."><input className="input" value={receipt} onChange={(e) => setReceipt(e.target.value)} maxLength={40} /></Field>
          <Field label="What was wrong"><input className="input" value={reason} onChange={(e) => setReason(e.target.value)} maxLength={300} placeholder="Charged alkaline, was re-mineralised" /></Field>
        </>) : (<>
          <Field label="How much more they paid"><input className="input" inputMode="decimal" value={extra} onChange={(e) => { setExtra(e.target.value); fresh(); }} placeholder="R 0.00" autoFocus /></Field>
          <PaymentFields method={method} setMethod={(m) => { setMethod(m); fresh(); }} reference={reference} setReference={(r) => { setReference(r); fresh(); }}
            proofName={proofName} setProof={(d, n) => { setProofData(d); setProofName(n); fresh(); }} needProof onError={setError} />
          <div className="field">
            <span className="field__label">What to do with it</span>
            <div className="chips" role="radiogroup" aria-label="What to do with it">
              <button type="button" role="radio" aria-checked={outcome === 'credit'} className="chip" onClick={() => { setOutcome('credit'); fresh(); }}>Keep as credit for the next purchase</button>
              <button type="button" role="radio" aria-checked={outcome === 'refund'} className="chip" onClick={() => { setOutcome('refund'); fresh(); }}>Refund it</button>
            </div>
          </div>
          <Field label="Note for the next shift"><input className="input" value={extraNote} onChange={(e) => { setExtraNote(e.target.value); fresh(); }} maxLength={300} placeholder="Paid R100 too much on the card machine" /></Field>
        </>)}
        {error && <p className="form-error" role="alert">{error}</p>}
        <button type="submit" hidden />
      </form>
    </Modal>
  );
}

/** A refund due, paid back: how much, how and its reference. */
export function RefundPaid({ card, onClose, onDone }: { card: Card; onClose: () => void; onDone: Done }) {
  const toast = useToast();
  const [amount, setAmount] = useState(((card.refund ?? 0) / 100).toFixed(2));
  const [method, setMethod] = useState<Method | null>(null);
  const [reference, setReference] = useState('');
  const [proof, setProof] = useState<string | null>(null);
  const [proofName, setProofName] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const key = useRef(newKey());
  const a = toCents(amount);
  const save = async () => {
    if (busy) return;
    setError(null);
    if (a === null || a <= 0) return setError('Enter how much was refunded.');
    if (!method) return setError('Choose how it was refunded.');
    if (method !== 'cash' && reference.trim().length < 3) return setError(method === 'eft' ? 'Enter the bank reference.' : 'Enter the card refund reference.');
    setBusy(true);
    try {
      const r = await api<{ card: Card }>('POST', `/members/${card.id}/money`,
        { action: 'refund_paid', amount: a / 100, method, paymentRef: method === 'cash' ? undefined : reference.trim(), proof: proof ?? undefined }, { key: key.current });
      toast(`${rand(a)} refunded to ${card.name}`);
      onDone(r.card);
      onClose();
    } catch (e) { setError(messageOf(e)); } finally { setBusy(false); }
  };
  return (
    <Modal title="Refunded" onClose={onClose} footer={<><button className="btn btn--ghost" onClick={onClose}>Cancel</button><Busy busy={busy} onClick={save}>Save</Busy></>}>
      <form className="stack" onSubmit={(e) => { e.preventDefault(); void save(); }}>
        <p className="result result--warn">Refund due: <strong>{rand(card.refund ?? 0)}</strong></p>
        <Field label="Refunded"><input className="input" inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} /></Field>
        <PaymentFields method={method} setMethod={setMethod} reference={reference} setReference={setReference}
          proofName={proofName} setProof={(d, n) => { setProof(d); setProofName(n); }} needProof={false} onError={setError} />
        {error && <p className="form-error" role="alert">{error}</p>}
        <button type="submit" hidden />
      </form>
    </Modal>
  );
}

/** Credit the customer holds, refunded instead of used. */
export function RefundCredit({ card, onClose, onDone }: { card: Card; onClose: () => void; onDone: Done }) {
  const toast = useToast();
  const [amount, setAmount] = useState((card.credit / 100).toFixed(2));
  const [why, setWhy] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const key = useRef(newKey());
  const a = toCents(amount);
  const save = async () => {
    if (busy) return;
    setError(null);
    if (a === null || a <= 0) return setError('Enter how much of the credit to refund.');
    if (why.trim().length < 3) return setError('Say why it is refunded.');
    setBusy(true);
    try {
      const r = await api<{ card: Card }>('POST', `/members/${card.id}/money`, { action: 'credit_refund', amount: a / 100, note: why.trim() }, { key: key.current });
      toast(`${rand(a)} of ${card.name}'s credit to refund`);
      onDone(r.card);
      onClose();
    } catch (e) { setError(messageOf(e)); } finally { setBusy(false); }
  };
  return (
    <Modal title="Refund credit" onClose={onClose} footer={<><button className="btn btn--ghost" onClick={onClose}>Cancel</button><Busy busy={busy} onClick={save}>Move to refund</Busy></>}>
      <form className="stack" onSubmit={(e) => { e.preventDefault(); void save(); }}>
        <Field label="Credit to refund"><input className="input" inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} /></Field>
        <Field label="Why"><input className="input" value={why} onChange={(e) => setWhy(e.target.value)} maxLength={300} placeholder="The customer asked for the money back" /></Field>
        {error && <p className="form-error" role="alert">{error}</p>}
        <button type="submit" hidden />
      </form>
    </Modal>
  );
}

export function UseCredit({ card, onClose, onDone }: { card: Card; onClose: () => void; onDone: Done }) {
  return <PayDialog card={card} kind="apply" onClose={onClose} onDone={onDone} />;
}
export function OwesPaid({ card, onClose, onDone }: { card: Card; onClose: () => void; onDone: Done }) {
  return <PayDialog card={card} kind="pay" onClose={onClose} onDone={onDone} />;
}

function PayDialog({ card, kind, onClose, onDone }: { card: Card; kind: 'apply' | 'pay'; onClose: () => void; onDone: Done }) {
  const toast = useToast();
  const max = kind === 'apply' ? card.credit : card.owed;
  const [amount, setAmount] = useState((max / 100).toFixed(2));
  const [receipt, setReceipt] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const key = useRef(newKey());
  const cents = toCents(amount);
  const left = cents === null ? null : max - cents;

  const save = async () => {
    if (busy) return;
    setError(null);
    if (cents === null || cents <= 0) return setError('Enter the amount.');
    if (cents > max) return setError(`Up to ${rand(max)}.`);
    if (!receipt.trim()) return setError('Enter the RoboTill receipt number.');
    setBusy(true);
    try {
      const r = await api<{ card: Card }>('POST', `/members/${card.id}/money`, { action: kind, amount: cents / 100, receipt: receipt.trim() }, { key: key.current });
      toast(kind === 'apply' ? `${rand(cents)} credit used` : `${rand(cents)} paid`);
      onDone(r.card);
      onClose();
    } catch (e) {
      setError(messageOf(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal title={kind === 'apply' ? 'Use credit' : 'Owed amount paid'} onClose={onClose}
      footer={<><button className="btn btn--ghost" onClick={onClose}>Cancel</button><Busy busy={busy} onClick={save}>{kind === 'apply' ? 'Use credit' : 'Save payment'}</Busy></>}>
      <form className="stack" onSubmit={(e) => { e.preventDefault(); void save(); }}>
        <p className="muted-line">{kind === 'apply' ? 'Credit' : 'Owed'}: <strong>{rand(max)}</strong></p>
        <Field label={kind === 'apply' ? 'Amount to use' : 'Amount paid'}>
          <input className="input input--big" inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} autoFocus onFocus={(e) => e.target.select()} />
        </Field>
        {kind === 'apply' && cents !== null && cents > 0 && cents <= max && (
          <p className="result result--info">Give <strong>{rand(cents)} discount</strong> on RoboTill<ArrowRight size={14} aria-hidden="true" />{left! > 0 ? ` ${rand(left!)} stays on the card` : ' nothing left over'}</p>
        )}
        <Field label="RoboTill receipt no."><input className="input" value={receipt} onChange={(e) => setReceipt(e.target.value)} maxLength={40} /></Field>
        {error && <p className="form-error" role="alert">{error}</p>}
        <button type="submit" hidden />
      </form>
    </Modal>
  );
}

/** The customer's money, as in the approved design: the credit balance with Use credit, what they owe (only when they
    do), and Add credit. With no customer chosen yet the card holds its place. */
export function MoneyPanel({ card, config, onCard, addHere = true }: { card: Card | null; config: Config; onCard: Done; addHere?: boolean }) {
  const [open, setOpen] = useState<'fix' | 'use' | 'paid' | 'refunded' | 'refundCredit' | null>(null);
  return (
    <section className="panel money" aria-label="Customer credit">
      <div className="money__row money__row--credit">
        <span className="money__icon" aria-hidden="true"><Wallet size={22} /></span>
        <div className="money__main"><p className="money__label">Customer Credit Balance</p><p className="money__value">{rand(card?.credit ?? 0)}</p></div>
        <button className="btn btn--outline-good" disabled={!card || card.credit <= 0} onClick={() => setOpen('use')}><ArrowLeftRight size={17} aria-hidden="true" /> Use credit</button>
      </div>
      {card && card.credit > 0 && <button className="btn btn--link btn--small money__refund-credit" onClick={() => setOpen('refundCredit')}><Undo2 size={14} aria-hidden="true" /> Refund credit</button>}
      {card && (card.refund ?? 0) > 0 && (
        <div className="money__row money__row--owed" data-testid="refund-due">
          <div className="money__main"><p className="money__label">Refund due</p><p className="money__value">{rand(card.refund)}</p></div>
          <button className="btn btn--soft" onClick={() => setOpen('refunded')}>Refunded</button>
        </div>
      )}
      {card && card.owed > 0 && (
        <div className="money__row money__row--owed">
          <div className="money__main"><p className="money__label">Owes</p><p className="money__value">{rand(card.owed)}</p></div>
          <button className="btn btn--soft" onClick={() => setOpen('paid')}>Paid</button>
        </div>
      )}
      {card && addHere && <button className="btn btn--soft btn--small money__fix" onClick={() => setOpen('fix')}><CirclePlus size={16} aria-hidden="true" /> Add credit</button>}
      {card && open === 'fix' && <FixCharge card={card} config={config} onClose={() => setOpen(null)} onDone={onCard} />}
      {card && open === 'use' && <UseCredit card={card} onClose={() => setOpen(null)} onDone={onCard} />}
      {card && open === 'paid' && <OwesPaid card={card} onClose={() => setOpen(null)} onDone={onCard} />}
      {card && open === 'refunded' && <RefundPaid card={card} onClose={() => setOpen(null)} onDone={onCard} />}
      {card && open === 'refundCredit' && <RefundCredit card={card} onClose={() => setOpen(null)} onDone={onCard} />}
    </section>
  );
}

export function useOnce() {
  return useMemo(() => newKey(), []);
}
