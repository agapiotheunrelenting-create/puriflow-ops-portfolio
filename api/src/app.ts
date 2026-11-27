import { siteDir } from './lib/site.js';
import express from 'express';
import 'express-async-errors';
import { existsSync, readFileSync } from 'node:fs';
import { fileStamp, stampPage } from './http/siteStamp.js';
import { contentSecurityPolicy, cspReports } from './http/csp.js';
import path from 'node:path';
import { checkFiles } from './http/fileCheck.js';
import cookieParser from 'cookie-parser';
import cors from 'cors';
import { config } from './config.js';
import { errorHandler } from './lib/errors.js';
import { attachUser, inventoryGate } from './auth/middleware.js';
import { deviceGate, rememberDevice } from './auth/devices.js';
import { deviceAccessRouter, devicesRouter } from './routes/devices.js';
import { checkOrigin } from './http/origin.js';
import { requestLog } from './http/requestLog.js';
import { rateLimit } from './http/rateLimit.js';
import { authRouter } from './routes/auth.js';
import { usersRouter } from './routes/users.js';
import { customersRouter } from './routes/customers.js';
import { identitiesRouter } from './routes/identities.js';
import { settingsRouter } from './routes/settings.js';
import { ordersRouter } from './routes/orders.js';
import { moneyRouter } from './routes/money.js';
import { documentsRouter } from './routes/documents.js';
import { officeDocumentsRouter } from './routes/officeDocuments.js';
import { followUpsRouter } from './routes/followUps.js';
import { stockRouter } from './routes/stock.js';
import { fleetRouter } from './routes/fleet.js';
import { linkRouter } from './routes/link.js';
import { quotationsRouter } from './routes/quotations.js';
import { invoicesRouter } from './routes/invoices.js';
import { statementsRouter } from './routes/statements.js';
import { zohoRouter } from './routes/zoho.js';
import { mailRouter } from './routes/mail.js';
import { branchAccessRouter } from './routes/branchAccess.js';
import { launchResetRouter } from './routes/launchReset.js';
import { eraseRouter } from './routes/erase.js';
import { notificationsRouter } from './routes/notifications.js';
import { nudgesRouter } from './routes/nudges.js';
import { navRouter } from './routes/nav.js';
import { customerLinksRouter, customerPageRouter } from './routes/customerPage.js';
import { rateRouter, ratingsRouter } from './routes/rate.js';
import { chatRouter } from './routes/chat.js';
import { afterHoursRouter } from './routes/afterHours.js';
import { inventoryRouter, stockSellRouter } from './routes/inventory.js';
import { expensesRouter, fieldFuelRouter } from './routes/expenses.js';
import { reconciliationRouter, popRouter } from './routes/reconciliation.js';
import { cashUpsRouter } from './routes/cashUps.js';
import { paymentsRouter } from './routes/payments.js';
import { flaggedPaymentsRouter } from './routes/flaggedPayments.js';
import { flagsRouter } from './routes/flags.js';
import { notesRouter } from './routes/notes.js';
import { siteSurveysRouter } from './routes/siteSurveys.js';
import { serviceBookRouter } from './routes/serviceBook.js';
import { fieldSurveysRouter } from './routes/fieldSurveys.js';
import { creditNotesRouter } from './routes/creditNotes.js';
import { debitNotesRouter } from './routes/debitNotes.js';
import { libraryRouter } from './routes/library.js';
import { proposalsRouter } from './routes/proposals.js';
import { supplyTripRouter } from './routes/supplyTrip.js';
import { sopsRouter, fieldSopsRouter } from './routes/sops.js';
import { tasksRouter } from './routes/tasks.js';
import { targetsRouter } from './routes/targets.js';
import { undertakingRouter } from './routes/undertaking.js';
import { usageRouter } from './routes/usage.js';
import { privacyRouter } from './routes/privacy.js';
import { healthRouter } from './routes/health.js';
import { integrationsRouter } from './routes/integrations.js';
import { expansionRouter } from './routes/expansion.js';
import { signedDocumentIntake, signedDocumentsRouter } from './routes/signedDocuments.js';
import { passkeysRouter } from './routes/passkeys.js';
import { vaultRouter } from './routes/vault.js';
import { branchAlias } from './lib/branchAlias.js';
import { bookCheck } from './lib/book.js';
import { startFreshRouter } from './routes/startFresh.js';
import { assistantRouter, fieldVoiceRouter } from './routes/assistant.js';
import { trainingRouter } from './routes/training.js';
import { dispatchRouter } from './routes/dispatch.js';
import { fieldChatRouter } from './routes/fieldChat.js';
import { fieldWarehouseRouter } from './routes/fieldWarehouse.js';
import { fieldCollectionsRouter } from './routes/fieldCollections.js';
import { workshopRouter, workshopFieldRouter } from './routes/workshop.js';
import { workshopOrdersRouter } from './routes/workshopOrders.js';
import { rewardsRouter } from './routes/rewards.js';
import { rewardsCors } from './http/rewardsCors.js';
import { isRewardsPath } from './auth/rewardsSession.js';

