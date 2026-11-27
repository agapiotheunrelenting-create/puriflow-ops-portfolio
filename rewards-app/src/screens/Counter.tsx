import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Check, ChevronRight, Gift, History, Search, UserPen, UserPlus, X } from 'lucide-react';
import { ApiError, api, isNetwork, messageOf, newKey } from '../lib/api';
import { ago, firstName, looksLikePhone, plural, rand, time } from '../lib/format';
import { REWARD_GIVES, REWARD_LABEL, crossed, visitStamps } from '../lib/rules';
import { RefillLines, type Line } from '../components/RefillLines';
import type { Card, Choice, Config, Me, MemberDetail, RewardKind, SearchHit, VisitResult, Water } from '../lib/types';
import { FillCard } from '../components/FillCard';
import { setUnsaved } from '../lib/draft';
import { previousCustomer, rememberPrevious } from '../lib/previous';
import { MoneyPanel } from '../components/MoneyDialogs';
import { FlagsBanner, NoteDialog, NumberFix, SendToOps } from '../components/CustomerExtras';
import { Busy, Spinner, useToast } from '../components/ui';
import { BottleIcon } from '../components/Art';
import { RedeemDialog } from '../components/RedeemDialog';

/* The counter: search → select → refill → confirm → next customer.
   Keyboard: type, Enter opens the highlighted customer (or adds the typed number), focus lands on Record, Enter records.
   While the refill has focus: 1–9 and 0 (=10) set the bottles, A alkaline, M re-mineralised. Touch: the same in big
   buttons. A double press or a retry after a dropped connection saves once (the request keeps one key). */

const DEFAULT_SIZE = '18.9L Dispenser';

interface Draft { lines: Line[]; useFree: boolean; redeem: Record<string, Choice | true> }

interface Preset { lines: Line[]; touched: boolean }

