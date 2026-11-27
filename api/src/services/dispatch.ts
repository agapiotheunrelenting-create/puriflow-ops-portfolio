/**
 * Sending an order to the Driver App, and making sure it got there.
 *
 * The dispatch route used to build the payload, send it, and answer the
 * screen — and if the Driver App did not answer, the order stayed marked
 * dispatched here with nothing to make it arrive: recovery was a person
 * noticing the message and clicking again. That is the one hole in the
 * chain the office relies on most, so:
 *
 *   - every send records whether the Driver App confirmed it
 *     (driver_app_confirmed_at), how many tries, and the last error;
 *   - a sweep re-sends every dispatched order still unconfirmed, every
 *     DISPATCH_SWEEP_SECONDS (0 switches it off), for three days;
 *   - after DISPATCH_ALERT_MINUTES unconfirmed, Management is told once,
 *     under Exceptions, which order and why.
 *
 * The intake is idempotent on the reference, so a re-send of something
 * that did land is answered "already there" and counted as confirmed.
 */
import type { PoolClient } from 'pg';
import { pool } from '../db/pool.js';
import { findCustomer, type CustomerRow } from '../repo/customers.js';
import { balancesFor, bottleBalancesBySite, placingFor } from '../repo/balances.js';
import { placeLabel } from './places.js';
import { stopBalance, stopsFor } from './sites.js';
import { ORDER_COLUMNS, type OrderRow } from './orders.js';
import * as driverApp from './driverApp.js';
import type { ForwardResult } from './driverApp.js';
import { JOB_CARD_TYPES, TYPE_LABEL, driverCategory, inJobOrder, johannesburgDay } from './jobCards.js';
import { carriesService, opsSettings, serviceGoesWith } from './dispenserService.js';
import { notify } from './notifications.js';
import { notFound } from '../lib/errors.js';

export const SWEEP_SECONDS = Number(process.env.DISPATCH_SWEEP_SECONDS ?? 60);
export const ALERT_MINUTES = Number(process.env.DISPATCH_ALERT_MINUTES ?? 10);

/* v99, v101: when an order opens on the phone, and why — services/opening.ts,
   kept apart (no database) so the test can hold it against the office app's rule. */
export { opensLater, openingOf, openingFor, type OpensWhy } from './opening.js';
import { openingFor } from './opening.js';
import { techHistoryFor } from './techHistory.js';
import { DISPENSER_CHECKS } from './dispenserCheck.js';
import { SITE_STATEMENTS } from './siteDispenser.js';
import { LEG_LABEL, legOf } from './dispenserLegs.js';
import { AWAITING_START_SQL, BANK_METHODS } from './reconcile.js';

/**
 * What the driver's phone calls the job (v99). A rental visit with
 * nothing to collect is a delivery, not an exchange (the office, 1
 * October: new rental customers' orders "automatically display as an
 * exchange … we are delivering as per their monthly fulfilment"; the
 * brief of 4 October §5.1): the first one places the contract's bottles,
 * the month's own is the monthly delivery or exchange, anything else is
 * an extra one. Every other job keeps its type's word.
 */
export function typeLabelFor(order: Pick<OrderRow, 'source' | 'type' | 'kind' | 'bottles_out' | 'bottles_back'> & { job?: unknown }, placing = 0,
  more: { topUp?: boolean; placeOnSwap?: number } = {}): string {
  /* v219.8.1: a dispenser's collection, and the order it goes back on (services/dispenserLegs.ts). */
  const leg = legOf(order.job);
  if (leg) return LEG_LABEL[leg];
  /* v113 (WT-18): a technician sees what the job is for before opening it —
     Installation, Full service replacement, or Filter service. */
  if (order.type === 'service') {
    const job = order.job as { work?: string; scope?: string; partsFrom?: string } | null | undefined;
    /* v218.2 (O8): a call-out — the job says so, or (made before v218.2) its notes begin "Call-out". */
    if (job?.work === 'callout' || /^call-out/i.test(String((order as { notes?: string }).notes ?? '').trim())) return CALL_OUT_WORDS;
    /* v219.8 (SB218-O5): a dispenser serviced at the customer. */
    if (job?.work === 'dispenser') return DISPENSER_SERVICE_WORDS;
    const what = job?.scope === 'full' ? 'Full service replacement' : 'Filter service';
    /* v135: the customer's own filters — the label says so before the card is opened. */
    return job?.partsFrom === 'customer' ? `${what} · labour only` : what;
  }
  const bottleJob = order.type === 'exchange' || order.type === 'delivery';
  if (order.source === 'rental' && bottleJob && order.bottles_out > 0) {
    /* v218.0 (P0, the owner's package of 14 November, §4: never "Monthly exchange" for an ad hoc rental adjustment): the
       rest of a month whose own delivery is done — the new leased bottles when it places any. */
    if (more.topUp) {
      const newOnes = Math.max(placing, more.placeOnSwap ?? 0) > 0;
      return newOnes ? (order.bottles_back > 0 ? 'New leased bottles · exchange' : 'New leased bottles') : 'Rest of the month';
    }
    const monthly = order.kind === 'contracted' || order.kind === 'monthly-exchange';
    if (order.bottles_back === 0) return placing > 0 ? 'First delivery' : monthly ? 'Monthly delivery' : 'Extra delivery';
    return monthly ? 'Monthly exchange' : 'Extra exchange';
  }
  return TYPE_LABEL[order.type] ?? order.type;
}

