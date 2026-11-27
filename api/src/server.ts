import './tz.js';
import { startInvoiceWork } from './services/invoiceWork.js';
import { createApp } from './app.js';
import { config } from './config.js';
import { pool, closePool } from './db/pool.js';
import { migrate } from './db/migrate.js';
import { bootstrap } from './db/bootstrap.js';
import { pruneKeys } from './lib/idempotency.js';
import { pruneSessions } from './auth/session.js';
import { pruneDevices } from './auth/devices.js';
import { pruneRewards } from './auth/rewardsSession.js';
import { startDispatchSweep } from './services/dispatch.js';
import { startNudges } from './services/nudges.js';
import { startBootTasks } from './services/bootTasks.js';
import { seedLibrary } from './routes/library.js';
import { seedSops } from './services/sops.js';
import { ensureLedger } from './services/stockLedger.js';
import { ledgerDryRun } from './routes/inventory.js';
import { startAutoDispatch } from './services/autoDispatch.js';
import { startZohoSync } from './services/zoho.js';
import { startRentalChanges } from './services/zohoRentals.js';
import { startZohoQuotes } from './services/zohoQuotes.js';
import { startCreditCheck } from './services/creditCheck.js';
import { startPaymentCheck } from './services/paymentCheck.js';
import { startOwingRefresh } from './services/owing.js';
import { checkMailOnStart } from './services/mail.js';
import { startQuotationExpiry } from './services/quotations.js';
import { startStatementReminder } from './services/statementReminder.js';
import { startExpiryReminders } from './services/fleetExpiry.js';
import { startCompanyMeasuring } from './services/roadDistance.js';
import { vatCorrectionWords } from './services/vatCorrection.js';
import { volumePriceWords } from './services/volumePrices.js';
import { startSignedDocumentRecovery } from './services/signedDocuments.js';
import { startIntegrityCheck } from './services/integrity.js';
import { recipeGaps, recipeGapLists, recipeGapWords } from './services/recipeCoverage.js';
import { startProductionWeek } from './services/productionWeek.js';
import { startWorkshopAuto } from './services/workshopAuto.js';
import { resetCodeMissing } from './auth/resetCode.js';
import { vaultOn } from './auth/vault.js';
import { checkTools } from './services/assistant/chat.js';

/**
 * Migrations run at boot, under an advisory lock.
 *
 * The alternative is a shell on the host after every deploy, which is
 * a paid feature on some plans and a step somebody eventually forgets
 * — and a forgotten migration is an app that half works. The lock is
 * what makes it safe when Render starts a second instance before the
 * first has finished. Set RUN_MIGRATIONS_ON_BOOT=false to take it back
 * into your own hands.
 */
if (process.env.RUN_MIGRATIONS_ON_BOOT !== 'false') {
  try {
    const n = await migrate();
    if (n) console.log(`[ops-api] ${n} migration(s) applied`);
    /* v216.10.5: a table added since gets the change counter's trigger (services/dataVersion.ts). */
    const { ensureDataVersionTriggers } = await import('./services/dataVersion.js');
    const added = await ensureDataVersionTriggers().catch((e) => { console.error('[ops-api] change counter', e); return 0; });
    if (added) console.log(`[ops-api] change counter on ${added} table(s)`);
  } catch (err) {
    console.error('[ops-api] migrations failed; refusing to start against a schema we do not know', err);
    process.exit(1);
  }
}
/* v216.10.5 (Stage C): "not changed" is answered only while every table it counts has its trigger, checked now and
   every five minutes; otherwise every list is built in full, as before (services/dataVersion.ts). */
{
  const { checkDataVersionCoverage } = await import('./services/dataVersion.js');
  const say = (r: { ok: boolean; missing: string[] }) => {
    if (!r.ok) console.error(`[ops-api] change counter off: ${r.missing.length ? `no trigger on ${r.missing.slice(0, 10).join(', ')}` : 'not readable'}; lists are built in full`);
  };
  say(await checkDataVersionCoverage());
  setInterval(() => { void checkDataVersionCoverage().then(say); }, 5 * 60_000).unref();
}

