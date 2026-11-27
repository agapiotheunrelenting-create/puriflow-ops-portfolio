import { useEffect, useRef, useState } from 'react';
import { CalendarDays, Clock3, Droplets, Package, Repeat, Users } from 'lucide-react';
import { api, messageOf } from '../lib/api';
import { ago, day } from '../lib/format';
import type { Config, Me } from '../lib/types';
import { Bars, ChartCard, Columns, Legend } from '../components/Charts';
import { Empty, Spinner, useToast } from '../components/ui';
import { ActivityLog, Flags } from './Manage';

/* Activity (everyone at the counter; the owner, 12 November): the figures first, then the log and the flags, which
   moved out of the menu into this page. Each person sees their own branch; a Senior Manager the branch they work at. */

type Tab = 'overview' | 'log' | 'flags';
const PERIODS = [{ id: '1', label: 'Today' }, { id: '7', label: '7 days' }, { id: '30', label: '30 days' }, { id: '90', label: '90 days' }] as const;

interface Insights {
  totals: { visits: number; customers: number; newCustomers: number; bottles: number; litres: number; alkaline: number; remineralised: number };
  byDay: { day: string; remineralised: number; alkaline: number; visits: number }[];
  sizes: { size: string; remineralised: number; alkaline: number }[];
  hours: { hour: number; visits: number }[];
  topCustomers: { id: string; name: string; visits: number; bottles: number; lastAt: string }[];
  frequency: { buckets: { visits: string; customers: number }[]; averageDaysBetween: number | null };
  recent: { id: string; name: string; at: string }[];
}

export function Activity({ me, config, tab }: { me: Me; config: Config; tab: Tab }) {
  const TABS: { id: Tab; label: string }[] = [{ id: 'overview', label: 'Overview' }, { id: 'log', label: 'Log' }, { id: 'flags', label: 'Flags' }];
  return (
    <div className="page">
      <div className="page__head"><h1>Activity</h1></div>
      <div className="tabs" role="tablist">
        {TABS.map((t) => <a key={t.id} role="tab" aria-selected={tab === t.id} className="tab" href={t.id === 'overview' ? '#/activity' : `#/activity/${t.id}`}>{t.label}</a>)}
      </div>
      {tab === 'overview' ? <Overview me={me} config={config} /> : tab === 'log' ? <ActivityLog /> : <Flags />}
    </div>
  );
}