/* v111: the bottle line is marked, so the phone counts it under Bottles and
   not a second time on the line itself (the Driver App's order_items.role). */
export const CALL_OUT_WORDS = 'Call-out / site visit';
export const DISPENSER_SERVICE_WORDS = 'Dispenser service';
export function bottleLines(order: OrderRow): { productName: string; qty: number; role?: 'bottles' }[] {
  const what = `${order.bottle_size ?? ''} ${order.water_type ?? ''}`.trim() || (TYPE_LABEL[order.type] ?? order.type);
  if (order.bottles_out > 0) return [{ productName: what, qty: order.bottles_out, role: 'bottles' }];
  if (order.bottles_back > 0) return [{ productName: `Collect empties · ${what}`, qty: order.bottles_back, role: 'bottles' }];
  /* v218.2 (§2.4): a call-out's one line is the visit, never "Filter service". */
  if (order.type === 'service' && typeLabelFor(order) === CALL_OUT_WORDS) return [{ productName: CALL_OUT_WORDS, qty: 1 }];
  /* v219.8 (SB218-O5): a dispenser service's one line is the dispenser it is for. */
  if (order.type === 'service' && typeLabelFor(order) === DISPENSER_SERVICE_WORDS) {
    return [{ productName: `${DISPENSER_SERVICE_WORDS}: ${String((order.job as { item?: string } | null)?.item ?? 'Dispenser').slice(0, 160)}`, qty: 1 }];
  }
  return [{ productName: TYPE_LABEL[order.type] ?? order.type, qty: 1 }];
}

/**
 * The lines the driver sees. An order with lines of its own (a delivery
 * note, a job card) is those lines. A bottle order is its bottles — and,
 * on a rental's first delivery, the dispenser as well (v85: the office,
 * 30 September, "we deliver the bottles and the dispenser"): the bottle
 * line first, then the dispenser, so neither hides the other.
 */
export function itemsFor(order: OrderRow, rows: { name: string; detail: string | null; qty: number; ref: string | null }[]) {
  return sentLines(order, rows).map((l) => l.wire);
}

/**
 * What was sent, each line with the order line it stands for (v111) — null
 * for the bottle line, which is the order's bottle count rather than a line
 * of its own. The completion's answers are matched back through this, by
 * their place in the list and then their wording, so a bottle line can no
 * longer land on the dispenser line below it.
 */
export function sentLines<R extends { name: string; detail: string | null; qty: number; ref: string | null }>(order: OrderRow, rows: R[]) {
  const lines = rows.map((l) => ({
    row: l as R | null,
    wire: {
      /* v219.3.1: the office's "Check: on the invoice as …" note (the line's own words again) is not sent to the phone. */
      productName: [l.name, /^Check: on the invoice as /.test(String(l.detail ?? '')) ? null : l.detail].filter(Boolean).join(' · '),
      qty: Math.max(1, l.qty),
      /* A job card's part keeps its key there and back. */
      ...(l.ref ? { ref: l.ref } : {})
    } as { productName: string; qty: number; ref?: string; role?: 'bottles' }
  }));
  const bottles = bottleLines(order).map((wire) => ({ row: null as R | null, wire }));
  if (!lines.length) return bottles;
  const withBottles = order.source === 'rental' && (order.bottles_out > 0 || order.bottles_back > 0);
  return withBottles ? [...bottles, ...lines] : lines;
}

/**
 * v218.0: a rental's contracted order raised after the month's own delivery is done (the office's "still owed this
 * month"): the cycle (25th to 24th, ops.cycle_of) already has a fulfilled contracted order at the same address.
 */
export async function isMonthTopUp(order: Pick<OrderRow, 'id' | 'source' | 'kind' | 'customer_id' | 'site' | 'due_date' | 'created_at'>): Promise<boolean> {
  if (order.source !== 'rental' || order.kind !== 'contracted') return false;
  const { rows: [r] } = await pool.query<{ n: number }>(
    `select count(*)::int as n from ops.orders x
      where x.customer_id = $1 and x.id <> $2 and x.source = 'rental' and x.kind in ('contracted', 'monthly-exchange') and x.status = 'fulfilled'
        and coalesce(x.site, 'main') = coalesce($3, 'main')
        and ops.cycle_of(coalesce(x.due_date, x.created_at::date)) = ops.cycle_of(coalesce($4::date, $5::date))`,
    [order.customer_id, order.id, order.site ?? null, order.due_date ?? null, order.created_at ?? null]);
  return (r?.n ?? 0) > 0;
}