export function createApp() {
  const app = express();

  /* Render terminates TLS at its edge, so without this every request
     looks like plain http from 10.x and both the secure-cookie check
     and the client address are wrong. */
  app.set('trust proxy', 1);
  app.disable('x-powered-by');

  app.use(requestLog);
  /* WebAuthn related origins (the owner, 16 Nov 2026: a Senior Manager's Puriflow Rewards sign-in confirms with their Ops
     passkey, "same as Ops"): the browser asks this site which other sites may use passkeys made here. Public by design;
     it names only Rewards' own addresses (REWARDS_ORIGINS). auth/passkeys.ts rewardsPasskeySite. */
  app.get('/.well-known/webauthn', (_req, res) => {
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('Cache-Control', 'public, max-age=300');
    res.json({ origins: config.rewardsOrigins });
  });
  /* Puriflow Rewards (the owner, 11 November 2026): /rewards answers its own site only, with no cookies
     (http/rewardsCors.ts); every other path keeps the office's rules below, unchanged. */
  const officeCors = cors({
      origin(origin, cb) {
        /* No origin is a server-to-server caller, which CORS does not
           govern. A browser origin has to be one we published. */
        if (!origin || config.corsOrigins.includes(origin)) return cb(null, true);
        cb(null, false);
      },
      /* Without this the browser will not send the session cookie. */
      credentials: true,
      methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
      allowedHeaders: ['Content-Type', 'Idempotency-Key', 'X-Request-Id', 'X-Puriflow-Book', 'X-Puriflow-Active'],
      exposedHeaders: ['X-Request-Id', 'RateLimit-Remaining', 'RateLimit-Reset', 'X-Puriflow-Book', 'ETag'],
      maxAge: 600
    });
  app.use((req, res, next) => (isRewardsPath(req.path) ? rewardsCors(req, res, next) : officeCors(req, res, next)));

  /* v114: an expense carries the photo of its invoice or slip (made small
     on the device first), and the Driver App's fuel slip comes with its
     photo, so these two take up to 2 MB. Read first, so the 256 kb limit
     below never sees them; the raw body is kept for the signed one. */
  /* v151: and a supplier's PDF invoice of up to 4 MB (base64 adds a third), on an expense or a delivery. */
  app.use(['/expenses', '/integrations/driver/fuel'], express.json({
    limit: '7mb',
    verify: (req, _res, buf) => {
      (req as express.Request & { rawBody?: string }).rawBody = buf.toString('utf8');
    }
  }));
  /* v119: a bank statement as a PDF (three months is well under 2 MB, and
     base64 adds a third), and a payment's proof of payment (a photo made
     small on the device, or a PDF). */
  app.use('/reconciliation/statements', express.json({ limit: '8mb' }));
  app.use('/payments/:id/pop', express.json({ limit: '3mb' }));
  /* v190: a POP that waited on the device with its payment, sent after it by the payment's own key. */
  app.use('/payments/pop-by-key', express.json({ limit: '3mb' }));
  /* POP-REF: a proof read for its reference before the payment is recorded (the same size as a POP kept with one). */
  app.use('/payments/proof-read', express.json({ limit: '3mb' }));
  /* v164 (§95 B4 §24): a lead invoice's receipt or POP sat under the general cap while its schema allows 2.8 MB. */
  app.use('/invoices/:id/proof', express.json({ limit: '3mb' }));
  /* 22 Nov 2026: Rewards' extra payment and refund carry the receipt's photo or PDF (made small on the device). */
  app.use('/rewards/members/:id/money', express.json({ limit: '3mb' }));
  /* v159: and the supplier's document read for its lines (v157), the same size as its delivery's invoice. */
  app.use(['/inventory/receipts', '/inventory/scan', '/inventory/supplier-docs'], express.json({ limit: '7mb' }));
  /* v136: a drawn signature, as a picture. */
  app.use('/undertaking', express.json({ limit: '1mb' }));
  /* v176: a backup's customers, people and Zoho links (a few hundred kB). */
  app.use('/start-fresh/restore', express.json({ limit: '4mb' }));
  /* v120: a document's new version, a PDF of up to 8 MB (base64 adds a third). */
  app.use('/library', express.json({ limit: '12mb' }));
  /* v192.12: an SOP's text (the longest is about 20 kB). */
  app.use('/sops', express.json({ limit: '1mb' }));
  /* v142: an office document, up to 15 MB (base64 adds a third). */
  app.use('/office-documents', express.json({ limit: '21mb' }));
  /* v133: Zoho Billing's invoice export, uploaded when there is no link. */
  app.use('/zoho/import', express.json({ limit: '5mb' }));
  /* Puriflow Rewards: the old app's customer list, as a CSV in one request (a few thousand rows is well under 1 MB). */
  app.use('/rewards/admin/import', express.json({ limit: '4mb' }));
  /* v135: Zoho's webhook may send its default payload as a form (one field, JSONString). */
  app.use('/zoho/webhook', express.urlencoded({ extended: false, limit: '256kb' }));
  /* v134: an email with the files its sender added (10 MB in all; base64 adds a third). */
  app.use('/mail/send', express.json({ limit: '15mb' }));
  /* v135: a supplier's quotation, a PDF of up to 8 MB (base64 adds a third), read for the customer's. */
  app.use('/quotations/analyse', express.json({ limit: '12mb' }));
  /* v135: a signed delivery note or job card from the Driver App, with both signatures
     as pictures. Signed over its exact bytes, so the raw body is kept, as below. */
  /* v136: a driver's completion may carry the receipt for money taken at the door (a photo made small on the
     phone). Signed over its exact bytes, so the raw body is kept, as below. */
  app.use('/integrations/driver/fulfilment', express.json({
    limit: '3mb',
    verify: (req, _res, buf) => {
      (req as express.Request & { rawBody?: string }).rawBody = buf.toString('utf8');
    }
  }));
  /* v195: a supplier collection's answer from the phone, with up to three photos of the supplier's delivery note
     (each made small on the phone; base64 adds a third). Signed over its exact bytes, so the raw body is kept. */
  app.use('/integrations/driver/collections', express.json({
    limit: '7mb',
    verify: (req, _res, buf) => {
      (req as express.Request & { rawBody?: string }).rawBody = buf.toString('utf8');
    }
  }));
  /* v216.8 (release 12): the technician's notebook from the phone — one photo or one part of the video a request
     (each up to 1.5 MB; base64 adds a third). Signed over its exact bytes, so the raw body is kept. */
  app.use('/integrations/driver/surveys', express.json({
    limit: '3mb',
    verify: (req, _res, buf) => {
      (req as express.Request & { rawBody?: string }).rawBody = buf.toString('utf8');
    }
  }));
  app.use('/integrations/driver/signed-document', express.json({
    limit: '4mb',
    verify: (req, _res, buf) => {
      (req as express.Request & { rawBody?: string }).rawBody = buf.toString('utf8');
    }
  }));
  /* v140: a request from the customer's own page may carry a photo or a proof of payment (4 MB; base64 adds a third). */
  app.use('/c', express.json({ limit: '6mb' }));
  /* v166: the settings group carries the whole price book (about 600 lines), and the price & stock
     setup sends it in one piece; a Management save sends the group whole. */
  app.use(['/settings', '/inventory/setup'], express.json({ limit: '1mb' }));
  /* A body limit, because the default is 100kb of anything and this
     API takes forms, not files. Signatures and photos go to object
     storage, never through here. */
  app.use(
    express.json({
      limit: '256kb',
      /* The Driver App's callback is HMAC-signed over the exact bytes
         it sent. Re-serialising the parsed object would produce
         different bytes — key order, number formatting, whitespace —
         and every signature would fail. So the raw body is kept as it
         arrived, for that one route to verify against. */
      verify: (req, _res, buf) => {
        (req as express.Request & { rawBody?: string }).rawBody = buf.toString('utf8');
      }
    })
  );
  app.use(cookieParser());
  /* v161: every photo or PDF in a request is checked by its bytes, not only its label (http/fileCheck.ts). */
  app.use(checkFiles);
  /* The branch once called Fourways is Dainfern (v94): requests still
     naming the old branch are read as the new one. */
  app.use(branchAlias);

  app.use(securityHeaders);
  /* Nothing here is for search engines (the owner, 4 November: only someone with the link). Every answer says noindex
     (securityHeaders); robots.txt lets crawlers read that, as a page they may not fetch can still be listed from a link. */
  app.get('/robots.txt', (_req, res) => { res.type('text/plain').setHeader('Cache-Control', 'public, max-age=86400'); res.send('User-agent: *\nAllow: /\n'); });
  /* Only registered devices (the owner, 4 and 14 November): with the lock on, a phone or computer the office has not
     registered sees only "Sorry, you don't have access." instead of the office site, and cannot sign in or use an office
     session (auth/devices.ts); the code typed on it, just after. Customers' pages and every outside caller go on. */
  app.use(deviceGate);
  app.use('/device', deviceAccessRouter);
  app.use(officeSite());
  /* v140: the customer's own page, opened from a private link — before the office's sign-in and its checks. */
  app.use('/c', customerPageRouter);
  /* v143: rating a delivery, from the link on its note — before the office's sign-in, the link is the key. */
  app.use('/rate', rateRouter);
  /* v136: where the page's Content-Security-Policy reports a blocked load (http/csp.ts). */
  app.use(cspReports());
  app.use(checkOrigin);
  /* Which edition of the records this is; a save from before a fresh
     start is refused (v94). */
  app.use(bookCheck);
  app.use(attachUser);
  /* Who uses each registered device; a device signed in is registered by itself (auth/devices.ts). */
  app.use(rememberDevice);
  /* An inventory-only login stops here for everything that is not
     inventory (v74) — see inventoryGate. */
  app.use(inventoryGate);

  /* The global ceiling. Generous enough that the office never meets
     it, low enough that a runaway loop stops. */
  app.use(
    rateLimit({
      windowMs: 60_000,
      max: Number(process.env.RATE_LIMIT_PER_MINUTE ?? 300),
      key: (req) => req.user?.id ?? (req.ip ?? 'unknown')
    })
  );

  app.use('/health', healthRouter);
  /* Puriflow Rewards (the owner, 11 November 2026): its own token, its own hours (routes/rewards.ts). */
  app.use('/rewards', rewardsRouter);
  /* v135: passkeys confirm a Senior Manager's sensitive actions (auth/passkeys.ts). */
  app.use('/auth/passkeys', passkeysRouter);
  app.use('/auth', authRouter);
  app.use('/users', usersRouter);
  /* v192.11: Settings → Passwords, the owner's password manager (auth/vault.ts). */
  app.use('/vault', vaultRouter);
  /* Settings → Devices (Senior Managers; the lock itself, the owner's). */
  app.use('/devices', devicesRouter);
  app.use('/customers', customersRouter);
  app.use('/identities', identitiesRouter);
  app.use('/settings', settingsRouter);
  app.use('/orders', ordersRouter);
  /* v99 (§17): the Driver App's side of "Drivers & technicians", signed. */
  app.use('/integrations/driver/chat', fieldChatRouter);
  /* v105: the Warehouse's count from the Driver App. */
  app.use('/integrations/driver/warehouse', fieldWarehouseRouter);
  /* v195: Supply Collections on the driver's phone. */
  app.use('/integrations/driver/collections', fieldCollectionsRouter);
  app.use('/integrations/driver/surveys', fieldSurveysRouter);
  /* v192.12: the SOPs of a Driver App role. */
  app.use('/integrations/driver/sops', fieldSopsRouter);
  /* v148: the Driver App's Workshop login — its repairs. */
  app.use('/integrations/driver/workshop', workshopFieldRouter);
  /* v114: the drivers' fuel slips, into Expenses. */
  app.use('/integrations/driver/fuel', fieldFuelRouter);
  /* v114: the Driver App's new lines, in Clara's voice. */
  app.use('/integrations/driver/voice', fieldVoiceRouter);
  /* v135: signed delivery notes and job cards, kept in the office. */
  app.use('/integrations/driver/signed-document', signedDocumentIntake);
  /* v201: Puriflow Expansion — its signed summary (no session) and a Senior Manager's sign-in link. */
  app.use('/integrations/expansion', expansionRouter);
  app.use('/integrations', integrationsRouter);
  app.use('/documents', documentsRouter);
  app.use('/office-documents', officeDocumentsRouter);
  app.use('/follow-ups', followUpsRouter);
  app.use('/stock', stockRouter);
  app.use('/quotations', quotationsRouter);
  app.use('/invoices', invoicesRouter);
  app.use('/statements', statementsRouter);
  app.use('/credit-notes', creditNotesRouter);
  app.use('/debit-notes', debitNotesRouter);
  app.use('/ratings', ratingsRouter);
  /* v133: Zoho Billing, read only (its /callback is Zoho's way back to the office). */
  app.use('/zoho', zohoRouter);
  app.use('/mail', mailRouter);
  /* v135: working at another branch, on a yes from someone who may give it. */
  app.use('/branch-access', branchAccessRouter);
  /* v135: the one-time launch reset — the owner's, customers kept. */
  app.use('/launch-reset', launchResetRouter);
  app.use('/erase', eraseRouter);
  app.use('/signed-documents', signedDocumentsRouter);
  app.use('/fleet', fleetRouter);
  app.use('/link', linkRouter);
  app.use('/notifications', notificationsRouter);
  /* v90: each person's nudges — their devices and their choices. */
  app.use('/nudges', nudgesRouter);
  /* v140: each login's recent and pinned records, and its first screen. */
  app.use('/nav', navRouter);
  /* v140: the customer page's links and the requests sent from it, for the office. */
  app.use('/customer-links', customerLinksRouter);
  /* v91: the team's live chat. */
  app.use('/chat', chatRouter);
  /* v148: the Workshop's repairs. */
  /* v156: orders the Workshop prepares (before /workshop, whose router asks for the repairs' permission). */
  app.use('/workshop-orders', workshopOrdersRouter);
  app.use('/workshop', workshopRouter);
  /* v93: after-hours time — Management's list and answers. */
  app.use('/after-hours', afterHoursRouter);
  app.use('/start-fresh', startFreshRouter);
  /* v95: Tutorials & Training — each person's progress. */
  app.use('/training', trainingRouter);
  /* v99: manual and automatic dispatch — the mode, the day, who covers what, who is away. */
  app.use('/dispatch', dispatchRouter);
  app.use('/inventory', inventoryRouter);
  /* v190: a few stock items' selling prices for the filters-to-order note (every office login). */
  app.use('/', stockSellRouter);
  /* v114: what each branch spends, against its caps. */
  app.use('/expenses', expensesRouter);
  app.use('/tasks', tasksRouter);
  /* v136: the month's targets, per branch (My work → Targets). */
  app.use('/targets', targetsRouter);
  /* v136: the confidentiality undertaking each login signs before first use. */
  app.use('/undertaking', undertakingRouter);
  /* v116: which sections are opened, by role and day (never by name). */
  app.use('/usage', usageRouter);
  /* Clara, the assistant: its tools, run as the signed-in person. */
  app.use('/assistant', assistantRouter);
  /* Root-mounted: its paths are customer-scoped. */
  app.use('/privacy', privacyRouter);
  /* v119: the Saturday reconciliation — the bank's statement against the
     payments recorded (Managers and Senior Managers); and a payment's POP. */
  app.use('/reconciliation', reconciliationRouter);
  /* v170: the branch's cash-up, the deposit and the card batches (Supervisors and above). */
  app.use('/cash-ups', cashUpsRouter);
  /* v164: the payment histories (Card, EFT, Cash, Debit order) — before the POP routes that share the prefix. */
  app.use('/payments', paymentsRouter);
  /* v192.8: Flagged payments — before the POP routes that share the prefix. */
  app.use('/', flaggedPaymentsRouter);
  /* v216.2 (release 7b): follow-up flags on an invoice, a payment or an account (D4); a login's own notes (D5). */
  app.use('/flags', flagsRouter);
  app.use('/notes', notesRouter);
  /* v216.8 (release 12): site evaluations, the office's side. */
  app.use('/site-surveys', siteSurveysRouter);
  /* v218.2: the Service Book — every technician and dispenser job across customers, read where each lives. */
  app.use('/service-book', serviceBookRouter);
  app.use('/', popRouter);
  /* v120: the documents the office sends customers, current versions only. */
  app.use('/library', libraryRouter);
  /* v216.10.4: the rent-to-own and month-to-month proposals, made from the rate card. */
  app.use('/proposals', proposalsRouter);
  /* v217.2 (R1614-3): the delivery charge on the water supply after ownership, by written notice. */
  app.use('/supply-trip-notices', supplyTripRouter);
  /* v192.12: the SOPs, one set per department. */
  app.use('/sops', sopsRouter);
  /* Mounted at the root because its paths are customer-scoped
     (/customers/:id/payments) and entry-scoped (/payments/:id/reverse). */
  app.use('/', moneyRouter);

  app.use((_req, res) => {
    res.status(404).json({ error: { code: 'not_found', message: 'No such endpoint.' } });
  });
  app.use(errorHandler);
  return app;
}