/* The branches and, on a brand-new system, the first Management login —
   see db/bootstrap.ts for why this is safe on every start. A bad
   BOOTSTRAP_PASSWORD is reported and the server still starts: the office
   can fix the setting without the whole system being down meanwhile. */
if (process.env.BOOTSTRAP_ON_BOOT !== 'false') {
  try {
    for (const line of await bootstrap()) console.log(`[ops-api] ${line}`);
  } catch (err) {
    console.error('[ops-api] first-login setup failed:', err instanceof Error ? err.message : err);
  }
}

/* v192.11: whether the owner's password manager keeps anything (the setting's name only, never its value). */
console.log(vaultOn() ? '[ops-api] password manager: on' : '[ops-api] password manager: off (PASSWORD_VAULT_KEY is not set)');

/* Puriflow Rewards (14 November 2026): its integrity checks' counts in the log at start and every hour — counts and
   internal ids only (services/rewards/checks.ts). */
{
  const { logRewardsChecks } = await import('./services/rewards/checks.js');
  const run = () => void logRewardsChecks().catch((e) => console.error('[rewards checks] could not run:', e instanceof Error ? e.message : e));
  run();
  setInterval(run, 60 * 60_000).unref();
  /* The one-time +5 goodwill stamps (the owner, 21 November 2026): the dry run's counts at every start; the run only
     when REWARDS_GOODWILL=apply (or =reverse to undo it) is set; once per card, never again (services/rewards/goodwill.ts). */
  /* A reward not used the day it was unlocked lapses (the owner, 22 November 2026): at start and every hour after. */
  const { lapseRewards } = await import('./services/rewards/ledger.js');
  const lapse = () => void pool.connect().then(async (c) => {
    try {
      await c.query('begin');
      const n = await lapseRewards(c);
      await c.query('commit');
      if (n) console.log(`[rewards lapse] ${n} rewards not used the day they were unlocked`);
    } catch (e) { await c.query('rollback').catch(() => undefined); throw e; } finally { c.release(); }
  }).catch((e) => console.error('[rewards lapse] could not run:', e instanceof Error ? e.message : e));
  lapse();
  setInterval(lapse, 60 * 60_000).unref();
  /* Migration 276 (the owner, 22 Nov): Rewards leads' addresses moved from the notes into the Address field — how many
     moved and the references of any left in the notes (references only, never an address). */
  void pool.query<{ moved: string; left: string; refs: string[] }>(
    `select (select count(*) from ops.audit_log where entity = 'follow_up' and field = 'address' and user_name = 'Puriflow Ops (migration 276)')::text as moved,
            count(*)::text as left, coalesce(array_agg(ref order by ref) filter (where ref is not null), '{}') as refs
       from ops.follow_ups where origin = 'lead' and origin_id like 'rewards:%' and coalesce(lead_address, '') = '' and notes like '%. Address: %'`)
    .then(({ rows: [r] }) => console.log(`[lead addresses] moved into the Address field ${r!.moved}; left in the notes ${r!.left}${Number(r!.left) ? ` (${r!.refs.slice(0, 20).join(' ')})` : ''}`))
    .catch((e) => console.error('[lead addresses] could not count:', e instanceof Error ? e.message : e));
  const { goodwillAtStart } = await import('./services/rewards/goodwill.js');
  void goodwillAtStart().catch((e) => console.error('[rewards goodwill] could not run:', e instanceof Error ? e.message : e));
}

/* v199.1: whether Anthropic takes Clara's look-ups, in the log before anyone asks her (chat.ts checkTools). */
void checkTools().then((r) => {
  if (!r) console.log('[clara] off: ANTHROPIC_API_KEY is not set');
  else if (r.ok) console.log(`[clara] on: Anthropic takes all ${r.tools} look-ups (${r.tokens} tokens with the first question)`);
  else console.error(`[clara] Anthropic refused the look-ups: ${r.why}`);
}).catch((err) => console.error('[clara] the look-up check failed:', err instanceof Error ? err.message : err));

