import { HandCoins, Wallet } from 'lucide-react';
import { rand } from '../lib/format';
import { MemberRows, useMemberList } from '../components/MemberList';
import { Empty, Spinner } from '../components/ui';

/* Credit (the owner, 12 November: a menu item of its own): who holds counter credit and who owes, across both branches,
   with the totals. Read from the money ledger through the server's lists; used and settled on each customer's card. */
export function Credit({ list }: { list: 'credit' | 'owed' | 'refund' }) {
  const { items, more, totals, loadMore } = useMemberList(list);
  const owed = list === 'owed';
  const refund = list === 'refund';
  return (
    <div className="page">
      <div className="page__head"><h1>Credit</h1></div>
      <div className="tabs" role="tablist">
        <a role="tab" aria-selected={list === 'credit'} className="tab" href="#/credit">Credit</a>
        <a role="tab" aria-selected={owed} className="tab" href="#/credit/owed">Owes</a>
        <a role="tab" aria-selected={refund} className="tab" href="#/credit/refund">Refunds due</a>
      </div>
      <div className="kpi credit__total" aria-live="polite">
        <div className={`kpi__icon kpi__icon--${owed ? 'violet' : 'gold'}`} aria-hidden="true">{owed ? <HandCoins size={26} /> : <Wallet size={26} />}</div>
        <div className="kpi__text">
          <p className="kpi__label">{owed ? 'Owed to us' : refund ? 'To refund' : 'Credit held'}</p>
          <p className="kpi__value kpi__value--money">{totals ? rand(totals.cents) : '…'}</p>
          {totals && <p className="kpi__sub">{totals.customers.toLocaleString('en-ZA')} {totals.customers === 1 ? 'customer' : 'customers'}, all branches</p>}
        </div>
      </div>
      {!items ? <Spinner /> : items.length === 0 ? <Empty title={owed ? 'Nobody owes' : refund ? 'No refunds due' : 'Nobody holds credit'} /> : <MemberRows items={items} list={list} />}
      {more && <button className="btn btn--ghost" onClick={loadMore}>Show more</button>}
    </div>
  );
}