export function Counter({ me, config, openId, onOpened, closed, embedded = false, christmas = false, onActivity, startNew = false, onStartedNew }: {
  me: Me; config: Config; openId: string | null; onOpened: () => void; closed: string | null; embedded?: boolean; christmas?: boolean; onActivity?: () => void;
  /* Customers → Add customer: the counter opens on the new-customer form, and the refill follows without a search. */
  startNew?: boolean; onStartedNew?: () => void;
}) {
  const toast = useToast();
  const [q, setQ] = useState('');
  /* Each answer keeps the words it answered (the seventh review, F1): only an answer to exactly what is in the box can be
     opened; while the next answer is on its way the old rows are dimmed and take no click or key. */
  const [found, setFound] = useState<{ for: string; hits: SearchHit[]; more: boolean } | null>(null);
  const [failed, setFailed] = useState<string | null>(null);
  const [retry, setRetry] = useState(0);
  const [searching, setSearching] = useState(false);
  const [hi, setHi] = useState(-1);
  const [member, setMember] = useState<MemberDetail | null>(null);
  const [loadingMember, setLoadingMember] = useState(false);
  const [adding, setAdding] = useState<{ name: string; phone: string } | null>(null);
  const [saved, setSaved] = useState<VisitResult | null>(null);
  const [prev, setPrev] = useState(previousCustomer);
  const [today, setToday] = useState<{ id: string; name: string; at: string; stamps: number; reversed: boolean }[]>([]);
  const [extra, setExtra] = useState<'note' | 'ops' | null>(null);
  const setCard = (c: Card) => setMember((m) => (m ? { ...m, ...c } : m));
  const searchBox = useRef<HTMLInputElement>(null);
  const pendingEnter = useRef(false);
  const sizes = config.sizes.map((s) => s.size);
  /* On the dashboard the water and the number can be chosen before the customer, as the approved design lays it out;
     a choice made first is kept when the customer opens (otherwise their usual is offered). */
  const [preset, setPreset] = useState<Preset>({ lines: [{ water: 'Re-mineralised', size: sizes.includes(DEFAULT_SIZE) ? DEFAULT_SIZE : sizes[0]!, qty: 1 }], touched: false });

  const loadToday = useCallback(() => {
    api<{ items: typeof today }>('GET', '/today').then((r) => setToday(r.items)).catch(() => undefined);
  }, []);
  useEffect(() => { loadToday(); }, [loadToday]);

  /* Search as they type: the newest answer wins; an older one arriving late is ignored. */
  useEffect(() => {
    /* One character is a search (the owner, 14 November: "search A, T or B"). */
    const text = q.trim();
    setFailed(null);
    if (!text) { setFound(null); setSearching(false); return; }
    const ctl = new AbortController();
    setSearching(true);
    const t = setTimeout(() => {
      api<{ results: SearchHit[]; more: boolean }>('POST', '/members/search', { q: text }, { signal: ctl.signal })
        .then((r) => {
          if (!r || !Array.isArray(r.results)) throw new Error('unreadable');
          setFound({ for: text, hits: r.results, more: !!r.more });
          setSearching(false);
          /* Highlighted by itself only when exactly one customer matches exactly (the whole name or number); anything
             broader is chosen by the person — arrows, a click or a tap — so a refill never lands on a guessed customer
             (the seventh review, F2: Enter never picks one of several). */
          const exact = r.results.filter((h) => h.exact);
          const one = exact.length === 1 && !!r.results[0]?.exact;
          setHi(one ? 0 : -1);
          if (pendingEnter.current) {
            pendingEnter.current = false;
            if (one) void open(r.results[0]!.id);
            else if (!r.results.length) setAdding(looksLikePhone(text) ? { name: '', phone: text } : { name: text, phone: '' });
          }
        })
        .catch((e) => {
          if ((e as Error).name === 'AbortError') return;
          /* A failed search leaves nothing to open (the seventh review, F1). */
          pendingEnter.current = false;
          setFound(null); setHi(-1); setFailed(text); setSearching(false);
        });
    }, 140);
    return () => { clearTimeout(t); ctl.abort(); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [q, retry]);
  const text = q.trim();
  const current = !!found && found.for === text && !searching;
  const hits = current ? found!.hits : [];
  const more = current && found!.more;
  const stale = !!found && !current;

  const openSeq = useRef(0);
  const open = useCallback(async (id: string): Promise<void> => {
    /* Only the last customer asked for is shown, whichever answer comes back first. */
    const seq = ++openSeq.current;
    setLoadingMember(true);
    setAdding(null);
    try {
      const d = await api<MemberDetail>('GET', `/members/${id}`);
      if (seq !== openSeq.current) return;
      if (d.status === 'merged' && d.mergedInto) return open(d.mergedInto);
      setMember(d);
      setSaved(null);
      setQ('');
      setFound(null);
      setHi(-1);
    } catch (e) {
      if (seq === openSeq.current) toast(messageOf(e), 'bad');
    } finally {
      if (seq === openSeq.current) setLoadingMember(false);
    }
  }, [toast]);

  /* Opened from elsewhere (a customer's page, Today's list). */
  useEffect(() => { if (openId) { void open(openId); onOpened(); } }, [openId, open, onOpened]);
  useEffect(() => { if (startNew) { setMember(null); setSaved(null); setQ(''); setAdding({ name: '', phone: '' }); onStartedNew?.(); } }, [startNew]); // eslint-disable-line react-hooks/exhaustive-deps

  const phoneTyped = looksLikePhone(q);
  const offerNew = current && (hits.length === 0 || phoneTyped);
  const options = hits.length + (offerNew ? 1 : 0);

  const startAdd = () => {
    const text = q.trim();
    setAdding(phoneTyped ? { name: '', phone: text } : { name: text, phone: '' });
  };

  const onSearchKey = (e: React.KeyboardEvent) => {
    if (e.key === 'ArrowDown') { e.preventDefault(); if (options) setHi((h) => Math.min(options - 1, h + 1)); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); if (options) setHi((h) => Math.max(0, h - 1)); }
    else if (e.key === 'Escape') { setQ(''); }
    else if (e.key === 'Enter') {
      e.preventDefault();
      go();
    }
  };
  /* Enter in the search, or the button beside it (the owner, 12 November: a button to press, not only Enter). */
  const go = () => {
    if (!text) { searchBox.current?.focus(); return; }
    if (failed === text) { setRetry((n) => n + 1); return; }
    if (!current) { pendingEnter.current = true; return; } /* answered as soon as the search is */
    if (hi >= 0 && hi < hits.length && hits[hi]) void open(hits[hi]!.id);
    else if (offerNew && (hi === hits.length || hits.length === 0)) startAdd();
    /* several match and none chosen: nothing — the person chooses */
  };
  const choosing = current && hits.length > 0 && (hi < 0 || hi > hits.length);
  const goLabel = !text ? 'Find' : failed === text ? 'Try again' : !current ? 'Find'
    : hi >= 0 && hi < hits.length ? 'Open' : offerNew && (hi === hits.length || hits.length === 0) ? 'New customer' : choosing ? 'Choose' : 'Find';

  /* The search is always on screen: the cursor goes there at once, so a key typed straight after the press is kept. */
  const next = () => {
    searchBox.current?.focus();
    setMember(null);
    setSaved(null);
    setQ('');
  };

  const showList = q.trim().length >= 1;

  return (
    <div className="counter">
      <div className="counter__main">
        <section className="panel panel--refill" aria-label="Quick refill">
          {/* The dashboard's panel wears the approved design's header; the Counter page is the counter itself, so its
              space goes to the bottle and quantity choices (all on a 1024×768 till screen without scrolling). */}
          {embedded && (
            <header className="panel__head panel__head--water">
              <span className="panel__icon" aria-hidden="true"><BottleIcon size={26} /></span>
              <h2>Quick Refill</h2>
            </header>
          )}
          <div className="search">
            <Search className="search__icon" size={20} aria-hidden="true" />
            <input ref={searchBox} className="search__input" value={q} onChange={(e) => { pendingEnter.current = false; setHi(-1); setQ(e.target.value); }} onKeyDown={onSearchKey}
              placeholder="Customer name or number" aria-label="Find a customer" autoComplete="off" spellCheck={false} autoFocus
              role="combobox" aria-expanded={showList} aria-controls="search-results" aria-activedescendant={showList && hi >= 0 && hi < options ? `opt-${hi}` : undefined} />
            {searching && <Spinner label="Searching" />}
            {q && !searching && <button className="icon-btn search__clear" onClick={() => { setQ(''); searchBox.current?.focus(); }} aria-label="Clear"><X size={18} /></button>}
            <button type="button" className="btn btn--primary search__go" onClick={go} disabled={goLabel === 'Choose'}>
              {goLabel === 'New customer' ? <UserPlus size={18} aria-hidden="true" /> : <Search size={18} aria-hidden="true" />}{goLabel}
            </button>
          </div>
          {showList && (
            <ul className={`results${stale ? ' is-stale' : ''}`} id="search-results" role="listbox" aria-label="Customers found" aria-busy={stale}>
              {(current ? hits : stale ? found!.hits : []).map((h, i) => (
                <li key={h.id} id={`opt-${i}`} role="option" aria-selected={current && i === hi} aria-disabled={stale} className={`result-row${current && i === hi ? ' is-hi' : ''}`}
                  onMouseMove={() => { if (current && hi !== i) setHi(i); }} onMouseDown={(e) => { e.preventDefault(); if (current) void open(h.id); }} title={h.phoneDisplay}>
                  <span className="result-row__name">{h.name}</span>
                  <span className="result-row__phone">{h.phoneMasked} · {h.branch}{h.lastVisit ? ` · ${ago(h.lastVisit).toLowerCase()}` : ''}</span>
                  <span className="result-row__meta">{h.stamps}/10{h.ready ? <span className="pill pill--gift"><Gift size={12} aria-hidden="true" />{h.ready}</span> : null}{h.credit ? <span className="pill pill--credit">{rand(h.credit)}</span> : null}</span>
                </li>
              ))}
              {more && <li className="result-row result-row--none">More match: type more of the name or number</li>}
              {offerNew && (
                <li id={`opt-${hits.length}`} role="option" aria-selected={hi === hits.length} className={`result-row result-row--new${hi === hits.length ? ' is-hi' : ''}`}
                  onMouseMove={() => { if (hi !== hits.length) setHi(hits.length); }} onMouseDown={(e) => { e.preventDefault(); startAdd(); }}>
                  <UserPlus size={18} aria-hidden="true" /><span>New customer{q.trim() ? `: ${q.trim()}` : ''}</span>
                </li>
              )}
              {current && !hits.length && !offerNew && <li className="result-row result-row--none">No match</li>}
              {failed === text && <li className="result-row result-row--none" role="alert">Search failed</li>}
            </ul>
          )}
          {prev && !member && !adding && !showList && !loadingMember && (
            <a className="prev-link" href={`#/customer/${prev.id}`}><History size={16} aria-hidden="true" /> Previous: <strong>{prev.name}</strong><ChevronRight size={16} aria-hidden="true" /></a>
          )}
          {adding && <AddCustomer initial={adding} onCancel={() => { setAdding(null); searchBox.current?.focus(); }} onOpen={open} />}
          {loadingMember && <div className="loading-line"><Spinner /> Opening…</div>}
          {member && !loadingMember && !adding && !showList && (
            <Composer key={member.id + (saved?.visitId ?? '')} member={member} config={config} sizes={sizes} closed={closed} preset={preset.touched ? preset : null}
              onSaved={(r) => {
                setSaved(r);
                rememberPrevious({ id: r.card.id, name: r.card.name });
                setPrev({ id: r.card.id, name: r.card.name });
                setMember((m) => (m ? { ...m, ...r.card } : m));
                setPreset((p) => ({ ...p, touched: false }));
                loadToday();
                onActivity?.();
                const earned = r.earned.length ? ` · unlocked ${r.earned.map((x) => x.short).join(', ')}` : '';
                toast(`${firstName(r.card.name)}: ${r.stamps ? `${plural(r.stamps, 'stamp')} added` : 'saved, no stamp'}${earned}`, 'good', {
                  label: 'Undo', run: () => undo(r.visitId)
                });
                requestAnimationFrame(() => searchBox.current?.focus());
              }}
              onMoved={(into, lines) => { setPreset({ lines, touched: true }); void open(into); }}
              onClose={next} saved={saved} onUndone={(c) => { setMember((m) => (m ? { ...m, ...c } : m)); setSaved(null); loadToday(); onActivity?.(); }} />
          )}
          {!member && !adding && !showList && !loadingMember && (embedded
            ? <PresetPicker preset={preset} sizes={sizes} onChange={setPreset} onRecord={() => searchBox.current?.focus()} />
            : <TodayList items={today} meId={me.user.id} onOpen={open} />)}
        </section>
      </div>
      {embedded && !(member && !adding && !showList) && (
        <aside className="counter__side">
          <FillCard card={null} christmas={christmas} />
          <MoneyPanel card={null} config={config} onCard={() => undefined} />
        </aside>
      )}
      {member && !adding && !showList && (
        <aside className="counter__side">
          <p className="who__meta">{member.lastVisit ? `Last visit ${ago(member.lastVisit.at).toLowerCase()}` : 'First visit'}{member.visits ? ` · ${plural(member.visits, 'visit')}` : ''}</p>
          <FlagsBanner card={member} onCard={setCard} />
          <NumberFix card={member} onCard={setCard} />
          <FillCard card={member} christmas={christmas} />
          <MoneyPanel card={member} config={config} onCard={setCard} />
          <div className="side-links">
            <a className="btn btn--link btn--small" href={`#/customer/${member.id}`}>History</a>
            <button className="btn btn--link btn--small" onClick={() => setExtra('note')}>Add note</button>
            <button className="btn btn--link btn--small" onClick={() => setExtra('ops')}>Send to Ops</button>
          </div>
          {extra === 'note' && <NoteDialog card={member} onClose={() => setExtra(null)} onCard={setCard} />}
          {extra === 'ops' && <SendToOps card={member} config={config} onClose={() => setExtra(null)} onSent={() => undefined} />}
        </aside>
      )}
    </div>
  );

  async function undo(visitId: string) {
    try {
      const r = await api<{ card: Card }>('POST', `/visits/${visitId}/undo`, {});
      setMember((m) => (m && m.id === r.card.id ? { ...m, ...r.card } : m));
      setSaved(null);
      loadToday();
      toast('Undone');
    } catch (e) {
      toast(messageOf(e), 'bad');
    }
  }
}

/* ── The refill being recorded ────────────────────────────────────── */
function Composer({ member, config, sizes, closed, onSaved, onClose, saved, preset, onUndone, onMoved }: {
  member: MemberDetail; config: Config; sizes: string[]; closed: string | null; saved: VisitResult | null;
  onSaved: (r: VisitResult) => void; onClose: () => void; preset: Preset | null; onUndone: (c: Card) => void;
  /* The card was merged into another while it was open: the kept card opens with the same refill on it. */
  onMoved: (into: string, lines: Line[]) => void;
}) {
  const usual = member.usual;
  const start: Line[] = preset ? preset.lines : [{
    water: (usual?.water as Water) ?? 'Re-mineralised',
    size: usual?.size && sizes.includes(usual.size) ? usual.size : sizes.includes(DEFAULT_SIZE) ? DEFAULT_SIZE : sizes[0]!,
    qty: usual?.qty ?? 1
  }];
  const [using, setUsing] = useState<{ id: string; reward: RewardKind; title: string; short: string } | null>(null);
  const [usedNow, setUsedNow] = useState<string[]>([]);
  const [draft, setDraft] = useState<Draft>({ lines: start, useFree: false, redeem: {} });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [unsure, setUnsure] = useState(false);
  const [moved, setMoved] = useState<string | null>(null);
  /* A refusal is always seen (the 22 Nov bug check: at 1366 × 768 the line under Record sat below the screen, so a refill
     not saved could look saved): brought into view whenever it appears. */
  const said = useRef<HTMLDivElement>(null);
  useEffect(() => { if (error || closed) said.current?.scrollIntoView({ block: 'nearest', behavior: 'smooth' }); }, [error, closed, moved]);
  const [receipt, setReceipt] = useState('');
  const key = useRef(newKey());
  const opened = useRef(Date.now());
  /* Any deliberate key or tap since the customer opened arms Record at once. */
  const armed = useRef(false);
  const inFlight = useRef(false);
  const alive = useRef(true);
  useEffect(() => { alive.current = true; return () => { alive.current = false; }; }, []);
  const recordBtn = useRef<HTMLButtonElement>(null);
  const zone = useRef<HTMLDivElement>(null);

  useEffect(() => { if (!saved) recordBtn.current?.focus(); }, [saved]);
  /* What is on screen and not yet recorded, for the closed screen if Rewards locks first (memory only). */
  useEffect(() => {
    if (saved) { setUnsaved(null); return; }
    const what = draft.lines.map((l) => `${l.qty} × ${l.size} ${l.water === 'Alkaline' ? 'alkaline' : 'mineralised'}`).join(', ');
    setUnsaved(`the refill on screen (${what})`);
  }, [draft, saved, member.name]);
  useEffect(() => () => setUnsaved(null), []);
  /* Anything changed after a failed attempt is a new request. */
  const change = (fn: (d: Draft) => Draft) => { armed.current = true; if (!unsure) key.current = newKey(); setError(null); setDraft(fn); };

  const free = member.rewards.find((r) => r.reward === 'free_refill');
  const others = member.rewards.filter((r) => r.reward !== 'free_refill');
  const totalBottles = draft.lines.reduce((s, l) => s + l.qty, 0);
  /* The same calculation the server makes (rules version 3: one count over every line). */
  const sent = draft.lines.flatMap((l, i) => (i === 0 && draft.useFree ? [...(l.qty > 1 ? [{ ...l, qty: l.qty - 1 }] : []), { ...l, qty: 1, free: true }] : [l]));
  const { paid, stamps } = visitStamps(sent);
  const after = member.stamps.total + stamps;
  const unlocks = crossed(member.stamps.total, after);
  const choiceMissing = others.some((r) => r.reward === 'refill_choice' && draft.redeem[r.id] === true);
  const valid = draft.lines.length >= 1 && draft.lines.every((l) => l.qty >= 1 && l.qty <= 1000 && sizes.includes(l.size)) && totalBottles >= 1 && !choiceMissing;

  const setLine = (i: number, patch: Partial<Line>) => change((d) => ({ ...d, lines: d.lines.map((l, j) => (j === i ? { ...l, ...patch } : l)) }));

  const record = async () => {
    /* Ignored while a save is on its way (three presses in one instant are one), and the answer is used only while
       this customer is still the one on screen. */
    if (!valid || busy || closed || inFlight.current) return;
    inFlight.current = true;
    setBusy(true);
    setError(null);
    const lines = sent;
    const redeem = Object.entries(draft.redeem).map(([id, v]) => ({ id, choice: v === true ? null : v }));
    try {
      const r = await api<VisitResult>('POST', '/visits', {
        memberId: member.id, lines, freeRefillId: draft.useFree && free ? free.id : null, redeem, receiptRef: receipt.trim() || null
      }, { key: key.current });
      if (!alive.current) return;
      setUnsure(false);
      onSaved(r);
    } catch (e) {
      if (!alive.current) return;
      if (isNetwork(e)) { setUnsure(true); setError('The connection dropped. Press Record again: it will be saved once.'); }
      else if (e instanceof ApiError && e.code === 'outside_hours') setError(`Not saved: ${e.message}`);
      else if (e instanceof ApiError && e.code === 'merged' && e.detail?.mergedInto) {
        /* Merged by someone else while open (the 22 Nov bug check): nothing saved, the kept card one tap away. */
        setUnsure(false); key.current = newKey(); setMoved(String(e.detail.mergedInto)); setError('Not saved: this card was merged into another.');
      }
      else if (e instanceof ApiError && e.status === 409 && e.code === 'conflict' && unsure) {
        setUnsure(false); key.current = newKey(); setError('This refill may already be saved. Check Today before recording it again.');
      }
      else { setUnsure(false); key.current = newKey(); setError(messageOf(e)); }
    } finally {
      inFlight.current = false;
      if (alive.current) setBusy(false);
    }
  };

  /* Keys while the refill has focus (never while typing in a box). Escape goes back one step (the owner, 16 November:
     the keyboard instead of the mouse): out of a box typed in, then back to the search, as the X beside the name does. A
     list that is open closes itself; nothing happens while a save is on its way, so "Saved" is never lost. */
  const onKey = (e: React.KeyboardEvent) => {
    if (e.key !== 'Enter') armed.current = true;
    const t = e.target as HTMLElement;
    if (e.key === 'Escape') {
      if (t.tagName === 'SELECT') return;
      e.preventDefault();
      if (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA') recordBtn.current?.focus();
      else if (!inFlight.current) onClose();
      return;
    }
    if (t.tagName === 'INPUT' || t.tagName === 'SELECT' || t.tagName === 'TEXTAREA') return;
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    if (/^[0-9]$/.test(e.key)) { e.preventDefault(); const n = e.key === '0' ? 10 : Number(e.key); setLine(0, { qty: n }); recordBtn.current?.focus(); }
    else if (e.key === 'a' || e.key === 'A') { e.preventDefault(); setLine(0, { water: 'Alkaline' }); }
    else if (e.key === 'm' || e.key === 'M' || e.key === 'r' || e.key === 'R') { e.preventDefault(); setLine(0, { water: 'Re-mineralised' }); }
  };

  if (saved) {
    return (
      <div className="saved" role="status">
        <p className="saved__head"><Check size={22} aria-hidden="true" /> Saved · {saved.stamps ? plural(saved.stamps, 'stamp') : 'no stamp'}{saved.free ? ' · free refill used' : ''}</p>
        <p className="saved__card">{saved.card.stamps.onCard} / 10 stamps{saved.card.stamps.card > 1 ? ` · card ${saved.card.stamps.card}` : ''}</p>
        {saved.earned.length > 0 && (
          /* Used the day it is unlocked (the owner, 22 Nov: "there's no button to redeem a reward … I have to redeem it that
             day"): a Use now for each reward this refill unlocked; unused, it lapses at midnight. */
          <div className="saved__earned">
            <p><Gift size={16} aria-hidden="true" /> Unlocked: {saved.earned.map((x) => x.short).join(', ')}</p>
            <div className="row">
              {saved.earned.map((x) => usedNow.includes(x.id)
                ? <span key={x.id} className="pill pill--open"><Check size={14} aria-hidden="true" /> {x.short} used</span>
                : <button key={x.id} className="btn btn--primary btn--small" onClick={() => setUsing(x)}><Gift size={15} aria-hidden="true" /> Use {x.short} now</button>)}
            </div>
            {saved.earned.some((x) => !usedNow.includes(x.id)) && <p className="saved__note">Today only: unused rewards lapse at midnight.</p>}
          </div>
        )}
        {using && <RedeemDialog reward={using} config={config} onClose={() => setUsing(null)} onDone={() => setUsedNow((u) => [...u, using.id])} />}
        {saved.sameDayBefore > 0 && <p className="saved__note">Second visit today.</p>}
        <div className="row">
          <button className="btn btn--primary" onClick={onClose}>Next customer</button>
          <a className="btn btn--soft" href={`#/customer/${member.id}`}><UserPen size={17} aria-hidden="true" /> Edit previous customer</a>
          <UndoButton visitId={saved.visitId} at={saved.at} seconds={config.undoSeconds} onUndone={onUndone} />
        </div>
      </div>
    );
  }

  return (
    <div className="composer" ref={zone} onKeyDown={onKey}>
      <div className="chosen">
        <div className="chosen__main">
          <span className="chosen__name">{member.name}</span>
          <span className="chosen__meta">{member.phoneDisplay} · {member.stamps.onCard}/10 stamps{member.credit ? ` · credit ${rand(member.credit)}` : ''}{member.flags?.length ? ' · flagged' : ''}</span>
        </div>
        <button className="icon-btn" onClick={onClose} aria-label="Choose another customer" title="Choose another customer"><X size={18} /></button>
      </div>
      <RefillLines lines={draft.lines} sizes={sizes} autoFocusQty onChange={(lines) => change((d) => ({ ...d, lines }))} />

      {(free || others.length > 0) && (
        <div className="use-rewards">
          {free && (
            <label className={`ticket${draft.useFree ? ' is-on' : ''}`}>
              <input type="checkbox" checked={draft.useFree} onChange={(e) => change((d) => ({ ...d, useFree: e.target.checked }))} />
              <Gift size={18} aria-hidden="true" /><span><strong>Use free refill</strong> · 1 bottle free</span>
            </label>
          )}
          {others.map((r) => (
            <div key={r.id} className={`ticket${draft.redeem[r.id] ? ' is-on' : ''}`}>
              <label className="ticket__main">
                <input type="checkbox" checked={!!draft.redeem[r.id]} onChange={(e) => change((d) => {
                  const redeem = { ...d.redeem };
                  if (e.target.checked) redeem[r.id] = true; else delete redeem[r.id];
                  return { ...d, redeem };
                })} />
                <Gift size={18} aria-hidden="true" /><span><strong>Use {REWARD_LABEL[r.reward]}</strong> · {REWARD_GIVES[r.reward]}</span>
              </label>
              {r.reward === 'refill_choice' && draft.redeem[r.id] && (
                <div className="ticket__choice" role="radiogroup" aria-label="Which discount">
                  {(Object.keys(config.choices) as Choice[]).map((c) => (
                    <button key={c} role="radio" aria-checked={draft.redeem[r.id] === c} className="chip chip--small" onClick={() => change((d) => ({ ...d, redeem: { ...d.redeem, [r.id]: c } }))}>{config.choices[c]}</button>
                  ))}
                </div>
              )}
            </div>
          ))}
        </div>
      )}

      {(draft.useFree || Object.keys(draft.redeem).length > 0) && (
        <label className="field receipt-field">
          <span className="field__label">RoboTill receipt no. <em>(optional)</em></span>
          <input className="input" value={receipt} onChange={(e) => setReceipt(e.target.value)} maxLength={40} />
        </label>
      )}
      <div className="composer__foot">
        <p className="preview" aria-live="polite">
          {stamps > 0 ? <><strong>+{plural(stamps, 'stamp')}</strong> → {after % 10 === 0 ? 'card full' : `${after % 10} of 10`}</> : paid > 0 ? 'No stamp' : 'No stamps (free bottle only)'}
          {unlocks.length > 0 && <span className="preview__unlock"> · unlocks {unlocks.map((u) => REWARD_LABEL[u]).join(', ')}</span>}
        </p>
        <Busy ref={recordBtn} busy={busy} onClick={record} disabled={!valid || !!closed} className="btn btn--primary btn--big"
          onKeyDown={(e) => {
            /* A held-down Enter, or a second Enter straight after the one that opened the customer, records nothing:
               the refill is recorded only by a deliberate press. */
            if (e.key === 'Enter' && (e.repeat || (!armed.current && Date.now() - opened.current < 450))) e.preventDefault();
          }}>
          <BottleIcon size={20} /> {unsure ? 'Record again' : 'Record refill'}
        </Busy>
        {/* Inside the bar that stays on screen (the 22 Nov bug check: under it, a refusal was half hidden). */}
        <div ref={said} className="composer__said">
          {choiceMissing && <p className="form-hint">Choose the 7-stamp discount.</p>}
          {closed && <p className="form-error" role="alert">Not saved: {closed}</p>}
          {error && <p className="form-error" role="alert">{error}</p>}
          {moved && <button className="btn btn--primary" onClick={() => onMoved(moved, draft.lines)}>Open the kept card</button>}
        </div>
      </div>
    </div>
  );
}

/* ── A new customer: a name and a number ─────────────────────────── */
function AddCustomer({ initial, onCancel, onOpen }: { initial: { name: string; phone: string }; onCancel: () => void; onOpen: (id: string) => void }) {
  const toast = useToast();
  const [name, setName] = useState(initial.name);
  const [phone, setPhone] = useState(initial.phone);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  /* The number is already someone's card: their card is offered, never opened in place of the one being added. */
  const [taken, setTaken] = useState<{ id: string; name: string } | null>(null);
  const key = useRef(newKey());
  const nameBox = useRef<HTMLInputElement>(null);
  const phoneBox = useRef<HTMLInputElement>(null);
  useEffect(() => { (initial.phone ? nameBox : phoneBox).current?.focus(); }, [initial.phone]);

  const save = async () => {
    setError(null);
    setTaken(null);
    if (!name.trim()) { setError('Enter the name.'); nameBox.current?.focus(); return; }
    if (!phone.trim()) { setError('Enter the number.'); phoneBox.current?.focus(); return; }
    setBusy(true);
    try {
      const r = await api<{ id: string; similar: { name: string; phoneDisplay: string }[] }>('POST', '/members', { name, phone }, { key: key.current });
      if (r.similar.length) toast(`Another card has the name ${name.trim()} (${r.similar[0]!.phoneDisplay}). Check it is not the same person.`, 'info');
      onOpen(r.id);
    } catch (e) {
      /* Refused: nothing was saved, so the next try is a new request. A lost reply keeps its key: the retry is answered. */
      if (e instanceof ApiError && e.status >= 400 && e.status < 500) key.current = newKey();
      if (e instanceof ApiError && e.code === 'duplicate' && e.detail?.memberId) {
        const owner = String(e.detail.name ?? '');
        /* The same name on the card that holds the number: the same customer. Anyone else: the counter chooses. */
        if (owner && owner.trim().toLowerCase() === name.trim().toLowerCase()) { toast(e.message, 'info'); onOpen(e.detail.memberId); return; }
        setTaken({ id: e.detail.memberId, name: owner });
        setError(e.message);
        phoneBox.current?.focus();
      } else { setError(messageOf(e)); }
    } finally {
      setBusy(false);
    }
  };
  return (
    <form className="add" onSubmit={(e) => { e.preventDefault(); void save(); }} onKeyDown={(e) => { if (e.key === 'Escape') { e.preventDefault(); onCancel(); } }}>
      <h2 className="add__title"><UserPlus size={20} aria-hidden="true" /> New customer</h2>
      <div className="grid2">
        <label className="field"><span className="field__label">Name</span><input ref={nameBox} className="input" value={name} onChange={(e) => setName(e.target.value)} autoComplete="off" maxLength={120} /></label>
        <label className="field"><span className="field__label">Mobile number</span><input ref={phoneBox} className="input" value={phone} onChange={(e) => { setPhone(e.target.value); setTaken(null); }} inputMode="tel" autoComplete="off" placeholder="082 555 1234" /></label>
      </div>
      {error && <p className="form-error" role="alert">{error}</p>}
      <div className="row-end">
        <button type="button" className="btn btn--ghost" onClick={onCancel}>Cancel</button>
        {taken && <button type="button" className="btn btn--soft" onClick={() => onOpen(taken.id)}>Open {taken.name || 'that card'}</button>}
        <Busy busy={busy} type="submit">Add customer</Busy>
      </div>
    </form>
  );
}

/* ── Today's customers at this branch ────────────────────────────── */
function TodayList({ items, onOpen }: { items: { id: string; name: string; at: string; stamps: number; reversed: boolean }[]; meId: string; onOpen: (id: string) => void }) {
  const list = useMemo(() => items.slice(0, 30), [items]);
  return (
    <section className="today" aria-label="Today's customers">
      <h2 className="section-title">Today</h2>
      {list.length === 0 ? <p className="quiet">No refills yet today.</p> : (
        <ul className="today__list">
          {list.map((t) => (
            <li key={t.id}>
              <button className="today__row" onClick={() => onOpen(t.id)}>
                <span className="today__time">{time(t.at)}</span>
                <span className="today__name">{t.name}</span>
                <span className="today__stamps">{t.reversed ? 'reversed' : `${t.stamps}/10`}</span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

/* ── Before a customer is chosen (the dashboard): the water and the number, ready for the customer ── */
function PresetPicker({ preset, sizes, onChange, onRecord }: { preset: Preset; sizes: string[]; onChange: (p: Preset) => void; onRecord: () => void }) {
  return (
    <div className="composer composer--preset">
      <RefillLines lines={preset.lines} sizes={sizes} onChange={(lines) => onChange({ lines, touched: true })} />
      <div className="composer__foot">
        <p className="preview" />
        <button className="btn btn--primary btn--big" onClick={onRecord}><BottleIcon size={20} /> Record refill</button>
      </div>
    </div>
  );
}

/* Undo, for the person who recorded it, for its first two minutes (the server holds the same rule). */
export function UndoButton({ visitId, at, seconds, onUndone }: { visitId: string; at: string; seconds: number; onUndone: (c: Card) => void }) {
  const toast = useToast();
  const [left, setLeft] = useState(() => Math.max(0, Math.ceil((Date.parse(at) + seconds * 1000 - Date.now()) / 1000)));
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    if (left <= 0) return;
    const t = setTimeout(() => setLeft(Math.max(0, Math.ceil((Date.parse(at) + seconds * 1000 - Date.now()) / 1000))), 1000);
    return () => clearTimeout(t);
  }, [left, at, seconds]);
  if (left <= 0) return null;
  const undo = async () => {
    setBusy(true);
    try { const r = await api<{ card: Card }>('POST', `/visits/${visitId}/undo`, {}); toast('Undone'); onUndone(r.card); }
    catch (e) { toast(messageOf(e), 'bad'); } finally { setBusy(false); }
  };
  return <Busy busy={busy} onClick={undo} className="btn btn--ghost">Undo ({Math.floor(left / 60)}:{String(left % 60).padStart(2, '0')})</Busy>;
}
