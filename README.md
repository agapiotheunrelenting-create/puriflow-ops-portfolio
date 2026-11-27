# Puriflow Ops: the back office

The back office for Puriflow, a water purification and bottled-water business in Gauteng, South Africa. It runs
orders and customers, invoices and payments, stock, the workshop, rentals and the team's day, and connects to the
Driver App, Zoho and a customer rewards app.

> **Portfolio showcase: a curated excerpt, not the full application.** The full code is private because it holds the company's
> suppliers, costs and customer records. What is here is the infrastructure, plus the rewards app, each file
> checked by hand. It shows how the system is built. It does not build or run on its own: the business modules it
> wires together are not included. [ARCHITECTURE.md](ARCHITECTURE.md) describes the whole system.

## What it does

- **Orders:** refills and exchanges, branded water, water treatment and installations; quotations, proposals and
  contracts; dispatch to drivers and technicians in the Driver App, with each outcome coming back.
- **Customers:** profiles, statements, follow-ups, a customer page, service history and site surveys.
- **Money:** invoices, credit and debit notes, payments, cash-ups, bank reconciliation and expenses, kept in step
  with Zoho.
- **Stock:** inventory and counts, purchasing and supply trips, cost of goods and pricing, the workshop.
- **Rentals:** rental and rent-to-own agreements from proposal to completion.
- **The team:** tasks, targets, standard procedures, training, team and field chat.
- **Rewards:** a loyalty app for customers at the counter.
- **Clara, the assistant:** answers questions about orders, customers and stock through role-checked tools (Claude).
- **Security:** role-based access, passkeys, approved devices, a full audit history and POPIA requests.

## What's in this repository

| Folder | What it shows |
| --- | --- |
| `api/src/app.ts`, `server.ts`, `config.ts` | How the Express server is put together: middleware order, body limits per route, background jobs, settings read once at boot |
| `api/src/auth/` | Database sessions, roles as capabilities, passkeys (WebAuthn), approved devices, operating hours, the password vault, password rules |
| `api/src/http/` | Content-Security-Policy, CSRF origin check, rate limiting, upload type checks, request logging, cache-busting a deploy |
| `api/src/lib/` | One error shape, idempotency keys, input validation, money formatting |
| `api/src/db/` | Migration runner, connection pool, first-start bootstrap |
| `api/src/routes/` | Sign-in, passkeys, devices and the health check |
| `api/src/services/dispatch.ts` | Sending orders to the Driver App and making sure they arrive |
| `rewards-app/` | The full rewards app: React 19, Vite, an installable PWA with passkey sign-in |

## How it is built

Node.js, Express, TypeScript and PostgreSQL (287 migrations, about 210 tables), Zod validation, the Anthropic SDK,
pdf-lib, Nodemailer and IMAP, web push and WebAuthn, with React front ends. Hosted on Render. The Driver App
integration uses HMAC-signed webhooks.

All names, numbers and records in this copy are made up or illustrative.