/**
 * The office site, served from the same address as the API.
 *
 * They were two Render services on two onrender.com addresses, and
 * onrender.com is a public suffix: to a browser the two are different
 * sites, so the session cookie was a third-party cookie. Safari blocks
 * those outright (on a Mac, an iPhone and an iPad alike) and Chrome's
 * private windows do too — the office could sign in and was signed out
 * again on the very next request. One address makes it an ordinary
 * first-party cookie, with nothing for any browser to block.
 *
 * Only the four files the build writes are served, by name; everything
 * else falls through to the API exactly as before. `npm run build` at the
 * repository root writes them (scripts/build-dist.mjs). Where they have
 * not been built — local development, the test suites — nothing is
 * served and the API behaves as it always has.
 */
const SITE_FILES = ['index.html', 'app.js', 'config.js', 'favicon.svg',
  /* The installable app: its manifest, its service worker and its icons (v72). */
  'manifest.webmanifest', 'sw.js',
  'icons/icon-192.png', 'icons/icon-512.png', 'icons/icon-maskable-512.png', 'icons/apple-touch-icon.png',
  /* v99: the office's app logo as a small picture, and the notification badge
     (the emblem in white on clear: Android draws the small icon from its shape). */
  'icons/favicon-32.png', 'icons/badge-96.png'];

