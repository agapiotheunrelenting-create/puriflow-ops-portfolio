import { useEffect, useId, useRef, useState } from 'react';
import { BadgePercent, Check, Gift, Snowflake } from 'lucide-react';
import type { Card } from '../lib/types';
import { CARD_SIZE } from '../lib/rules';

/* The loyalty card: "Loyalty Rewards", the customer's ten stamps, the count and the next reward, with a dispenser
   bottle that fills as the stamps come in. A stamp is a clean round mark (the owner, 12 November: the drops with a %
   drawn over them did not look neat): its number until collected, a tick once collected; the 4th, 7th and 10th wear a
   gold ring with one small sign of their reward, gold when reached. A new stamp pops in (still for reduced motion). */

const MARKS: Record<number, { icon: typeof Gift; label: string }> = {
  4: { icon: Snowflake, label: '20% off ice' },
  7: { icon: BadgePercent, label: '20% off alkaline or 10% off re-mineralised' },
  10: { icon: Gift, label: 'Free refill' }
};

export function FillCard({ card, christmas = false }: { card: Card | null; christmas?: boolean }) {
  const onCard = card?.stamps.onCard ?? 0;
  const total = card?.stamps.total ?? 0;
  const next = card?.stamps.next ?? { at: 4, short: '20% off ice', remaining: 4 };
  const [shown, setShown] = useState(onCard);
  const [fresh, setFresh] = useState<number[]>([]);
  const prevTotal = useRef(total);
  const prevId = useRef(card?.id ?? null);
  useEffect(() => {
    if (prevId.current !== (card?.id ?? null)) {
      prevId.current = card?.id ?? null; prevTotal.current = total; setShown(onCard); setFresh([]);
      return;
    }
    const gained = total - prevTotal.current;
    prevTotal.current = total;
    if (gained <= 0) { setShown(onCard); setFresh([]); return; }
    const from = onCard - gained;
    if (from < 0) {
      /* crossed into a new card: fill the old one to ten, then show the new */
      setFresh(Array.from({ length: CARD_SIZE - (from + CARD_SIZE) }, (_, i) => from + CARD_SIZE + i + 1));
      setShown(CARD_SIZE);
      const t = setTimeout(() => { setShown(onCard); setFresh(Array.from({ length: onCard }, (_, i) => i + 1)); }, 1400);
      return () => clearTimeout(t);
    }
    setFresh(Array.from({ length: gained }, (_, i) => from + i + 1));
    setShown(onCard);
  }, [card?.id, total, onCard]);

  const cardNo = card ? (shown === CARD_SIZE && onCard !== CARD_SIZE ? card.stamps.card - 1 : card.stamps.card) : 1;
  return (
    <section className={`panel loyal${card ? '' : ' loyal--empty'}`} aria-label={card ? `Loyalty card: ${shown} of 10 stamps` : 'Loyalty card'}>
      <h2 className="section-title"><Gift size={20} aria-hidden="true" /> Loyalty Rewards</h2>
      <div className="loyal__body">
        <div className="loyal__main">
          <p className="loyal__label">Customer progress</p>
          <ol className="loyal__stamps">
            {Array.from({ length: CARD_SIZE }, (_, i) => {
              const n = i + 1;
              const on = n <= shown;
              const mark = MARKS[n];
              const Icon = mark?.icon;
              return (
                <li key={n} className={`stamp${on ? ' stamp--on' : ''}${mark ? ' stamp--reward' : ''}${fresh.includes(n) ? ' stamp--fresh' : ''}`}
                  title={mark ? `${n}: ${mark.label}` : `Stamp ${n}`} style={{ animationDelay: `${Math.max(0, fresh.indexOf(n)) * 120}ms` }}>
                  {Icon ? <Icon size={15} strokeWidth={2.2} aria-hidden="true" /> : on ? <Check size={15} strokeWidth={3} aria-hidden="true" /> : <span aria-hidden="true">{n}</span>}
                  <span className="sr-only">{on ? `Stamp ${n} collected` : `Stamp ${n}`}{mark ? `, ${mark.label}` : ''}</span>
                </li>
              );
            })}
          </ol>
          <p className="loyal__count"><strong>{shown} / 10</strong> Stamps{card && card.stamps.card > 1 ? <em> · card {cardNo}</em> : null}</p>
        </div>
        <div className="loyal__art">
          <Bottle level={shown / CARD_SIZE} />
          {christmas && <img className="loyal__bow" src="/season/red-bow.webp" alt="" aria-hidden="true" />}
        </div>
      </div>
      <p className="loyal__next">
        <Gift size={17} aria-hidden="true" />
        <span>Next reward: <strong>{next.short}</strong> at {next.at === 10 ? 10 : next.at} stamps{card ? ` · ${next.remaining === 1 ? '1 more' : `${next.remaining} more`}` : ''}</span>
      </p>
      {card && total > 0 && <p className="loyal__life">{total} stamps since joining</p>}
    </section>
  );
}

/* An 18.9-litre dispenser bottle, its water at the card's level, the surface gently moving. */
function Bottle({ level }: { level: number }) {
  const uid = useId().replace(/[^a-zA-Z0-9_-]/g, '');
  const top = 34;
  const bottom = 128;
  const y = bottom - (bottom - top) * Math.max(0, Math.min(1, level));
  return (
    <svg className="bottle" viewBox="0 0 80 136" role="img" aria-label={`${Math.round(level * 100)}% full`}>
      <defs>
        <clipPath id={`bc${uid}`}>
          <path d="M30 4h20v10c0 3 2 5 6 7c10 5 16 10 16 22v76c0 7-5 12-12 12H20c-7 0-12-5-12-12V43c0-12 6-17 16-22c4-2 6-4 6-7Z" />
        </clipPath>
        <linearGradient id={`bw${uid}`} x1="0" x2="0" y1="0" y2="1">
          <stop offset="0" stopColor="#7fe3ff" />
          <stop offset="1" stopColor="#1590d6" />
        </linearGradient>
      </defs>
      <path className="bottle__glass" d="M30 4h20v10c0 3 2 5 6 7c10 5 16 10 16 22v76c0 7-5 12-12 12H20c-7 0-12-5-12-12V43c0-12 6-17 16-22c4-2 6-4 6-7Z" />
      <g clipPath={`url(#bc${uid})`}>
        <g className="bottle__water" style={{ transform: `translateY(${y}px)` }}>
          {/* A flat water line: no waves (the owner, 12 November). */}
          <rect x="-4" y="6" width="88" height="134" fill={`url(#bw${uid})`} />
          <rect x="-4" y="6" width="88" height="2" fill="#bff0ff" opacity=".7" />
        </g>
        <rect x="14" y="44" width="6" height="70" rx="3" fill="#fff" opacity=".35" />
      </g>
      {[4, 7, 10].map((m) => {
        const my = bottom - (bottom - top) * (m / CARD_SIZE);
        return <line key={m} className="bottle__mark" x1="66" x2="74" y1={my} y2={my} />;
      })}
      <path className="bottle__cap" d="M28 2h24v8H28z" />
    </svg>
  );
}
