import { useCallback, useEffect, useState } from 'react';
import { Clock, Gift, History, Users, Wallet, Droplet } from 'lucide-react';
import { api, messageOf } from '../lib/api';
import { rand, time } from '../lib/format';
import type { Config, Me } from '../lib/types';
import { Hero } from '../components/Hero';
import { OpenPill, clock12 } from '../components/Shell';
import { Spinner, useToast } from '../components/ui';
import { Counter } from './Counter';

/* The dashboard — the first screen for everyone (the owner, 11 November), laid out as the approved design:
   the welcome, four real figures for today, the quick refill with the customer's loyalty card and credit, then today's
   activity and the opening hours. Each person sees their own branch; a Senior Manager the branch they work at. */

interface RecentItem { kind: string; at: string; memberId: string; member: string; what: string; detail: string; by: string }

export function Home({ me, config, christmas, openId, onOpened }: { me: Me; config: Config; christmas: boolean; openId: string | null; onOpened: () => void }) {
  const toast = useToast();
  const [d, setD] = useState<any>(null);
  const [recent, setRecent] = useState<RecentItem[] | null>(null);
  const load = useCallback(() => {
    const day = config.today; /* the server's shop day: a device with the wrong date still asks for today */
    api('GET', `/dashboard?from=${day}&to=${day}${me.user.allBranches ? `&branch=${encodeURIComponent(me.branch)}` : ''}`).then(setD).catch((e) => toast(messageOf(e), 'bad'));
    api<{ items: RecentItem[] }>('GET', '/recent').then((r) => setRecent(r.items)).catch(() => setRecent([]));
  }, [me.branch, me.user.allBranches, toast]);
  useEffect(() => { load(); }, [load]);

  return (
    <div className="page dash">
      <Hero christmas={christmas} name={me.user.name} branch={me.branch} />
      <div className="kpis">
        <Kpi icon={Users} tone="blue" label="Total Customers" hint="All branches: one card per customer" value={d ? d.members.total.toLocaleString('en-ZA') : '…'} sub={d && d.members.newThisWeek ? `↑ +${d.members.newThisWeek} this week${d.branch ? ` · ${d.branch}` : ''}` : undefined} up />
        <Kpi icon={Droplet} tone="cyan" label="Refills Today" value={d ? d.visits.toLocaleString('en-ZA') : '…'} sub={d ? `${(d.bottles.paid + d.bottles.free).toLocaleString('en-ZA')} bottles` : undefined} />
        <Kpi icon={Gift} tone="violet" label="Rewards Redeemed" value={d ? d.rewards.redeemed.toLocaleString('en-ZA') : '…'} sub="Today" />
        <Kpi icon={Wallet} tone="gold" label="Customer Credits" value={d ? rand(d.money.credit) : '…'} sub="All branches" money href="#/credit" />
      </div>
      <Counter me={me} config={config} openId={openId} onOpened={onOpened} closed={null} embedded christmas={christmas} onActivity={load} />
      <div className="dash__row">
        <section className="panel" aria-label="Recent activity">
          <div className="row row--between">
            <h2 className="section-title"><History size={20} aria-hidden="true" /> Recent Activity</h2>
            <a className="btn btn--link btn--small" href={me.can.correct ? '#/activity' : '#/customers/recent'}>View all</a>
          </div>
          {!recent ? <Spinner /> : recent.length === 0 ? <p className="quiet">Nothing yet today.</p> : (
            <div className="table-wrap table-wrap--flat">
              <table className="table">
                <thead><tr><th>Time</th><th>Customer</th><th>Transaction</th><th>Details</th><th>Staff</th></tr></thead>
                <tbody>
                  {recent.slice(0, 8).map((r, i) => (
                    <tr key={i}>
                      <td className="nowrap">{time(r.at)}</td>
                      <td><a href={`#/customer/${r.memberId}`}>{r.member}</a></td>
                      <td className="nowrap">{r.what}</td>
                      <td>{r.detail}</td>
                      <td><span className="who-chip" title={r.by}>{initials(r.by)}</span></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>
        <section className="panel hours" aria-label="Operating hours">
          <h2 className="section-title"><Clock size={20} aria-hidden="true" /> Operating Hours</h2>
          <OpenPill me={me} />
          <p className="hours__time">{clock12(me.hours.openAt)} – {clock12(me.hours.lockAt)}</p>
          {christmas && <img className="hours__tree" src="/season/tree.webp" alt="" aria-hidden="true" />}
        </section>
      </div>
    </div>
  );
}

const initials = (name: string) => name.split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0]!.toUpperCase()).join('') || '?';

const Kpi = ({ icon: Icon, tone, label, value, sub, up, hint, money, href }: { icon: typeof Users; tone: string; label: string; value: number | string; sub?: string; up?: boolean; hint?: string; money?: boolean; href?: string }) => {
  const body = (
    <>
      <div className={`kpi__icon kpi__icon--${tone}`} aria-hidden="true"><Icon size={26} /></div>
      <div className="kpi__text">
        <p className="kpi__label">{label}</p>
        <p className={`kpi__value${money ? ' kpi__value--money' : ''}`}>{value}</p>
        {sub && <p className={`kpi__sub${up ? ' kpi__sub--up' : ''}`}>{sub}</p>}
      </div>
    </>
  );
  return href ? <a className="kpi kpi--link" href={href} title={hint}>{body}</a> : <div className="kpi" title={hint}>{body}</div>;
};