/** What the Driver App is sent for an order: one place, so the sweep sends exactly what the button sends. */
export async function buildPayload(order: OrderRow, customer: CustomerRow) {
  const items = await pool.query<{ name: string; detail: string | null; qty: number; ref: string | null }>(
    `select name, detail, qty, ref from ops.order_items where order_id = $1 order by position nulls last, id`,
    [order.id]
  );
  /* A job card's parts go out in the order the office listed them —
     grouped by system and component — not in whatever order the rows
     come back in. */
  items.rows = inJobOrder(items.rows, order.job);
  const balances = await balancesFor(customer.id);
  /* Where it stops: the account, or one of a rental's delivery
     addresses, each its own customer on the Driver App (v83). */
  const stop = await stopFor(customer, order.site ?? null, balances?.bottles.balance ?? null);
  const assignee = await driverApp.assigneeFor(order.driver);
  /* v99: the contract bottles this visit places, which the customer then
     holds under the contract rather than owes (services/placement.ts). */
  const placings = order.bottles_out > 0 ? await placingFor(customer, order.site ?? null) : { place: 0, placeOnSwap: 0 };
  const placing = placings.place;
  /* The free dispenser service rides with the monthly exchange for any
     month it is due by the end of. */
  const settings = await opsSettings();
  const dispenserService = carriesService(order.source, order.kind) &&
    serviceGoesWith(customer, settings, order.due_date ?? johannesburgDay(new Date())!);
  /* v134: Settings → Email. The Driver App emails the signed note (a job card, once closed) to
     the customer's email on file by itself. Sent as false too, so switching it off reaches the
     orders already on the phones at their next send. */
  const category = driverCategory(order.source, order.type, order.with_visit, order.job?.work, order.notes);
  const emailNote = (category === 'installation' || category === 'filter_service' || category === 'callout' || category === 'dispenser'
    ? settings.autoEmailJobCards : settings.autoEmailNotes) === true;

  /* Stage C (S7): what is left to pay is read from the invoices; a failure there never stops the order going out. It is
     then left out of the send (absent: the Driver App keeps what it has), and the sweep tries it again. */
  let payment: DriverPayment | null | undefined;
  try { payment = await paymentFor(order, customer); }
  catch (e) { payment = undefined; console.error(`[dispatch] ${order.ref}: To pay not read (${(e as Error)?.message ?? e}); sent without it`); }
  const payload = {
    externalReference: order.ref,
    customerExternalId: stop.externalId,
    /* v107 (PROD-01): a product order is listed as one (kind other, category product). */
    kind: driverCategory(order.source, order.type, order.with_visit, order.job?.work, order.notes) ? 'other'
      : order.source === 'rental' ? 'rental' : order.source === 'refill' ? 'refill' : 'other',
    /* The Driver App's own section names. A technician's login lists
       only filter_service and installation, so sending the book's name
       ('treatment') put every job card in a driver's list instead. */
    ...(driverCategory(order.source, order.type, order.with_visit, order.job?.work, order.notes) ? { category: driverCategory(order.source, order.type, order.with_visit, order.job?.work, order.notes) } : {}),
    /* What is on the wall, shown read-only on the job card. */
    ...(typeof order.job?.system === 'string' && order.job.system ? { serviceType: order.job.system } : {}),
    typeLabel: typeLabelFor(order, placing, { topUp: await isMonthTopUp(order), placeOnSwap: placings.placeOnSwap }),
    /* v112 (REF-05): a rental or refill order is always the driver's trip —
       a collection fetches the empties from the customer. Only Branded Water
       and products are ever collected by the customer from the store; a
       refill collection raised before v112 was marked so, and the phone
       read "Collect in store". */
    fulfilment: (order.source === 'rental' || order.source === 'refill') && order.type !== 'product'
      ? 'deliver' : driverApp.opsFulfilmentToWire(order.fulfilment),
    source: 'puriflow-ops',
    hasBottles: order.bottles_out > 0 || order.bottles_back > 0,
    /* v99 (§18), v101: rescheduled to a later day, or dated for one, it
       opens on that day — the phone greys it and the Driver App refuses it
       before then. Sent as null otherwise, so moving it back to today
       opens it on the phone. opensWhy picks the words: "Rescheduled —
       opens …" or "Opens …". */
    ...openingFor(order),
    /* What the driver is to deliver and to collect. */
    ...(order.bottles_out > 0 || order.bottles_back > 0
      ? { bottles: { deliver: order.bottles_out, collect: order.bottles_back,
          ...(placing > 0 ? { place: Math.min(placing, order.bottles_out) } : {}),
          /* v107: what a visit that also collects may place — a subscription
             added after the first swap (services/placement.ts). */
          ...(placings.placeOnSwap > 0 ? { placeOnSwap: Math.min(placings.placeOnSwap, order.bottles_out) } : {}) } }
      : {}),
    notes: order.notes,
    /* v219.8 (SB218-O5): a dispenser service at the customer — the twelve checks the phone asks, from the office's own list
       (never kept on the phone), and the dispenser's record. */
    ...(order.type === 'service' && (order.job as { work?: string } | null)?.work === 'dispenser'
      ? { dispenserCheck: { repairRef: (order.job as { repairRef?: string }).repairRef ?? null, item: (order.job as { item?: string }).item ?? 'Dispenser',
          checks: DISPENSER_CHECKS.map((c) => ({ key: c.key, label: c.label })), statements: SITE_STATEMENTS } }
      : {}),
    /* V10.1 CO-1 (the owner, 23 November 2026): a call-out's purpose, systems, water source and the customer's words — the
       technician's card is built from them; and with every technician's job, the customer's history to read before going. */
    ...(order.type === 'service' && (order.job as { work?: string } | null)?.work === 'callout' && (order.job as { callout?: unknown } | null)?.callout
      ? { callout: (order.job as { callout: unknown }).callout } : {}),
    ...((JOB_CARD_TYPES as readonly string[]).includes(order.type) && order.source === 'treatment'
      ? await techHistoryFor(order.customer_id, order.id).then((h) => (h ? { techHistory: h } : {})).catch(() => ({})) : {}),
    /* Who it is for: a technician's phone lists only its own jobs, and
       any that are for nobody. */
    ...(assignee ? { assignee } : {}),
    /* The driver ticks it on the phone; the completion records it on the
       account. Sent as false too, so a re-send after it was done clears it. */
    ...(carriesService(order.source, order.kind) ? { dispenserService } : {}),
    /* Ops owns the bottle balance; the Driver App shows it. Converted
       to the wire convention here and nowhere else. */
    ...(typeof stop.balance === 'number' ? { bottleBalance: driverApp.opsBalanceToWire(stop.balance) } : {}),
    emailNote,
    /* v135: the customer's own filters go in; nothing is taken from stock. */
    labourOnly: (order.job as { partsFrom?: string } | null | undefined)?.partsFrom === 'customer',
    /* v216.11.1 (the owner, 12 November: "when the drivers want to see how much the customer has to pay … the invoice
       number and the amount is so small and hidden"): the order's invoice and what is left to pay on it, as the Invoices
       list reads it now; sent as null with no invoice, so a re-send clears it. */
    ...(payment !== undefined ? { payment } : {}),
    items: itemsFor(order, items.rows)
  };
  return { payload, balances, stop };
}

