import { useRef, useState } from 'react';
import { Check, Flag, Send, StickyNote } from 'lucide-react';
import { api, messageOf, newKey } from '../lib/api';
import { when } from '../lib/format';
import type { Card, Config, MemberDetail } from '../lib/types';
import { Busy, Field, Modal, useToast } from './ui';

/* Notes and flags on a customer, putting a good number on a card that has none, and sending a customer to Ops as a
   lead (interested in an RO system, branded water…) or a follow-up (we owe them a dispenser). */

export function FlagsBanner({ card, onCard }: { card: Card; onCard: (c: Card) => void }) {
  const toast = useToast();
  const keys = useRef(new Map<string, string>()); /* one key per flag: a retry is answered, not refused */
  if (!card.flags?.length) return null;
  const done = async (id: string) => {
    if (!keys.current.has(id)) keys.current.set(id, newKey());
    try { onCard((await api<{ card: Card }>('POST', `/notes/${id}/done`, {}, { key: keys.current.get(id) })).card); }
    catch (e) { toast(messageOf(e), 'bad'); }
  };
  return (
    <div className="flags" role="note">
      {card.flags.map((f) => (
        <div key={f.id} className="flags__row">
          <Flag size={16} aria-hidden="true" />
          <span>{f.text}<em> · {f.by}, {when(f.at)}</em></span>
          {f.topic !== 'number' && card.status === 'active' && <button className="btn btn--link btn--small" onClick={() => void done(f.id)}><Check size={14} aria-hidden="true" /> Done</button>}
        </div>
      ))}
    </div>
  );
}

/** A card whose number could not be read: the right number, typed at the counter. */
export function NumberFix({ card, onCard }: { card: Card; onCard: (c: Card) => void }) {
  const toast = useToast();
  const [phone, setPhone] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const key = useRef(newKey());
  if (!card.numberToCheck) return null;
  const save = async () => {
    if (busy) return;
    setError(null);
    if (!phone.trim()) return setError('Type the number.');
    setBusy(true);
    try { onCard((await api<{ card: Card }>('PATCH', `/members/${card.id}`, { phone }, { key: key.current })).card); toast('Number saved'); }
    catch (e) { setError(messageOf(e)); } finally { setBusy(false); }
  };
  return (
    <form className="numfix" onSubmit={(e) => { e.preventDefault(); void save(); }}>
      <span className="numfix__label">Number to check{card.phoneDisplay ? `: ${card.phoneDisplay}` : ''}</span>
      <div className="numfix__row">
        <input className="input" inputMode="tel" value={phone} onChange={(e) => setPhone(e.target.value)} placeholder="082 555 1234" aria-label="The right number" />
        <Busy busy={busy} type="submit" className="btn btn--soft">Save</Busy>
      </div>
      {error && <p className="form-error" role="alert">{error}</p>}
    </form>
  );
}

export function NoteDialog({ card, onClose, onCard }: { card: Card; onClose: () => void; onCard: (c: Card) => void }) {
  const [text, setText] = useState('');
  const [flagged, setFlagged] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const key = useRef(newKey());
  const save = async () => {
    if (busy) return;
    if (text.trim().length < 2) return setError('Write the note.');
    setBusy(true);
    try { onCard((await api<{ card: Card }>('POST', `/members/${card.id}/notes`, { text: text.trim(), flagged }, { key: key.current })).card); onClose(); }
    catch (e) { setError(messageOf(e)); /* the same key on a retry: a lost reply is answered, never saved twice */ } finally { setBusy(false); }
  };
  return (
    <Modal title={`Note on ${card.name}`} onClose={onClose} footer={<><button className="btn btn--ghost" onClick={onClose}>Cancel</button><Busy busy={busy} onClick={save}>Save</Busy></>}>
      <form className="stack" onSubmit={(e) => { e.preventDefault(); void save(); }}>
        <Field label="Note"><input className="input" value={text} onChange={(e) => setText(e.target.value)} maxLength={500} placeholder="We owe her a 20L bottle" autoFocus /></Field>
        <label className="check"><input type="checkbox" checked={flagged} onChange={(e) => setFlagged(e.target.checked)} /> Show at the counter until done</label>
        {error && <p className="form-error" role="alert">{error}</p>}
        <button type="submit" hidden />
      </form>
    </Modal>
  );
}

