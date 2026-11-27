import { useEffect, useState } from 'react';
import { Droplet, Droplets, Minus, Plus, X } from 'lucide-react';
import type { Water } from '../lib/types';

/* The refill's lines (the owner, 14 November 2026: "click water types and quantities"; both waters in one visit;
   presets 1, 2, 3, 4, 5, 6, 8, 10 plus a checked Custom; refill sizes from 5 L). Every line, the first and each one
   added, is the same tapped line: its water, its size chips and its bottles (preset, − / + or typed "Other"), so what
   is lit is what is saved, on a phone as on the till (the owner, 21 November 2026: "restore the original quick-selection
   layout … for every added line"; the drop-down rows of 15 November are gone). Used by the counter and by the
   dashboard's quick refill alike. */

export const QUICK = [1, 2, 3, 4, 5, 6, 8, 10];
export const MAX_BOTTLES = 1000;
export const MAX_LINES = 4;
export interface Line { water: Water; size: string; qty: number }

export const waterName = (w: Water) => (w === 'Alkaline' ? 'Alkaline Water' : 'Re-mineralised Water');
export const WaterIcon = ({ water, size = 20 }: { water: Water; size?: number }) =>
  water === 'Alkaline' ? <Droplets size={size} aria-hidden="true" /> : <Droplet size={size} aria-hidden="true" />;

export function RefillLines({ lines, sizes, onChange, autoFocusQty = false }: {
  lines: Line[]; sizes: string[]; onChange: (lines: Line[]) => void; autoFocusQty?: boolean;
}) {
  const set = (i: number, patch: Partial<Line>) => onChange(lines.map((l, j) => (j === i ? { ...l, ...patch } : l)));
  const phone = usePhone();
  return (
    <div className="lines">
      {lines.map((l, i) => (
        <fieldset key={i} className={`line${i > 0 ? ' line--added' : ''}`} aria-label={`Refill ${i + 1}`}>
          {i > 0 && (
            <div className="line__head">
              <span className="line__title">Refill {i + 1}</span>
              <button type="button" className="icon-btn" aria-label={`Remove refill ${i + 1}`} onClick={() => onChange(lines.filter((_, j) => j !== i))}><X size={18} /></button>
            </div>
          )}
          <div className="water-options" role="radiogroup" aria-label={`Water, refill ${i + 1}`}>
            {(['Re-mineralised', 'Alkaline'] as Water[]).map((w) => (
              <button key={w} type="button" role="radio" aria-checked={l.water === w} aria-label={waterName(w)} className={`water water--${w === 'Alkaline' ? 'alk' : 'min'}`} onClick={() => set(i, { water: w })}>
                <WaterIcon water={w} /><span>{phone ? waterName(w).replace(' Water', '') : waterName(w)}</span>
              </button>
            ))}
          </div>
          <div className="chips" role="radiogroup" aria-label={`Bottle size, refill ${i + 1}`}>
            {sizes.map((s) => <button key={s} type="button" role="radio" aria-checked={l.size === s} className="chip" onClick={() => set(i, { size: s })}>{s}</button>)}
          </div>
          <Quantity value={l.qty} onChange={(qty) => set(i, { qty })} label={`Bottles, refill ${i + 1}`} autoFocus={autoFocusQty && i > 0 && i === lines.length - 1} />
        </fieldset>
      ))}
      {lines.length < MAX_LINES && (
        <button type="button" className="btn btn--ghost btn--small line__add"
          onClick={() => onChange([...lines, { water: lines[lines.length - 1]!.water, size: lines[lines.length - 1]!.size, qty: 1 }])}>
          {/* The owner, 23 Nov: "Add additional refill not alkaline": another line of the same water and size, changed on
              the line itself if it is the other water. */}
          <Plus size={16} aria-hidden="true" /> Add additional refill
        </button>
      )}
    </div>
  );
}

/** A phone-width screen (the same 560 px the layout uses), followed as the window changes: shorter water labels. */
function usePhone() {
  const q = '(max-width: 560px)';
  const [phone, setPhone] = useState(() => typeof window !== 'undefined' && window.matchMedia(q).matches);
  useEffect(() => {
    const mq = window.matchMedia(q);
    const f = () => setPhone(mq.matches);
    mq.addEventListener('change', f);
    return () => mq.removeEventListener('change', f);
  }, []);
  return phone;
}

/** One number of bottles: presets, − / +, or typed. */
export function Quantity({ value, onChange, label, autoFocus = false }: { value: number; onChange: (n: number) => void; label: string; autoFocus?: boolean }) {
  const preset = QUICK.includes(value);
  const [typing, setTyping] = useState<string | null>(null);
  /* A preset or − / + chosen elsewhere replaces what was being typed. */
  useEffect(() => { if (typing !== null && Number(typing) !== value) setTyping(null); }, [value]); // eslint-disable-line react-hooks/exhaustive-deps
  const clamp = (n: number) => Math.max(1, Math.min(MAX_BOTTLES, n));
  return (
    <div className="qty-row">
      <div className="qtys" role="radiogroup" aria-label={label}>
        {QUICK.map((n) => <button key={n} type="button" role="radio" aria-checked={value === n} className="qty" onClick={() => { setTyping(null); onChange(n); }}>{n}</button>)}
      </div>
      <div className="stepper" role="group" aria-label={`${label}: fewer or more`}>
        <button type="button" className="stepper__btn" aria-label="One fewer" disabled={value <= 1} onClick={() => { setTyping(null); onChange(clamp(value - 1)); }}><Minus size={18} /></button>
        <input className={`stepper__value${!preset ? ' is-on' : ''}`} inputMode="numeric" aria-label={`${label}, other number`} autoFocus={autoFocus}
          value={typing ?? String(value)} placeholder="Other"
          onFocus={(e) => e.target.select()}
          onChange={(e) => {
            const v = e.target.value.replace(/\D/g, '').slice(0, 4);
            setTyping(v);
            if (v && Number(v) >= 1) onChange(clamp(Number(v)));
          }}
          onBlur={() => setTyping(null)} />
        <button type="button" className="stepper__btn" aria-label="One more" disabled={value >= MAX_BOTTLES} onClick={() => { setTyping(null); onChange(clamp(value + 1)); }}><Plus size={18} /></button>
      </div>
    </div>
  );
}
