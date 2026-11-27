import { useEffect, useRef, useState } from 'react';
import { MessageCircle, Search, UserPlus } from 'lucide-react';
import { api, messageOf } from '../lib/api';
import { firstName } from '../lib/format';
import type { ListItem, Me, SearchHit } from '../lib/types';
import { MemberCard, MemberRows, useMemberList } from '../components/MemberList';
import { Empty, Spinner, useToast } from '../components/ui';

/* Credit and Owes moved to their own menu item, Credit (the owner, 12 November); the rest stay here. */
type List = 'recent' | 'rewards' | 'winback' | 'duplicates';
const TABS: { id: List; label: string; manage?: boolean }[] = [
  { id: 'recent', label: 'Recent' },
  { id: 'rewards', label: 'Rewards ready' },
  { id: 'winback', label: 'Win-back' },
  { id: 'duplicates', label: 'Possible duplicates', manage: true }
];

export function Customers({ me, list }: { me: Me; list: List }) {
  const toast = useToast();
  const { items, setItems, more, loadMore } = useMemberList(list === 'duplicates' ? null : list);
  const [dups, setDups] = useState<{ name: string; cards: { id: string; name: string; phoneDisplay: string }[] }[] | null>(null);
  const [q, setQ] = useState('');
  const [hits, setHits] = useState<SearchHit[] | null>(null);
  const [hitsMore, setHitsMore] = useState(false);
  const [hitsFailed, setHitsFailed] = useState(false);

  const dupSeq = useRef(0);
  useEffect(() => {
    if (list !== 'duplicates') return;
    const mine = ++dupSeq.current;
    setDups(null);
    api<{ groups: NonNullable<typeof dups> }>('GET', '/duplicates')
      .then((r) => { if (mine === dupSeq.current) setDups(r.groups); })
      .catch((e) => { if (mine === dupSeq.current) { toast(messageOf(e), 'bad'); setDups([]); } });
  }, [list, toast]);

  useEffect(() => {
    /* rows only for what is typed now: cleared on a failed search, which says so (the eighth review) */
    setHitsFailed(false);
    if (!q.trim()) { setHits(null); setHitsMore(false); return; }
    const ctl = new AbortController();
    const t = setTimeout(() => {
      api<{ results: SearchHit[]; more: boolean }>('POST', '/members/search', { q: q.trim() }, { signal: ctl.signal })
        .then((r) => { if (!r || !Array.isArray(r.results)) throw new Error('unreadable'); setHits(r.results); setHitsMore(!!r.more); setHitsFailed(false); })
        .catch((e) => { if ((e as Error).name !== 'AbortError') { setHits([]); setHitsMore(false); setHitsFailed(true); } });
    }, 160);
    return () => { clearTimeout(t); ctl.abort(); };
  }, [q]);

  const message = async (c: ListItem) => {
    const text = `Hi ${firstName(c.name)}, it's Puriflow. You have ${c.stamps} stamp${c.stamps === 1 ? '' : 's'} on your Puriflow Rewards card, ${c.next.remaining} more for ${c.next.short.toLowerCase()}. We'd love to see you again. Reply STOP to stop these messages.`;
    window.open(`https://wa.me/${c.phone.replace(/\D/g, '')}?text=${encodeURIComponent(text)}`, '_blank', 'noopener');
    try {
      await api('POST', `/members/${c.id}/contacted`, {});
      setItems((xs) => xs?.filter((x) => x.id !== c.id) ?? null);
    } catch (e) { toast(messageOf(e), 'bad'); }
  };
  const optOut = async (c: ListItem) => {
    try {
      await api('POST', `/members/${c.id}/opt-out`, { optOut: true });
      setItems((xs) => xs?.filter((x) => x.id !== c.id) ?? null);
      toast(`${c.name} will not be messaged`);
    } catch (e) { toast(messageOf(e), 'bad'); }
  };

  return (
    <div className="page">
      <div className="page__head">
        <h1>Customers</h1>
        <div className="page__tools">
          <div className="search search--small">
            <Search className="search__icon" size={18} aria-hidden="true" />
            <input className="search__input" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Name or number" aria-label="Find a customer" />
          </div>
          <a className="btn btn--primary" href="#/counter/new"><UserPlus size={18} aria-hidden="true" /> Add customer</a>
        </div>
      </div>
      {hits ? (
        <>
          {hits.length === 0 && <Empty title={hitsFailed ? 'Search failed' : 'No match'} />}
          <ul className="mcards">
            {hits.map((h) => (
              <li key={h.id} className="mcards__item">
                <MemberCard id={h.id} name={h.name} phone={h.phoneMasked} branch={h.branch} lastVisit={h.lastVisit} stamps={h.stamps} ready={h.ready} credit={h.credit} owed={0} />
              </li>
            ))}
          </ul>
          {hitsMore && <p className="quiet list__more">More match: type more of the name or number</p>}
        </>
      ) : (
        <>
          <div className="tabs" role="tablist">
            {TABS.filter((t) => !t.manage || me.can.manage).map((t) => (
              <a key={t.id} role="tab" aria-selected={list === t.id} className="tab" href={`#/customers/${t.id}`}>{t.label}</a>
            ))}
          </div>
          {list === 'duplicates' ? (
            !dups ? <Spinner /> : dups.length === 0 ? <Empty title="No possible duplicates" /> : (
              <ul className="list">
                {dups.map((g) => (
                  <li key={g.name} className="list__group">
                    <p className="list__groupname">{g.name}</p>
                    {g.cards.map((c) => <a key={c.id} className="list__row" href={`#/customer/${c.id}`}><span className="list__main"><strong>{c.name}</strong><span>{c.phoneDisplay}</span></span></a>)}
                  </li>
                ))}
              </ul>
            )
          ) : !items ? <Spinner /> : items.length === 0 ? <Empty title={list === 'winback' ? 'Nobody to win back' : 'Nobody here'} /> : (
            <MemberRows items={items} list={list} actions={list === 'winback' ? (c) => (
              <span className="list__actions">
                <button className="btn btn--good btn--small" onClick={() => void message(c)}><MessageCircle size={16} aria-hidden="true" /> WhatsApp</button>
                <button className="btn btn--ghost btn--small" onClick={() => void optOut(c)}>Opted out</button>
              </span>
            ) : undefined} />
          )}
          {more && list !== 'duplicates' && <button className="btn btn--ghost" onClick={loadMore}>Show more</button>}
        </>
      )}
    </div>
  );
}
