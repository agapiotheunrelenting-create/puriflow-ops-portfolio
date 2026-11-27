# Puriflow Ops — how it works

A guide to the system's design: what the parts are, how a request travels through them, and why the main decisions
were made. File paths point to code in this repository where it is included; everything else describes the private
code.

## 1. The pieces

```
  Office web app (React)        Rewards app (React PWA)        Driver App (separate service)
          │                               │                              ▲   │
          │  cookie session               │  rewards session             │   │ signed webhooks
          ▼                               ▼                              │   ▼
  ┌─────────────────────────────────────────────────────────────────────────────────┐
  │  Ops API — Node.js, Express, TypeScript                                          │
  │  middleware → 67 route files → 195 service files                                 │
  │  background jobs: dispatch sweep, nudges, Zoho sync, credit and payment checks… │
  └─────────────────────────────────────────────────────────────────────────────────┘
          │                                │                       │
          ▼                                ▼                       ▼
  PostgreSQL (ops.*, rewards.*)     Zoho Books, RoboTill        Anthropic (Clara)
```

- **Ops API**: one Express service. Routes handle HTTP and permissions; services hold the business rules; a few
  pure modules hold rules both the server and the screens need.
- **Office web app**: the React app the office, branches and workshop use.
- **Rewards app** (`rewards-app/`): a separate PWA used at the counter for the loyalty card. It talks to the same
  API under `/rewards`, with its own session and CORS rules.
- **Driver App**: a separate service for drivers and technicians. Ops sends it orders; it sends back deliveries,
  collections, surveys, fuel slips and signed documents.

## 2. A request's path

The order is set in `api/src/app.ts`, and the order matters:

1. **Request log** (`http/requestLog.ts`): one structured line per request with a request id, so a user's "it failed
   at half past two" can be tied to one log line and one error.
2. **CORS**: the office app and the rewards app have separate allowlists (`http/rewardsCors.ts`).
3. **Body limits per route**: 256 KB by default; larger only where a route takes a photo, a statement or a PDF, so
   a big upload can't be sent to a route that doesn't expect one. The raw body is kept for the Driver App's
   callbacks, because their signature covers the exact bytes sent.
4. **Upload check** (`http/fileCheck.ts`): a data URL's first bytes must match its label, so a script can't send
   something else labelled as a JPEG.
5. **Security headers and CSP** (`http/csp.ts`): only the app's own origin, Google Fonts and data/blob URLs. The two
   inline scripts are allowed by hash, so no other inline script runs.
6. **Device gate** (`auth/devices.ts`): with the lock on, only registered devices can open the office site or sign
   in.
7. **Origin check** (`http/origin.ts`): the session cookie must be `SameSite=None` (the site and API are on different
   domains), so CSRF protection is done by checking the `Origin` header on every request that changes data.
8. **Session** (`auth/middleware.ts`): reads the cookie and attaches the person. Routes that need a login call
   `requireAuth`, so every protected route says so in its own code.
9. **Rate limits** (`http/rateLimit.ts`): fixed windows in memory, tighter on sign-in.
10. **Route → service → database**, then the **error handler** (`lib/errors.ts`), which turns every failure into one
    shape: `{ error: { code, message, fields? } }`.

## 3. Who may do what

- **Roles are ranked**: Workshop → Admin → Supervisor → Manager → Senior Manager (`auth/roles.ts`). Almost every rule
  is "at least this level".
- **Capabilities, not role checks**: each permission is named once (`CAN.x`) with its rule on one line. The browser
  version once asked "is this Management?" in forty places.
- **Owner-adjustable levels** (`auth/authority.ts`): a Senior Manager can move an action's minimum level in
  Settings. The server enforces the stored map, and the screens read the same map. Some rules are fixed and can't
  be moved, such as who manages logins, because a login could otherwise raise its own level.
- **Branches**: an Admin belongs to one branch and sees only that branch's records. This is checked on the server,
  not just hidden on screen.
- **Workshop** logins are fenced to repairs, parts and chat.
- **Operating hours** (`auth/hours.ts`): when the lock is on, anyone below Management is refused outside office
  hours (Johannesburg time). The server checks it, because anything a screen hides can be un-hidden.

## 4. Signing in

- **Sessions live in the database** (`auth/session.ts`). The cookie holds 32 random bytes; the table keeps only
  their SHA-256. A copy of the database contains no usable session, and "sign out everywhere" is one UPDATE.