/**
 * v216.11.1: what the driver is shown to take at the door — the order's invoice, read by the Invoices list's own rule
 * (routes/invoices.ts invoiceSummaries: what is left to collect, an EFT the bank has not shown yet counted as on its
 * way), and whether the customer is on account (services/invoiceWork.ts, the rule the order's own notes were written by).
 * Null when the order has no invoice, or its invoice is void.
 */
export interface DriverPayment { invoice: string; due: number; total: number; state: 'due' | 'paid' | 'account'; awaitingBank: boolean;
  /** G6-pay: what `invoice` names — an invoice (left out), or the order itself (a priced dispenser with no invoice yet). */
  of?: 'order' }
export async function paymentFor(order: Pick<OrderRow, 'invoice_id'> & { id?: string }, customer: Pick<CustomerRow, 'profile'>): Promise<DriverPayment | null> {
  if (!order.invoice_id) return order.id ? orderChargePayment(order.id) : null;
  const { invoiceSummaries } = await import('../routes/invoices.js');
  const inv = (await invoiceSummaries([order.invoice_id])).get(order.invoice_id);
  if (!inv || inv.state === 'void') return null;
  const { rows: [z] } = await pool.query<{ zoho_customer_id: string | null }>('select zoho_customer_id from ops.invoices where id = $1', [order.invoice_id]);
  const { invoiceOnAccount } = await import('./invoiceWork.js');
  const account = await invoiceOnAccount({ zoho_customer_id: z?.zoho_customer_id ?? null }, { profile: (customer.profile ?? {}) as Record<string, unknown> });
  const due = Math.round(Math.max(0, Number(inv.owing) || 0) * 100) / 100;
  /* The Driver App keeps an invoice number of up to 60 characters (Ops' own limit); a longer Zoho number is cut, never refused. */
  return { invoice: String(inv.ref).slice(0, 60), due, total: Math.round(Number(inv.total) * 100) / 100,
    state: account ? 'account' : due > 0.004 ? 'due' : 'paid', awaitingBank: !!inv.awaitingBank };
}

/**
 * G6-pay (decided by default, 16 November: "collect, the phone shows the To pay amount, behind a Settings switch"): a
 * dispenser going back with its own price and no invoice yet, on the driver's way-back order, is collected at the door like
 * an invoice. The phone is given the order's own reference, what is left of its price after the payments on it, and that the
 * reference is the order's. Settings → Dispatch "dispenserToPay" false turns it off (nothing to collect is sent, as before).
 * Any other order with no invoice is not given an amount: what is owed on it is the invoice's to say.
 *
 * Stage C round 1 (17 November):
 *   · B-G6-1: only the driver's way-back order. A technician's job card has no money step on the phone, so a To pay on it
 *     could be taken and never recorded (decided by default: the office collects a dispenser serviced at the customer, as
 *     before G6; a door payment on the job card is its own release).
 *   · B-G6-2: an EFT awaiting the bank by the app's one rule (repo/balances.ts bankWord, routes/payments.ts): a bank method
 *     in any letter case, "(driver)" or not, not from credit, from the day the bank is read for, with no confirmed match (a
 *     proposed match still awaits the bank).
 *   · B-G6-3: the one on-account rule (services/invoiceWork.ts onAccountOf): statement terms on the customer, or Zoho payment
 *     terms on any of its Zoho contacts — the phone then says On account, as an invoice of theirs does.
 */
