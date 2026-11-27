import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { Gift } from 'lucide-react';
import { api, messageOf } from '../lib/api';
import { ago, rand } from '../lib/format';
import type { ListItem } from '../lib/types';
import { useToast } from './ui';

/* One customer list, used by Customers (recent, rewards ready, win-back) and Credit (credit, owes): the same rows, read
   from the same server list, so a customer reads the same wherever they are listed. */

export type MemberListKind = 'recent' | 'rewards' | 'credit' | 'owed' | 'refund' | 'winback';
export interface MemberTotals { cents: number; customers: number }

export function useMemberList(list: MemberListKind | null) {
  const toast = useToast();
  const [items, setItems] = useState<ListItem[] | null>(null);
  const [more, setMore] = useState(false);
  const [totals, setTotals] = useState<MemberTotals | null>(null);
  const seq = useRef(0);
  const load = useCallback(async (offset = 0) => {
    if (!list) return;
    const mine = ++seq.current;
    try {
      const r = await api<{ items: ListItem[]; more: boolean; totals?: MemberTotals }>('GET', `/members?list=${list}&offset=${offset}`);
      if (mine !== seq.current) return; /* another list was chosen since: its answer wins */
      setItems((xs) => (offset ? [...(xs ?? []), ...r.items] : r.items));
      setMore(r.more);
      if (r.totals) setTotals(r.totals);
    } catch (e) {
      if (mine !== seq.current) return;
      toast(messageOf(e), 'bad');
      setItems([]);
    }
  }, [list, toast]);
  useEffect(() => { setItems(null); setTotals(null); setMore(false); void load(0); }, [load]);
  return { items, setItems, more, totals, loadMore: () => void load(items?.length ?? 0) };
}

/** Two letters for a customer's circle: first and last name, or the first two letters of one name. */
export function initials(name: string) {
  const all = name.trim().split(/\s+/).filter(Boolean);
  const words = all.filter((x) => /^\p{L}/u.test(x)); /* name words only: never a digit from "Unit 4" */
  const w = words.length ? words : all;
  if (!w.length) return '?';
  return (w.length > 1 ? w[0]![0]! + w[w.length - 1]![0]! : w[0]!.slice(0, 2)).toUpperCase();
}

/* A customer as a card (the owner, 16 Nov: "the customer cards … look too basic, bland"): who they are, where and when
   they were last in, their stamps at a glance, and what is waiting for them. The same card in every customer list. */
export function MemberCard({ id, name, phone, branch, lastVisit, stamps, ready, credit, owed, refund = 0 }: {
  id: string; name: string; phone: string; branch: string | null; lastVisit: string | null; stamps: number; ready: number; credit: number; owed: number; refund?: number;
}) {
  const on = Math.max(0, Math.min(10, stamps));
  return (
    <a className="mcard" href={`#/customer/${id}`}>
      <span className="avatar mcard__avatar" aria-hidden="true">{initials(name)}</span>
      <span className="mcard__main">
        <strong className="mcard__name">{name}</strong>
        <span className="mcard__meta">{[phone, branch, lastVisit ? ago(lastVisit) : 'No visit yet'].filter(Boolean).join(' · ')}</span>
        <span className="mcard__stamps" role="img" aria-label={`${on} of 10 stamps`}>
          {Array.from({ length: 10 }, (_, i) => <i key={i} className={i < on ? 'is-on' : ''} />)}
          <b>{on}/10</b>
        </span>
      </span>
      {(ready > 0 || credit > 0 || owed > 0 || refund > 0) && (
        <span className="mcard__badges">
          {ready > 0 && <span className="pill pill--gift"><Gift size={12} aria-hidden="true" />{ready} ready</span>}
          {credit > 0 && <span className="pill pill--credit">Credit {rand(credit)}</span>}
          {owed > 0 && <span className="pill pill--warn">Owes {rand(owed)}</span>}
          {refund > 0 && <span className="pill pill--warn">Refund due {rand(refund)}</span>}
        </span>
      )}
    </a>
  );
}

export function MemberRows({ items, actions }: { items: ListItem[]; list?: MemberListKind; actions?: (c: ListItem) => ReactNode }) {
  return (
    <ul className="mcards">
      {items.map((c) => (
        <li key={c.id} className="mcards__item">
          <MemberCard id={c.id} name={c.name} phone={c.phoneDisplay} branch={c.lastBranch} lastVisit={c.lastVisit} stamps={c.stamps} ready={c.ready} credit={c.credit} owed={c.owed} refund={c.refund ?? 0} />
          {actions?.(c)}
        </li>
      ))}
    </ul>
  );
}
