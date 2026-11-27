import { useRef, useState } from 'react';
import { api, messageOf, newKey } from '../lib/api';
import type { Choice, Config, MemberDetail } from '../lib/types';
import { Busy, Field, Modal, useToast } from './ui';

/** Using one reward: which discount (the 7th stamp's), the RoboTill receipt if there is one. On the customer page and on
    the saved screen right after the refill that unlocked it (the owner, 22 Nov). */
export function RedeemDialog({ reward, config, onClose, onDone }: { reward: Pick<MemberDetail['rewards'][number], 'id' | 'reward' | 'title' | 'short'>; config: Config; onClose: () => void; onDone: () => void }) {
  const toast = useToast();
  const [choice, setChoice] = useState<Choice | null>(null);
  const [receipt, setReceipt] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const key = useRef(newKey());
  const needChoice = reward.reward === 'refill_choice';
  const save = async () => {
    if (busy) return;
    if (needChoice && !choice) return setError('Choose which discount.');
    setBusy(true);
    try {
      await api('POST', `/rewards/${reward.id}/redeem`, { choice, receiptRef: receipt.trim() || null }, { key: key.current });
      toast(`${reward.short} used`); onDone(); onClose();
    } catch (e) { setError(messageOf(e)); /* the same key on a retry: a lost reply is answered, never saved twice */ } finally { setBusy(false); }
  };
  return (
    <Modal title={`Use ${reward.short}`} onClose={onClose} footer={<><button className="btn btn--ghost" onClick={onClose}>Cancel</button><Busy busy={busy} onClick={save}>Use reward</Busy></>}>
      <form className="stack" onSubmit={(e) => { e.preventDefault(); void save(); }}>
        <p>{reward.title}</p>
        {needChoice && (
          <div className="chips" role="radiogroup" aria-label="Which discount">
            {(Object.keys(config.choices) as Choice[]).map((c) => <button type="button" key={c} role="radio" aria-checked={choice === c} className="chip" onClick={() => setChoice(c)}>{config.choices[c]}</button>)}
          </div>
        )}
        <Field label="RoboTill receipt no. (optional)"><input className="input" value={receipt} onChange={(e) => setReceipt(e.target.value)} maxLength={40} /></Field>
        {error && <p className="form-error" role="alert">{error}</p>}
        <button type="submit" hidden />
      </form>
    </Modal>
  );
}