export async function orderChargePayment(orderId: string): Promise<DriverPayment | null> {
  const { rows: [st] } = await pool.query<{ on: string | null }>(`select value->>'dispenserToPay' as on from ops.settings where key = 'ops'`);
  if (st?.on === 'false') return null;
  const { rows: [start] } = await pool.query<{ day: string | null }>(AWAITING_START_SQL);
  const { rows: [o] } = await pool.query<{ ref: string; charge: string; paid: string; awaiting: boolean; account: boolean }>(
    `select o.ref, o.charge::text as charge,
            (select coalesce(sum(p.amount), 0) from ops.payments p where p.order_id = o.id and p.reverses_id is null
               and not exists (select 1 from ops.payments x where x.reverses_id = p.id))::text as paid,
            exists (select 1 from ops.payments p left join ops.bank_matches bm on bm.payment_id = p.id
                     where p.order_id = o.id and p.reverses_id is null and not p.from_credit
                       and not exists (select 1 from ops.payments x where x.reverses_id = p.id)
                       and lower(regexp_replace(p.method, ' *[(]driver[)]$', '', 'i')) = any($2::text[])
                       and $3::date is not null and p.paid_on >= $3::date
                       and (bm.payment_id is null or bm.state <> 'confirmed')) as awaiting,
            (coalesce(c.profile->>'paymentTerms', '') = 'statement'
              or coalesce((select max(l.payment_terms) from ops.zoho_customer_links l where l.customer_id = o.customer_id), 0) > 0) as account
       from ops.orders o
       left join ops.customers c on c.id = o.customer_id
      where o.id = $1 and o.invoice_id is null and o.charge > 0 and o.status <> 'cancelled'
        and exists (select 1 from ops.workshop_repairs w where w.cancelled_at is null and w.return_order_id = o.id)`,
    [orderId, BANK_METHODS.map((m) => m.toLowerCase()), start?.day ?? null]);
  if (!o) return null;
  const total = Math.round(Number(o.charge) * 100) / 100;
  const due = Math.max(0, Math.round((total - (Number(o.paid) || 0)) * 100) / 100);
  return { invoice: String(o.ref).slice(0, 60), of: 'order', due, total, state: o.account ? 'account' : due > 0.004 ? 'due' : 'paid', awaitingBank: !!o.awaiting };
}

/**
 * The Driver App customer an order stops at (v83). An account with one
 * address is itself, with its own bottle position. A rental with more
 * than one: the main address is the account (OPS-<id>) and each other
 * address its own customer (OPS-<id>:<address>), named for the company
 * and the address, each with the bottles at that door; together they
 * add up to the account's position.
 */
/**
 * v107 (WT-14): what stops a job reaching the phone before it is sent.
 * The Driver App lists a job under its customer, and refuses a customer
 * with no address — so a job for one was set aside where no technician
 * or driver could see it, and the office read "dispatched". Asked first,
 * so the order is never marked sent when it cannot be.
 */
export function addressProblem(customer: CustomerRow, site: string | null): string | null {
  const stops = stopsFor(customer);
  const stop = stops.find((s) => s.site === site) ?? stops[0];
  const where = String(stop?.source.address ?? '').trim();
  if (where) return null;
  return `${customer.name} has no address on their record, so the Driver App cannot list the job. Add the address, then send it again.`;
}

export async function stopFor(customer: CustomerRow, site: string | null, accountBalance: number | null) {
  const stops = stopsFor(customer);
  /* An address since taken off the account: the main address. */
  const stop = stops.find((s) => s.site === site) ?? stops[0]!;
  const balance = stops.length === 1
    ? accountBalance
    : stopBalance(await bottleBalancesBySite(customer.id), stop.site, stops);
  return {
    externalId: driverApp.externalIdFor(stop.source.id),
    balance,
    wire: driverApp.customerToWire(stop.source, balance, await placeLabel(stop.source))
  };
}

/**
 * The office changed a customer while an order of theirs is out with a
 * driver or technician: send the customer again, so the phone has the
 * new email (the delivery note goes there with one tap), phone, name or
 * address before the delivery is signed. Without this an email added
 * after the dispatch reached the phone only with the next order.
 *
 * Fire and forget: the office's save never waits on the Driver App. A
 * customer with nothing out is not sent at all. Returns how many stops
 * were sent (one per delivery address with an order out).
 */
export async function refreshOpenStops(customerId: string): Promise<number> {
  if (!driverApp.driverAppConfigured()) return 0;
  const { rows } = await pool.query<{ site: string | null }>(
    `select distinct site from ops.orders where customer_id = $1 and status = 'dispatched'`,
    [customerId]
  );
  if (!rows.length) return 0;
  const customer = await findCustomer(customerId);
  if (!customer) return 0;
  const balances = await balancesFor(customerId);
  const wires = new Map<string, ReturnType<typeof driverApp.customerToWire>>();
  for (const r of rows) {
    const stop = await stopFor(customer, r.site ?? null, balances?.bottles.balance ?? null);
    wires.set(stop.externalId, stop.wire);
  }
  const sent = await driverApp.forward('/integrations/customers', { customers: [...wires.values()] }, LEASH.long.customer);
  if (!sent.ok) console.error(`[customer refresh] ${customer.name}: ${sent.error ?? `HTTP ${sent.status}`}`);
  return sent.ok ? wires.size : 0;
}