/* v120: the documents the office sends customers, loaded once on a new system. */
if (process.env.BOOTSTRAP_ON_BOOT !== 'false') {
  try {
    for (const line of await seedLibrary()) console.log(`[ops-api] ${line}`);
  } catch (err) {
    console.error('[ops-api] the documents could not be loaded:', err instanceof Error ? err.message : err);
  }
  /* v192.12: the SOPs Ops ships, loaded as drafts for a Senior Manager to approve. */
  try {
    for (const line of await seedSops()) console.log(`[ops-api] ${line}`);
  } catch (err) {
    console.error('[ops-api] the SOPs could not be loaded:', err instanceof Error ? err.message : err);
  }
}

/* v165 (Phase 2 · A): the stock ledger, built once from the records on the first start after its migration, then
   checked against the screens' own sums (the dry run), as the owing was in v163. A fault here never stops the server. */
if (process.env.BOOTSTRAP_ON_BOOT !== 'false') {
  try {
    const built = await ensureLedger();
    if (built) {
      console.log(`[ledger] ${built}`);
      const check = await ledgerDryRun(null, 'first start');
      console.log(`[ledger] dry run: ${check.compared} figures compared with the screens, ${check.differ} differ`);
    }
  } catch (err) {
    console.error('[ledger] could not be built:', err instanceof Error ? err.message : err);
  }
}

/* v168: made products whose recipe lacks its bottle, cap, label or wrap, said once at start (Production lists them). */
if (process.env.BOOTSTRAP_ON_BOOT !== 'false') {
  try {
    const gaps = await recipeGaps();
    console.log(`[recipes] ${recipeGapWords(gaps)}`);
    for (const line of recipeGapLists(gaps)) console.log(`[recipes] ${line}`);
  } catch (err) {
    console.error('[recipes] could not be checked:', err instanceof Error ? err.message : err);
  }
}

/* v175: what the VAT and 3 km corrections moved, and the bills before them, said once at start (counts and totals). */
if (process.env.BOOTSTRAP_ON_BOOT !== 'false') {
  try {
    for (const line of await vatCorrectionWords()) console.log(`[v175] ${line}`);
  } catch (err) {
    console.error('[v175] could not be counted:', err instanceof Error ? err.message : err);
  }
}

/* v204: the Branded Water volume prices Ops charges at each branch against its own table, said once at start (the Zoho
   price lists and the till's Price 2 and 3 are built from that table). */
if (process.env.BOOTSTRAP_ON_BOOT !== 'false') {
  try {
    for (const line of await volumePriceWords()) console.log(`[volume prices] ${line}`);
  } catch (err) {
    console.error('[volume prices] could not be read:', err instanceof Error ? err.message : err);
  }
}

const app = createApp();
const server = app.listen(config.port, () => {
  console.log(
    `[ops-api] listening on ${config.port} (${config.env}) — origins: ${config.corsOrigins.join(', ')}`
  );
  if (!config.cookieSecure && config.env === 'production') {
    console.warn('[ops-api] WARNING: SESSION_COOKIE_SECURE is off in production. The session cookie will travel in the clear.');
  }
  if (resetCodeMissing) {
    console.warn('[ops-api] PASSWORD_RESET_CODE is not set: office password resets are refused until it is.');
  }
  /* v104: whether a fault reaches Sentry — said once, never the value. */
  console.log(config.sentryDsn ? '[ops-api] Sentry alerts on' : '[ops-api] Sentry alerts off — set SENTRY_DSN on this service to turn them on');
});

/* Housekeeping, once a day, in-process. A cron service for one DELETE
   would be a second thing to pay for and to watch. */