function officeSite(): express.RequestHandler {
  const dir = siteDir();
  const built = existsSync(path.join(dir, 'index.html')) && existsSync(path.join(dir, 'app.js'))
    && existsSync(path.join(dir, 'config.js'));
  /* Only the files that exist are served (an older build has no sw.js). */
  const router = express.Router();
  if (!built) return router;

  const send = (file: string): express.RequestHandler => (_req, res) => {
    /* Checked for a newer copy on every load, so a deploy reaches the
       office on the next refresh rather than whenever a cache expires.
       The service worker especially: the browser re-reads it to find a
       new build. */
    res.setHeader('Cache-Control', 'no-cache');
    if (file.endsWith('.webmanifest')) res.type('application/manifest+json');
    if (file === 'sw.js') res.setHeader('Service-Worker-Allowed', '/');
    res.sendFile(path.join(dir, file));
  };
  /* v131: the page names the bundle and its config by their content (http/siteStamp.ts), so the
     first open after a deploy runs the new build — never the one the browser kept. */
  const page = stampPage(readFileSync(path.join(dir, 'index.html'), 'utf8'),
    { app: fileStamp(path.join(dir, 'app.js')), config: fileStamp(path.join(dir, 'config.js')) });
  /* v136: what the page may load (http/csp.ts), worked out once from the page itself. */
  const policy = contentSecurityPolicy(page);
  const sendPage: express.RequestHandler = (_req, res) => {
    res.setHeader('Cache-Control', 'no-cache');
    res.setHeader('Content-Security-Policy', policy);
    res.type('html').send(page);
  };
  router.get('/', sendPage);
  router.get('/index.html', sendPage);
  for (const f of SITE_FILES) if (f !== 'index.html' && existsSync(path.join(dir, f))) router.get(`/${f}`, send(f));
  /* v94: the sign-in films and their stills (dist/films). Kept by the
     browser for a year: a film that changes gets a new ?v= in the app,
     so an old copy is never shown. sendFile answers the range requests a
     video player makes. Only names of the films' own shape are served.
     v130: one sign-in film, with a WebM for browsers without H.264. */
  router.get('/films/:file', (req, res, next) => {
    const f = req.params.file;
    if (!/^[a-z]+-\d{2}(-c\d{2})?(-phone)?\.(mp4|webm|webp)$/.test(f) || !existsSync(path.join(dir, 'films', f))) return next();
    res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
    res.sendFile(path.join(dir, 'films', f));
  });
  /* v95: the guide's pictures (dist/guide) and the tutorials' screenshots
     (dist/training), cached like the films: the app names them with its
     build, so a changed picture is fetched anew. */
  router.get('/guide/:file', (req, res, next) => {
    const f = req.params.file;
    if (!/^[a-z-]+\.webp$/.test(f) || !existsSync(path.join(dir, 'guide', f))) return next();
    res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
    res.sendFile(path.join(dir, 'guide', f));
  });
  router.get('/training/:file', (req, res, next) => {
    const f = req.params.file;
    if (!/^[a-z0-9-]+\.(webp|jpg|json)$/.test(f) || !existsSync(path.join(dir, 'training', f))) return next();
    res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
    res.sendFile(path.join(dir, 'training', f));
  });
  /* v106: Clara's pictures and short voice lines (dist/clara), and her
     intro film. Cached like the films: the app names them with its build. */
  router.get('/clara/:kind/:file', (req, res, next) => {
    const { kind, file: f } = req.params as { kind: string; file: string };
    const ok = kind === 'pics' ? /^clara-[a-z0-9-]+\.webp$/.test(f) : /^[a-z0-9-]+\.mp3$/.test(f);
    if (!['pics', 'lines'].includes(kind) || !ok || !existsSync(path.join(dir, 'clara', kind, f))) return next();
    res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
    res.sendFile(path.join(dir, 'clara', kind, f));
  });
  /* v200: the Christmas look's pictures (dist/season). v201.2: the owner's approved pack of 4 November, every file
     byte for byte as supplied (banners, the droplet, the Cross, the menu's garland and snow, the decorations).
     Named with the build by the app, so cached for a year; a changed picture takes a new name. v215.1: WebP too, for
     the owner's Festive Wishes night banner of 9 November, kept as it was sent. */
  router.get('/season/:file', (req, res, next) => {
    const f = req.params.file;
    if (!/^[a-z0-9-]+\.(png|webp)$/.test(f) || !existsSync(path.join(dir, 'season', f))) return next();
    res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
    res.sendFile(path.join(dir, 'season', f));
  });
  /* v186: her intro film, its voice-over and poster are gone (the owner, 1 November). */
  console.log(`[ops-api] serving the office site from ${dir}`);
  return router;
}

/**
 * The headers worth setting on an API.
 *
 * No CSP here: a policy on a JSON response protects nothing. The office
 * page sends its own (officeSite, http/csp.ts).
 */
function securityHeaders(_req: express.Request, res: express.Response, next: express.NextFunction) {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'no-referrer');
  res.setHeader('X-Frame-Options', 'DENY');
  /* Kept out of search engines, whatever the page or file (the owner, 4 November). */
  res.setHeader('X-Robots-Tag', 'noindex, nofollow');
  if (config.cookieSecure) {
    res.setHeader('Strict-Transport-Security', 'max-age=15552000; includeSubDomains');
  }
  next();
}