export interface SendResult {
  order: OrderRow;
  customer: CustomerRow;
  customerSent: ForwardResult;
  /** No answer, or a broken one, from the customer send: the order was not tried. */
  customerFailed: boolean;
  /** The Driver App answered the customer send with a refusal (the order still goes). */
  customerRefused: string | null;
  sent: ForwardResult | null;
  parked: boolean;
  delivered: boolean;
}

const LEASH = {
  /* Somebody is watching: two tries inside ten seconds, then an honest answer. */
  short: { customer: { attempts: 2, timeoutMs: 5_000, totalMs: 6_000 }, order: { attempts: 2, timeoutMs: 6_000, totalMs: 10_000 } },
  /* Nobody is watching: the sweep may take its time. */
  long: { customer: { attempts: 3, timeoutMs: 15_000, totalMs: 40_000 }, order: { attempts: 3, timeoutMs: 15_000, totalMs: 60_000 } }
};

async function record(orderId: string, confirmed: boolean, error: string | null, payment?: DriverPayment | null): Promise<OrderRow> {
  /* Stage C (S2): what the Driver App now has as the order's To pay (it takes it whether or not the driver has started). */
  const tookPay = confirmed && payment !== undefined;
  const { rows } = await pool.query<OrderRow>(
    `update ops.orders
        set driver_app_attempts = driver_app_attempts + 1,
            driver_app_error = $2,
            driver_app_confirmed_at = case when $3 then now() else driver_app_confirmed_at end,
            driver_payment = case when $4 then $5::jsonb else driver_payment end,
            driver_payment_sent_at = case when $4 then now() else driver_payment_sent_at end,
            driver_payment_checked_at = case when $4 then now() else driver_payment_checked_at end,
            driver_payment_tried_at = case when $4 then null else driver_payment_tried_at end
      where id = $1
      returning ${ORDER_COLUMNS}`,
    [orderId, error, confirmed, tookPay, tookPay && payment ? JSON.stringify(payment) : null]
  );
  return rows[0]!;
}

/**
 * Send one order (customer first) and record the outcome. The order's
 * status is not touched here: the route marks it dispatched before the
 * send, and the sweep only ever sends what is already dispatched.
 */
export async function sendToDriverApp(orderId: string, leash: 'short' | 'long'): Promise<SendResult> {
  const { rows } = await pool.query<OrderRow>(`select ${ORDER_COLUMNS} from ops.orders where id = $1`, [orderId]);
  const order = rows[0];
  if (!order) throw notFound('That order');
  const customer = await findCustomer(order.customer_id);
  if (!customer) throw notFound('That order’s customer');
  const { payload, stop } = await buildPayload(order, customer);
  const l = LEASH[leash];

  /* ── The customer goes first ─────────────────────────────────────
     The Driver App sets aside any order for a customer it has never
     been sent. Sent with every dispatch, the customer also arrives with
     their latest address and bottle position; a repeat is harmless. */
  const customerSent = await driverApp.forward(
    '/integrations/customers',
    { customers: [stop.wire] },
    l.customer
  );
  if (!customerSent.ok && (customerSent.status === 0 || customerSent.status >= 500)) {
    const updated = await record(orderId, false, `customer not sent: ${customerSent.error ?? `HTTP ${customerSent.status}`}`);
    return { order: updated, customer, customerSent, customerFailed: true, customerRefused: null, sent: null, parked: false, delivered: false };
  }
  const customerRefused = customerSent.ok
    ? null
    : String((customerSent.body as { error?: unknown } | null)?.error ?? `HTTP ${customerSent.status}`);

  const sent = await driverApp.forward('/integrations/orders', payload, l.order);
  /* Received is not the same as listed. "exception_queued" is the
     Driver App saying it could not match the customer and set the
     order aside, where no driver or technician will see it. */
  const parked = sent.ok && (sent.body as { status?: unknown } | null)?.status === 'exception_queued';
  const delivered = sent.ok && !parked;
  /* A 409 is the Driver App saying it has the order and somebody has
     started or finished it: it is there, which is what "confirmed"
     means. v135: but not as changed — kept on the order in the Driver
     App's own words, so every screen says it until the next change, not
     only the one that sent it. */
  const confirmed = delivered || sent.status === 409;
  const error = delivered ? null
    : parked ? (customerRefused ? `the Driver App refused the customer's details (${customerRefused}), so it set the job aside` : 'set aside by the Driver App: customer not matched')
    : sent.status === 409
      ? `${String((sent.body as { error?: unknown } | null)?.error ?? 'The driver has already started this order; the change was not applied.')} Phone them.`.slice(0, 500)
    : sent.error ?? `HTTP ${sent.status}`;
  const updated = await record(orderId, confirmed, error, (payload as { payment?: DriverPayment | null }).payment);
  return { order: updated, customer, customerSent, customerFailed: false, customerRefused, sent, parked, delivered };
}

/**
 * The sweep: every dispatched order the Driver App has not confirmed is
 * sent again, and Management is told once when one has been waiting
 * longer than ALERT_MINUTES. Returns what it did, for the log.
 */