const housekeeping = () => {
  void pruneKeys()
    .then((n) => n && console.log(`[ops-api] pruned ${n} idempotency keys`))
    .catch((e) => console.error('[ops-api] prune failed', e));
  void pruneRewards()
    .then((n) => n && console.log(`[ops-api] pruned ${n} old Rewards tokens and request keys`))
    .catch((e) => console.error('[ops-api] Rewards prune failed', e));
  void pruneSessions()
    .then((n) => n && console.log(`[ops-api] pruned ${n} expired sessions`))
    .catch((e) => console.error('[ops-api] session prune failed', e));
  /* A registered device nobody has used for six months comes off the list (auth/devices.ts). */
  void pruneDevices()
    .then((n) => n && console.log(`[ops-api] ${n} unused device(s) taken off the list`))
    .catch((e) => console.error('[ops-api] device prune failed', e));
};
/* Once soon after start, then daily: a service restarted on every deploy
   would otherwise never reach its first daily tick. */
setTimeout(housekeeping, 15_000).unref();
/* Unconfirmed dispatches are re-sent by the server itself (services/dispatch.ts). */
startDispatchSweep();
/* v90: the office's nudges, at the three times Management set (services/nudges.ts). */
startNudges();
/* v96: one-time jobs a migration left for after the deploy (services/bootTasks.ts). */
startBootTasks();
/* v99: automatic dispatch on the office's day, when the Admin has chosen it (services/autoDispatch.ts). */
startAutoDispatch();
/* v101: a quotation past its Valid until moves to Expired by itself (services/quotations.ts). */
startQuotationExpiry();
/* v133: Zoho Billing's invoices, read every hour once a Senior Manager has connected it (services/zoho.ts). */
startZohoSync();
/* Stage 2B: a rental's price increase goes to Zoho once the invoice its notice allows is the next one. */
startRentalChanges();
/* Stage 2D: each book's quotes read from Zoho, and Ops' own made there. */
startZohoQuotes();
/* v189: once after this deploy, the credits held before it checked: the same money twice reversed, the rest to review. */
startCreditCheck();
/* v190: payments that look recorded twice, and ones on an invoice already paid, listed for a person (never changed by Ops). */
startPaymentCheck();
/* v178: every Zoho invoice becomes its work (services/invoiceWork.ts). */
startInvoiceWork();
/* v163: each rental month and every account's owing, worked out on the server (services/owing.ts). */
startOwingRefresh();
/* v143: on the 1st, Management told once that the month's statements are ready (services/statementReminder.ts). */
startStatementReminder();
/* v143: a van's disc or service, a driver's licence or PrDP: Management told 30 and 7 days before, and when passed. */
startExpiryReminders();
/* v143: the companies on the books measured by road once, when the Google Maps key is set (services/roadDistance.ts). */
startCompanyMeasuring();
/* v168: the week's production list in each branch's team chat, Monday from 07:00 (services/productionWeek.ts). */
startProductionWeek();
/* v192.2: orders sent to the Workshop by themselves when their day comes near (services/workshopAuto.ts). */
startWorkshopAuto();
/* v138: every rental's other branches, brought up to date once at start (Dainfern sees every rental). */
void (async () => {
  const { refreshShares } = await import('./services/shares.js');
  const { withTransaction } = await import('./db/pool.js');
  const n = await withTransaction((c) => refreshShares(c));
  if (n) console.log(`[shares] ${n} rental${n === 1 ? '' : 's'} brought up to date`);
})().catch((e) => console.error('[shares] not brought up to date', e));
/* v135: the signed notes and job cards the Driver App closed and the office does not have yet (services/signedDocuments.ts). */
startSignedDocumentRecovery();
/* v135: the office's own invariants, counted once after start and said in the log (services/integrity.ts). */
startIntegrityCheck();
/* v195.1: the open Zoho invoices the one owing rule reads differently, said once in the log (routes/invoices.ts). */
setTimeout(() => {
  void import('./routes/invoices.js').then((m) => m.logOwingReadAgain())
    .catch((e) => console.error('[invoices] the start-up reading could not run:', e instanceof Error ? e.message : e));
}, 75_000).unref();
/* v196: what suppliers still owe on part-received orders, said once in the log (order refs and counts only). */
setTimeout(() => {
  void import('./routes/inventory.js').then((m) => m.logSupplierOwed())
    .catch((e) => console.error('[owed] the start-up reading could not run:', e instanceof Error ? e.message : e));
}, 80_000).unref();
/* v214 (Inventory release 1): the ten stock invariants, each a count, said once in the log with the records behind any
   that is not 0 (ids only); and once a day Management is told what the stock exception list holds. */