- **Passwords**: bcrypt at cost 12, with a real comparison even for unknown usernames so the time taken doesn't
  reveal which usernames exist (`auth/password.ts`). Easily guessed passwords are refused, including disguised ones
  like `P@ssw0rd2026!` (`auth/guessable.ts`).
- **Passkeys (WebAuthn)** (`auth/passkeys.ts`, `auth/signinStep.ts`): Managers and Senior Managers confirm with a
  passkey after their password. Ops keeps only the public key.
- **One passkey a session** (`auth/trust.ts`): routine admin doesn't ask again for 12 hours. Erase, Start fresh and
  the password manager ask every time.
- **Registered devices** (`auth/devices.ts`): a device carries a random key in a cookie; only its hash is stored.
  New devices need a one-time code from a Senior Manager.
- **Password vault** (`auth/vault.ts`): passwords the office issues are sealed with AES-256-GCM under a key held
  only in the hosting settings, and every opening is recorded in a table that can't be changed.

## 5. Data safety

- **Idempotency** (`lib/idempotency.ts`): anything that creates a record sends an `Idempotency-Key`. A repeat gets
  the first answer back, so a double-click or an offline replay never takes a payment twice. The body is hashed with
  the key, so reusing a key for a different request is refused.
- **Validation** (`lib/validate.ts`): Zod at the edge, and a failure names the field so the form can highlight it.
- **Money**: Postgres `NUMERIC`, never floating point. The pool hands it back as a string (`db/pool.ts`), and
  amounts are formatted in one place (`lib/money.ts`).
- **Migrations** (`db/migrate.ts`): 287 plain SQL files, each run once in its own transaction under an advisory
  lock, so two instances starting together can't both apply one.
- **Audit**: one row per field changed, with the old and new value, the reason, and who did it. The person's name
  is stored as text too, so the record still says who it was after they leave. Corrections are made on the server
  with validation; nothing is fixed only on the screen.
- **POPIA**: requests to see or erase a person's data are handled through a dedicated route, with erases confirmed
  by passkey.

## 6. Integrations

- **Driver App** (`services/dispatch.ts`): every send records whether the Driver App confirmed it. A sweep re-sends
  unconfirmed orders for three days, and Management is told once if one stays unconfirmed. Calls both ways are
  signed with HMAC-SHA-256 over `timestamp.body`, checked in constant time, with a five-minute window against
  replays.
- **Zoho Books**: invoices, credit notes, payments and quotes are kept in step, with a log of each call and run.
- **RoboTill**: till sales are imported into stock, and reversals are handled.
- **Clara, the assistant**: Claude through the Anthropic SDK, server-side only. The key is a hosting setting; with
  none set, the assistant is switched off. Clara answers through tools. Each tool declares who may use it and
  checks the asking person's capabilities, so Clara can only see what that person could see on screen.
- **Email and push**: Nodemailer and IMAP for mail, web push for notifications.

## 7. The database

About 210 tables in two schemas:

| Area | Tables |
| --- | --- |
| Stock, inventory, purchasing and costs | 59 |
| Quotes, invoices, payments, expenses and statements | 30 |
| Messages, tasks, documents, training and the assistant | 28 |
| Puriflow Rewards (`rewards.*`) | 20 |
| People, sign-in and access | 15 |
| Service, installations and the workshop | 15 |
| Audit, privacy, resets and settings | 15 |
| Customers, sites and identities | 14 |
| Integrations (accounting, till, Driver App) | 9 |
| Orders, dispatch and delivery | 6 |

Stock is a ledger. A delivery, transfer, production run or count posts its stock effect as ledger rows in the same
transaction, and the balances are kept from those rows. Nothing is deleted: undoing a record posts reversing rows,
so every balance can be traced back to what caused it.

## 8. Background jobs

`api/src/server.ts` starts timers for the dispatch sweep, reminders, the Zoho sync, quotation expiry, credit and
payment checks, statement reminders, an integrity check, and more.

## 9. The rewards app

`rewards-app/`: React 19 and Vite, installable as a PWA, with passkey sign-in at the counter. The card rules in
`src/lib/rules.ts` only preview the result. The server decides, and a test checks that the two agree. The service
worker fetches the page from the network first and other files from its cache, and each build is stamped
(`scripts/stamp-sw.mjs`) so a new release appears on the first open.

## 10. Testing

The private repository has 156 test files: API round trips, failure paths, permission checks, browser tests with
Playwright, and fuzz tests that replay thousands of random stock histories against the stock rules. They aren't
included here because they're built on real cases.