export async function resendUnconfirmed(): Promise<{ tried: number; confirmed: number; alerted: number }> {
  /* v135: three days from when it was last sent or changed (a change to a
     dispatched order is an event "to dispatched"), not from when it was
     raised: an order raised a week ahead, or amended on its day, is
     waited for as long as one raised today. */
  const { rows } = await pool.query<{ id: string; ref: string; name: string; customer_id: string; source: string; last_sent: Date; attempts: number }>(
    `select o.id, o.ref, c.name, o.customer_id, o.source, o.driver_app_attempts as attempts, s.last_sent
       from ops.orders o join ops.customers c on c.id = o.customer_id
       cross join lateral (select coalesce(max(e.at), o.updated_at) as last_sent
                             from ops.order_events e where e.order_id = o.id and e.to_status = 'dispatched') s
      where o.status = 'dispatched' and o.driver_app_confirmed_at is null
        and s.last_sent > now() - interval '3 days'
        and o.updated_at < now() - interval '15 seconds'
      order by o.updated_at
      limit 25`
  );
  let confirmed = 0, alerted = 0;
  for (const r of rows) {
    let outcome: SendResult | null = null;
    try { outcome = await sendToDriverApp(r.id, 'long'); }
    catch (e) { console.error(`[dispatch sweep] ${r.ref}`, e); }
    if (outcome && (outcome.delivered || outcome.sent?.status === 409)) { confirmed++; continue; }
    const waitedMin = (Date.now() - new Date(r.last_sent).getTime()) / 60_000;
    if (waitedMin >= ALERT_MINUTES) {
      const title = `${r.ref} has not reached the Driver App · ${r.name}`;
      const { rows: seen } = await pool.query(`select 1 from ops.notifications where title = $1 limit 1`, [title]);
      if (!seen.length) {
        await notify(null, null, {
          category: 'exceptions',
          title,
          lines: [
            `Sent ${r.attempts + 1} time${r.attempts + 1 === 1 ? '' : 's'} over ${Math.round(waitedMin)} minutes; the server keeps trying every minute for three days.`,
            `Last answer: ${outcome?.order.driver_app_error ?? 'no answer'}.`,
            'Check that Puriflow Logistics is up (its address in Render), or phone the driver with the order.'
          ],
          entity: 'order', entityId: r.id, customerId: r.customer_id, serviceLine: r.source
        });
        alerted++;
      }
    }
  }
  return { tried: rows.length, confirmed, alerted };
}

/**
 * Stage C (S2, the review of v216.11.1): To pay kept up to date on the phones. What the driver is shown to take is read
 * from the order's invoice when the order is sent; the invoice can change after that — a payment or an EFT recorded, a
 * Zoho balance, a credit note, the invoice voided or unlinked. Each minute, every order out with a driver has its To pay
 * read again (its turn by when it was last compared, PAY_BATCH at a time) and, when it differs from what the Driver App
 * was given (or the Driver App was never given one: an order sent before this release), only the To pay is sent
 * (POST /integrations/orders/payment: nothing else about the order changes, so an order the driver has started takes it
 * too, and nobody is told the order changed). A Driver App without that door yet is left alone until the next start.
 */
const PAY_BATCH = 40;
/* Stage C round 2: a Driver App without the door (an older one answers 401 or 404), or one refusing Ops' signature, is
   asked again a quarter of an hour later — not every minute, and not only after Ops restarts. One check at a time: a
   minute's check still running (a slow Driver App) is never joined by the next. */
const PAY_DOOR_RETRY_MS = 15 * 60_000;
let payDoorClosedUntil = 0;
let payRunning = false;
const payKey = (p: DriverPayment | null | undefined) =>
  p ? JSON.stringify([p.invoice, Math.round(Number(p.due) * 100), Math.round(Number(p.total) * 100), p.state, !!p.awaitingBank, p.of ?? 'invoice']) : 'none';