setTimeout(() => {
  void import('./services/inventoryChecks.js').then((m) => m.logInventoryInvariants())
    .catch((e) => console.error('[invariants] the start-up reading could not run:', e instanceof Error ? e.message : e));
}, 85_000).unref();
void import('./services/inventoryChecks.js').then((m) => m.startStockExceptionNotice())
  .catch((e) => console.error('[stock notice] could not start:', e instanceof Error ? e.message : e));
/* v215 (Inventory release 2): the checks before the stage's release (the audit plan's §7), each a count, said once with
   the records behind any that is not 0 (ids only). */
setTimeout(() => {
  void import('./routes/inventory.js').then((m) => m.logStockReleaseChecks())
    .catch((e) => console.error('[release checks] the start-up reading could not run:', e instanceof Error ? e.message : e));
}, 95_000).unref();
/* v215.2 (release 6b): the Settings completeness and the recipe costing completeness, each check a count with the ids
   behind it (never a name); and ARCH-1, every account ever ended "Removed in the office app", by id and day (log only). */
setTimeout(() => {
  void import('./routes/inventory.js').then((m) => m.logInventorySettingsChecks())
    .catch((e) => console.error('[settings completeness] the start-up reading could not run:', e instanceof Error ? e.message : e));
}, 100_000).unref();
/* v74: stock movements whose words still name a customer (should be 0; references only, never a name). */
/* SiteVision Phase 4: every completed installation whose card is not on its record — written now as it would have been
   when it came in, and counted (0, or listed with why). */
setTimeout(() => {
  void (async () => {
    const { sweepInstallations, removalsOutOfStep, SWEEPER } = await import('./services/installDone.js');
    const r = await sweepInstallations(SWEEPER);
    console.log(`[installed] completed installations written onto their records now: ${r.written.length}${r.written.length ? ` (${r.written.slice(0, 10).join(', ')})` : ''}`
      + `; not written: ${r.left.length}${r.left.length ? ` (${r.left.slice(0, 10).map((x) => `${x.ref}: ${x.why}`).join('; ')})` : ''}`);
    /* The ninth and tenth reviews: a card raised before a main system was taken off is told from one raised after by the
       removal's time; a record where removals and moved-up systems are out of step is counted (0, or listed). */
    const out = await removalsOutOfStep();
    console.log(`[installed] records whose main-system removals and moved-up systems are out of step: ${out[0]?.total ?? 0}${out.length ? ` (${out.slice(0, 10).map((x) => x.id).join(', ')})` : ''}`);
  })().catch((e) => console.warn(`[installed] the start-up check did not run: ${(e as Error).message}`));
}, 131_000).unref();
/* …and every hour after: a write refused when its answer came (the rules not built, a guard) is tried again by itself. */
setInterval(() => {
  void (async () => {
    const { sweepInstallations, SWEEPER } = await import('./services/installDone.js');
    const r = await sweepInstallations(SWEEPER);
    if (r.written.length || r.left.length) console.log(`[installed] hourly: written ${r.written.length}${r.written.length ? ` (${r.written.slice(0, 10).join(', ')})` : ''}; not written: ${r.left.length}${r.left.length ? ` (${r.left.slice(0, 10).map((x) => `${x.ref}: ${x.why}`).join('; ')})` : ''}`);
  })().catch((e) => console.warn(`[installed] the hourly check did not run: ${(e as Error).message}`));
}, 60 * 60_000).unref();
setTimeout(() => {
  void import('./services/moveOrigin.js').then((m) => m.logStockWords())
    .catch((e) => console.error('[stock words] the start-up reading could not run:', e instanceof Error ? e.message : e));
}, 107_000).unref();
/* SiteVision Phase 3: the evaluations' parts against the stock book (counts and references, never a name). */
setTimeout(() => {
  void import('./services/siteSurveyParts.js').then((m) => m.logSurveyParts())
    .catch((e) => console.error('[site evaluation parts] the start-up reading could not run:', e instanceof Error ? e.message : e));
}, 105_000).unref();
setTimeout(() => {
  void import('./services/archReadings.js').then((m) => m.logRemovedInOfficeApp())
    .catch((e) => console.error('[arch-1] the start-up reading could not run:', e instanceof Error ? e.message : e));
}, 30_000).unref();
/* v212.20 (q190): the filters-to-order notes, worked out by the office app's own code and said once in the log — each
   branch's packages and their priced parts, the systems the note covers, any part shown without a price (codes and ids). */