export function SendToOps({ card, config, onClose, onSent }: { card: Card; config: Config; onClose: () => void; onSent: () => void }) {
  const toast = useToast();
  const [kind, setKind] = useState<'lead' | 'follow_up'>('lead');
  const [topic, setTopic] = useState('ro');
  const [note, setNote] = useState('');
  const [email, setEmail] = useState('');
  const [address, setAddress] = useState('');
  const [days, setDays] = useState(1);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);
  const key = useRef(newKey());
  /* A changed enquiry is a new request (a new key); the same one sent again keeps its key, so Ops gets it once. */
  const changed = <T,>(set: (v: T) => void) => (v: T) => { set(v); key.current = newKey(); setFailed(false); };
  const topics = config.opsTopics[kind];
  const save = async () => {
    if (busy) return;
    setError(null);
    if (kind === 'follow_up' && note.trim().length < 3) return setError('Say what to follow up.');
    if (kind === 'lead' && email.trim() && !/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email.trim())) return setError('Check the email address.');
    setBusy(true);
    try {
      const body = { kind, topic, note: note.trim() || undefined, days, ...(kind === 'lead' ? { email: email.trim() || undefined, address: address.trim() || undefined } : {}) };
      const r = await api<{ ref: string; created: boolean }>('POST', `/members/${card.id}/to-ops`, body, { key: key.current });
      if (!r || typeof r.ref !== 'string') throw new Error('No answer from Ops. Send again.');
      /* Only once Ops has the lead (the reply carries its Ops reference). */
      toast(r.created ? `${kind === 'lead' ? 'Lead' : 'Follow-up'} ${r.ref} is in Ops` : `Already in Ops as ${r.ref}`);
      onSent();
      onClose();
    } catch (e) { setError(`Not sent. ${messageOf(e)}`); setFailed(true); /* the same key on a retry: a lost reply is answered, never sent twice */ } finally { setBusy(false); }
  };
  return (
    <Modal title="Send to Ops" onClose={onClose} footer={<><button className="btn btn--ghost" onClick={onClose}>Cancel</button><Busy busy={busy} onClick={save}><Send size={16} aria-hidden="true" /> {failed ? 'Send again' : 'Send to Ops'}</Busy></>}>
      <div className="stack">
        <div className="chips" role="radiogroup" aria-label="Lead or follow-up">
          <button role="radio" aria-checked={kind === 'lead'} className="chip" onClick={() => { setKind('lead'); setTopic('ro'); key.current = newKey(); setFailed(false); }}>Lead</button>
          <button role="radio" aria-checked={kind === 'follow_up'} className="chip" onClick={() => { setKind('follow_up'); setTopic('owed'); key.current = newKey(); setFailed(false); }}>Follow up</button>
        </div>
        {kind === 'lead' && (
          <dl className="lead-who" aria-label="Customer">
            <div><dt>Name</dt><dd>{card.name}</dd></div>
            <div><dt>Mobile</dt><dd>{card.phoneDisplay || '—'}</dd></div>
          </dl>
        )}
        <div className="field">
          <span className="field__label">{kind === 'lead' ? 'Interested in' : 'About'}</span>
          <div className="chips" role="radiogroup" aria-label={kind === 'lead' ? 'Interested in' : 'About'}>
            {topics.map((t) => <button key={t.id} role="radio" aria-checked={topic === t.id} className="chip chip--small" onClick={() => changed(setTopic)(t.id)}>{t.label}</button>)}
          </div>
        </div>
        <Field label={kind === 'lead' ? 'Details' : 'What to follow up'}>
          <input className="input" value={note} onChange={(e) => changed(setNote)(e.target.value)} maxLength={500} placeholder={kind === 'lead' ? 'Asked about a 5-stage for the house' : '20L dispenser owed since Tuesday'} />
        </Field>
        {kind === 'lead' && (
          <>
            <Field label="Email"><input className="input" type="email" inputMode="email" autoComplete="off" value={email} onChange={(e) => changed(setEmail)(e.target.value)} maxLength={120} /></Field>
            <Field label="Address"><input className="input" autoComplete="off" value={address} onChange={(e) => changed(setAddress)(e.target.value)} maxLength={200} /></Field>
          </>
        )}
        <div className="field">
          <span className="field__label">Office to call</span>
          <div className="chips" role="radiogroup" aria-label="When">
            {([[0, 'Today'], [1, 'Tomorrow'], [3, 'In 3 days'], [7, 'Next week']] as const).map(([d, l]) => (
              <button key={d} role="radio" aria-checked={days === d} className="chip chip--small" onClick={() => changed(setDays)(d)}>{l}</button>
            ))}
          </div>
        </div>
        {error && <p className="form-error" role="alert">{error}</p>}
      </div>
    </Modal>
  );
}

export function NotesAndOps({ m, config, onChange }: { m: MemberDetail; config: Config; onChange: () => void }) {
  const [dialog, setDialog] = useState<'note' | 'ops' | null>(null);
  return (
    <section className="panel" aria-label="Notes and Ops">
      <div className="row row--between">
        <h2 className="section-title">Notes</h2>
        <div className="row">
          {m.status !== 'erased' && <button className="btn btn--soft btn--small" onClick={() => setDialog('note')}><StickyNote size={15} aria-hidden="true" /> Add note</button>}
          {m.status === 'active' && <button className="btn btn--soft btn--small" onClick={() => setDialog('ops')}><Send size={15} aria-hidden="true" /> Send to Ops</button>}
        </div>
      </div>
      {m.ops.length > 0 && (
        <ul className="mini">
          {m.ops.map((o) => (
            <li key={o.ref}><span className={`pill ${o.state === 'open' ? 'pill--info' : 'pill--muted'}`}>{o.kind === 'lead' ? 'Lead' : 'Follow-up'} {o.ref}</span> {o.subject} <em>· {o.state === 'open' ? `due ${o.due}` : o.state}{o.stage ? ` · ${o.stage}` : ''}</em></li>
          ))}
        </ul>
      )}
      {m.notes.length === 0 && m.ops.length === 0 ? <p className="quiet">None yet.</p> : (
        <ul className="mini">
          {m.notes.map((n) => (
            <li key={n.id} className={n.open ? 'is-open' : ''}>{n.open && <Flag size={14} aria-hidden="true" />} {n.text} <em>· {n.by}, {when(n.at)}{n.doneBy ? ` · done by ${n.doneBy}` : ''}</em></li>
          ))}
        </ul>
      )}
      {dialog === 'note' && <NoteDialog card={m} onClose={() => setDialog(null)} onCard={() => onChange()} />}
      {dialog === 'ops' && <SendToOps card={m} config={config} onClose={() => setDialog(null)} onSent={onChange} />}
    </section>
  );
}