export interface ToPayCheck { checked: number; sent: number; failed: number; due: number; gone: number; stopped: string | null }
export async function refreshToPay(limit = PAY_BATCH): Promise<ToPayCheck> {
  const none: ToPayCheck = { checked: 0, sent: 0, failed: 0, due: 0, gone: 0, stopped: null };
  if (payRunning || Date.now() < payDoorClosedUntil || !driverApp.driverAppConfigured()) return none;
  payRunning = true;
  try {
    /* Whose turn: an order the Driver App was never given a To pay for, then one whose invoice changed or took a payment
       since it was last compared, then the rest by when they were last compared; one that failed in the last quarter of an
       hour after all of them (still tried each minute, last, so it never holds up the rest). */
    const { rows } = await pool.query<{ id: string; ref: string; invoice_id: string | null; customer_id: string; driver_payment: DriverPayment | null; sent_at: Date | null }>(
      `select o.id, o.ref, o.invoice_id, o.customer_id, o.driver_payment, o.driver_payment_sent_at as sent_at
         from ops.orders o left join ops.invoices i on i.id = o.invoice_id
        where o.status = 'dispatched' and o.driver_app_confirmed_at is not null
          and (o.invoice_id is not null or o.driver_payment is not null or o.driver_payment_sent_at is null
               /* G6-pay: a priced order with no invoice, sent before the phone was given its own To pay, is compared too. */
               or (o.invoice_id is null and o.charge > 0))
        order by case when o.driver_payment_tried_at > now() - interval '15 minutes' then 3
                      when o.driver_payment_sent_at is null then 0
                      when o.driver_payment_checked_at is null or i.updated_at > o.driver_payment_checked_at
                        or exists (select 1 from ops.payments p where p.invoice_id = o.invoice_id and p.created_at > o.driver_payment_checked_at)
                        or exists (select 1 from ops.payments p where p.order_id = o.id and p.created_at > o.driver_payment_checked_at) then 1
                      else 2 end,
                 o.driver_payment_tried_at nulls first, o.driver_payment_checked_at nulls first, o.updated_at
        limit $1`, [limit]);
    const out: ToPayCheck = { ...none };
    const mark = (id: string, took: boolean, pay: DriverPayment | null) => pool.query(
      `update ops.orders set driver_payment_checked_at = now(), driver_payment_tried_at = null,
              driver_payment = case when $2 then $3::jsonb else driver_payment end,
              driver_payment_sent_at = case when $2 then now() else driver_payment_sent_at end
        where id = $1`, [id, took, pay ? JSON.stringify(pay) : null]);
    /* A send that did not reach it: the order's turn kept (it is not marked compared), behind the others of its turn. */
    const failedSend = (id: string) => pool.query(`update ops.orders set driver_payment_tried_at = now() where id = $1`, [id]);
    for (const r of rows) {
      out.checked++;
      let now: DriverPayment | null;
      try {
        const customer = await findCustomer(r.customer_id);
        now = await paymentFor({ invoice_id: r.invoice_id, id: r.id }, { profile: customer?.profile ?? {} });
      } catch (e) {
        out.failed++;
        console.error(`[to pay] ${r.ref}: not read (${(e as Error)?.message ?? e})`);
        await failedSend(r.id);   /* behind the others; one that cannot be read never holds up the rest */
        continue;
      }
      if (r.sent_at && payKey(now) === payKey(r.driver_payment)) { await mark(r.id, false, null); continue; }
      const res = await driverApp.forward('/integrations/orders/payment', { externalReference: r.ref, payment: now }, LEASH.short.order);
      const st = String((res.body as { status?: unknown } | null)?.status ?? '');
      if (res.ok && ['updated', 'unchanged', 'done', 'not_found'].includes(st)) {
        /* not_found: the Driver App no longer has the order (erased there): nothing to update; kept as given, so it is not
           asked again until its To pay changes. */
        if (st === 'not_found') out.gone++; else { out.sent++; if (now?.state === 'due') out.due++; }
        await mark(r.id, true, now);
        continue;
      }
      if (!st && (res.status === 401 || res.status === 404)) {
        payDoorClosedUntil = Date.now() + PAY_DOOR_RETRY_MS;
        out.stopped = `the Driver App answered HTTP ${res.status} (${String((res.body as { error?: unknown } | null)?.error ?? 'no To pay door')}); asked again in 15 minutes`;
        break;
      }
      const refusal = (res.body as { error?: unknown } | null)?.error;
      if ((res.status === 400 || res.status === 422) && typeof refusal === 'string') {
        /* The Driver App's own refusal of this To pay: kept as given so it is not sent every minute; said once in the log. */
        out.failed++;
        console.error(`[to pay] ${r.ref}: refused by the Driver App (HTTP ${res.status}: ${refusal.slice(0, 200)})`);
        await mark(r.id, true, now);
        continue;
      }
      /* Not answered (a timeout, 5xx), or turned away before the Driver App (a proxy's 403, 408, 413, 429…): nothing
         recorded as given; this order to the back of its turn, the rest next minute. */
      out.failed++;
      out.stopped = `the Driver App did not take it (${res.error ?? `HTTP ${res.status}`}); tried again next minute`;
      await failedSend(r.id);
      break;
    }
    return out;
  } finally {
    payRunning = false;
  }
}
/** For the tests: forget a closed door. */
export const reopenToPayDoor = () => { payDoorClosedUntil = 0; };

/** Starts the sweep; returns the handle so tests and shutdown can stop it. */
export function startDispatchSweep(): NodeJS.Timeout | null {
  if (!(SWEEP_SECONDS > 0)) return null;
  const t = setInterval(() => {
    void resendUnconfirmed()
      .then((n) => n.tried && console.log(`[dispatch sweep] tried ${n.tried}, confirmed ${n.confirmed}, alerted ${n.alerted}`))
      .catch((e) => console.error('[dispatch sweep] failed', e))
      .then(() => refreshToPay())
      .then((n) => n && (n.sent || n.failed || n.gone || n.stopped) && console.log(`[to pay] checked ${n.checked}, sent ${n.sent} (${n.due} with an amount due), not on the Driver App ${n.gone}, failed ${n.failed}${n.stopped ? `; stopped: ${n.stopped}` : ''}`))
      .catch((e) => console.error('[to pay] failed', e));
  }, SWEEP_SECONDS * 1000);
  t.unref();
  return t;
}
export type { PoolClient };