setTimeout(() => {
  void import('./services/filterOrders.js').then((m) => m.logFilterOrders())
    .catch((e) => console.error('[filters to order] the start-up reading could not run:', e instanceof Error ? e.message : e));
}, 90_000).unref();
/* v197: every stock item linked to the price-book product it is sold as (by its code, or the 2 November review), the
   approved cost of goods carried to each linked item, and the completeness said in the log: items with no cost, sold
   items with no price, links to confirm — counts and ids, never names (services/productLinks.ts). */
setTimeout(() => {
  void import('./services/productLinks.js').then((m) => m.syncProductLinksAndCogs())
    .then(() => import('./routes/inventory.js')).then(async (m) => { await m.logPriceCompleteness(); await m.logCogsCompleteness(); await m.logLevelCompleteness(); })
    .catch((e) => console.error('[prices] the start-up link could not run:', e instanceof Error ? e.message : e));
}, 25_000).unref();
/* v134: whether email works, said once in the log (never the password). */
void checkMailOnStart().catch((e) => console.error('[email] start-up check failed', e));
/* v219.8 (P1-8): the field's rings still owed, tried again each minute. */
setInterval(() => {
  void import('./services/fieldNotify.js').then((m) => m.sweepFieldNotify())
    .catch((e) => console.warn(`[field-notify] the sweep did not run: ${(e as Error).message}`));
}, 60_000).unref();
const daily = setInterval(housekeeping, 24 * 60 * 60_000);
daily.unref();

/**
 * Shut down in order, so a deploy does not cut a payment in half.
 *
 * Render sends SIGTERM and waits before killing the process. Stopping
 * new connections first, then letting the in-flight requests finish,
 * then closing the pool, means the last request of the old instance
 * completes and commits. Without it, a transaction can die between the
 * write and the commit, and the office sees a payment that vanished.
 */
let closing = false;
async function shutdown(signal: string) {
  if (closing) return;
  closing = true;
  console.log(`[ops-api] ${signal} — finishing in-flight requests`);

  const forced = setTimeout(() => {
    console.error('[ops-api] shutdown timed out; exiting anyway');
    process.exit(1);
  }, 15_000);
  forced.unref();

  server.close(async (err) => {
    if (err) console.error('[ops-api] server close error', err);
    try {
      await closePool();
    } catch (e) {
      console.error('[ops-api] pool close error', e);
    }
    clearTimeout(forced);
    console.log('[ops-api] closed');
    process.exit(0);
  });
}

process.on('SIGTERM', () => void shutdown('SIGTERM'));
process.on('SIGINT', () => void shutdown('SIGINT'));

/* A promise rejection nobody caught is a bug, and the default is to
   print a warning and carry on in an unknown state. Better to be told. */
process.on('unhandledRejection', (reason) => {
  console.error('[ops-api] unhandled rejection', reason);
});
process.on('uncaughtException', (err) => {
  console.error('[ops-api] uncaught exception', err);
  void shutdown('uncaughtException');
});

export { app, server, pool };