function Overview({ me, config }: { me: Me; config: Config }) {
  const toast = useToast();
  const [range, setRange] = useState<(typeof PERIODS)[number]['id']>('30');
  /* The figures with the period and branch they answer: drawn only under that period, never a frame of the last one
     beneath the newly lit chip (21 Nov: 7 days showed the 30 days' new customers for a moment). */
  const [got, setGot] = useState<{ key: string; data: Insights } | null>(null);
  const want = `${range}|${me.branch}|${config.today}`;
  const d = got?.key === want ? got.data : null;
  const seq = useRef(0);
  useEffect(() => {
    const mine = ++seq.current;
    const to = config.today; /* the server's shop day, not the device's clock */
    const from = new Date(Date.parse(`${to}T00:00:00Z`) - (Number(range) - 1) * 86_400_000).toISOString().slice(0, 10);
    api<Insights>('GET', `/insights?from=${from}&to=${to}${me.user.allBranches ? `&branch=${encodeURIComponent(me.branch)}` : ''}`)
      .then((r) => { if (mine === seq.current) setGot({ key: `${range}|${me.branch}|${to}`, data: r }); })
      .catch((e) => { if (mine === seq.current) toast(messageOf(e), 'bad'); });
  }, [range, me.branch, me.user.allBranches, config.today, toast]);

  const waters = <Legend items={[{ label: 'Re-mineralised', tone: 'remin' }, { label: 'Alkaline', tone: 'alk' }]} />;
  return (
    <div className="insights">
      <div className="chips" role="radiogroup" aria-label="Period">
        {PERIODS.map((p) => <button key={p.id} role="radio" aria-checked={range === p.id} className="chip chip--small" onClick={() => setRange(p.id)}>{p.label}</button>)}
      </div>
      {!d ? <Spinner /> : d.totals.visits === 0 ? <Empty title="No refills in this period" /> : (
        <>
          <div className="kpis">
            <Stat icon={Droplets} tone="cyan" label="Refills" value={d.totals.visits} sub={`${d.totals.bottles.toLocaleString('en-ZA')} bottles · ${Math.round(d.totals.litres).toLocaleString('en-ZA')} L`} />
            <Stat icon={Package} tone="violet" label="Alkaline bottles" value={d.totals.alkaline} sub={`${pct(d.totals.alkaline, d.totals.bottles)} of bottles`} />
            <Stat icon={Users} tone="blue" label="Customers" value={d.totals.customers} sub={`${d.totals.newCustomers} new`} />
            <Stat icon={Repeat} tone="gold" label="Days between visits" value={d.frequency.averageDaysBetween ?? '–'} sub="Average, returning customers" />
          </div>
          <div className="chart-grid">
            {d.byDay.length > 1 && (
              <ChartCard title="Bottles per day" legend={waters} wide>
                <Columns label="Bottles refilled per day, by water"
                  tick={(i) => day(`${d.byDay[i]!.day}T12:00:00Z`)}
                  data={d.byDay.map((x) => ({ key: x.day, label: day(`${x.day}T12:00:00Z`), segs: [{ label: 'Re-mineralised', value: x.remineralised, tone: 'remin' }, { label: 'Alkaline', value: x.alkaline, tone: 'alk' }] }))} />
              </ChartCard>
            )}
            <ChartCard title="Bottle sizes" legend={waters}>
              <Bars label="Bottles refilled by size and water" unit=""
                data={d.sizes.slice(0, 9).map((x) => ({ key: x.size, label: x.size, segs: [{ label: 'Re-mineralised', value: x.remineralised, tone: 'remin' }, { label: 'Alkaline', value: x.alkaline, tone: 'alk' }] }))} />
            </ChartCard>
            <ChartCard title="How often customers came">
              <Bars label="Customers by number of visits in the period" unit=""
                data={d.frequency.buckets.map((b) => ({ key: b.visits, label: `${b.visits} ${b.visits === '1' ? 'visit' : 'visits'}`, segs: [{ label: 'Customers', value: b.customers, tone: 'one' }] }))} />
            </ChartCard>
            <ChartCard title="Busiest hours">
              <Columns label="Refills by hour of the day" height={170} tick={(i) => `${String(hoursOf(d.hours)[i]!.hour).padStart(2, '0')}h`}
                data={hoursOf(d.hours).map((h) => ({ key: String(h.hour), label: `${String(h.hour).padStart(2, '0')}:00`, segs: [{ label: 'Refills', value: h.visits, tone: 'one' }] }))} />
            </ChartCard>
            <section className="panel chart-card" aria-label="Most refills">
              <div className="chart-card__head"><h2 className="section-title">Most refills</h2></div>
              <ol className="ranks">
                {d.topCustomers.map((c, i) => (
                  <li key={c.id}>
                    <span className="ranks__n">{i + 1}</span>
                    <a href={`#/customer/${c.id}`} className="ranks__name">{c.name}</a>
                    <span className="ranks__v">{c.visits} {c.visits === 1 ? 'visit' : 'visits'} · {c.bottles} bottles</span>
                  </li>
                ))}
              </ol>
            </section>
            <section className="panel chart-card" aria-label="Most recent customers">
              <div className="chart-card__head"><h2 className="section-title"><CalendarDays size={18} aria-hidden="true" /> Most recent customers</h2></div>
              <ul className="ranks">
                {d.recent.map((c) => (
                  <li key={c.id}><Clock3 size={15} className="ranks__ico" aria-hidden="true" /><a href={`#/customer/${c.id}`} className="ranks__name">{c.name}</a><span className="ranks__v">{ago(c.at)}</span></li>
                ))}
              </ul>
            </section>
          </div>
        </>
      )}
    </div>
  );
}

const pct = (n: number, of: number) => (of ? `${Math.round((n / of) * 100)}%` : '0%');
/* Opening hours with the quiet ones shown as zero, so the busy hours read in place. */
function hoursOf(h: { hour: number; visits: number }[]) {
  const from = Math.min(8, ...h.map((x) => x.hour));
  const to = Math.max(18, ...h.map((x) => x.hour));
  const m = new Map(h.map((x) => [x.hour, x.visits]));
  return Array.from({ length: to - from + 1 }, (_, i) => ({ hour: from + i, visits: m.get(from + i) ?? 0 }));
}

const Stat = ({ icon: Icon, tone, label, value, sub }: { icon: typeof Users; tone: string; label: string; value: number | string; sub: string }) => (
  <div className="kpi">
    <div className={`kpi__icon kpi__icon--${tone}`} aria-hidden="true"><Icon size={24} /></div>
    <div className="kpi__text">
      <p className="kpi__label">{label}</p>
      <p className="kpi__value">{typeof value === 'number' ? value.toLocaleString('en-ZA') : value}</p>
      <p className="kpi__sub">{sub}</p>
    </div>
  </div>
);
