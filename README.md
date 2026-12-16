# NXTAmazon: Phase 1 + Milestone 2.0 (security, authentication, inventory, operations, patched dependencies)

An Amazon-style store built with **Next.js 15 (App Router), React 19, TypeScript, Tailwind + shadcn/ui, MongoDB
(Mongoose), Auth.js v5, PayPal, Stripe and Resend**.

This package is **Phase 1 plus Milestone 2.0 (dependency security upgrade)**. It contains the security hardening, RBAC foundation, server-side pricing, safe
stock handling, rate limiting, order cancellation / Cash-on-Delivery policy, admin alerts and operations tooling.
**The Admin Panel UI (dashboard, product, order, user management) is Phase 2 and later and does not exist yet.**
Admin and Manager accounts can already sign in, and `/admin/*` is already gated, but it returns 404 until Phase 2.

| Document | What it covers |
|---|---|
| `README.md` (this file) | install, environment, database, running, tests |
| `docs/OPERATIONS.md` | scheduled job (cron-job.org), stock policy, COD / cancellation policy, admin alerts, client-IP verification, Vercel plan note |
| `docs/DEPENDENCY_SECURITY.md` | Milestone 2.0: what was upgraded, audit results, evidence, how to run the audit gate |
| `docs/SANDBOX_TESTING.md` | runbook for the real Stripe / PayPal / Google sandbox tests (needs your accounts) |
| `.env.example` | every environment variable, documented |

---

## 1. Requirements

* **Node.js 20 LTS or newer** (developed and tested on Node 22) and npm 10+
* **A MongoDB server** (6.0 or newer; tested on 7.0), see section 3
* Optional for full checkout testing: Stripe, PayPal, Google and Resend accounts (test/sandbox keys only)

## 2. Install

```bash
# extract the ZIP, open the folder in VS Code, then in its terminal:
npm install
```

`npm install` also installs `tsx`, which runs the scripts and tests. If you see an `npm audit` warning, read
"Known issues" at the bottom first.

## 3. Database (MongoDB)

Pick ONE:

**A. Docker (easiest, any OS)**
```bash
docker run -d --name nxtamazon-mongo -p 27017:27017 mongo:7
```
**B. Local install:** install *MongoDB Community Server* from mongodb.com and start the service (it listens on
`mongodb://127.0.0.1:27017`).

**C. MongoDB Atlas (cloud, free tier):** create a cluster, a database user, add your IP to the access list, and copy
the `mongodb+srv://...` connection string. Use a separate cluster or database for development. The tests below
create and drop databases named `*_test` on whatever server `TEST_MONGODB_URI` points to.

The app connects with `MONGODB_URI` (next section). The database and collections are created automatically.

## 4. Environment variables

```bash
cp .env.example .env.local          # Windows PowerShell:  Copy-Item .env.example .env.local
```

Open `.env.local`. **Minimum to run locally**

| Variable | Value |
|---|---|
| `MONGODB_URI` | `mongodb://127.0.0.1:27017/nxtamazon` (or your Atlas string including a database name) |
| `AUTH_SECRET` | a random secret. Generate: `node -e "console.log(require('crypto').randomBytes(33).toString('base64'))"` |
| `NEXT_PUBLIC_SERVER_URL` | `http://localhost:3000` |

Everything else is optional for local browsing and is documented inside `.env.example`
(Stripe, PayPal, Google, Resend, `CRON_SECRET`, `ADMIN_ALERT_EMAILS`, `IP_SOURCE`, store defaults, ...).
**Never commit `.env.local` and never use live payment keys while developing.**

Check your setup at any time: `npm run check:env` (reports problems without printing secrets).

## 5. First data

For a **fresh development database** load demo products and users:

```bash
npm run seed
```

It prints the demo admin login (`admin@example.com`) with a **randomly generated password, shown once** (or set
`SEED_PASSWORD` first). **`seed` deletes all users and products. Use it only on a throw-away development
database.** It refuses to run when `NODE_ENV=production`.

For an **existing database** (data created before Phase 1) run the one-time, repeatable migration that normalises role
values and adds the `isBlocked` flag:

```bash
npm run migrate:roles
```

To create an Admin without demo data (also safe for production):

```bash
# macOS / Linux
ADMIN_EMAIL=you@example.com ADMIN_PASSWORD='Str0ng-Passw0rd' npm run create-admin
# Windows PowerShell
$env:ADMIN_EMAIL="you@example.com"; $env:ADMIN_PASSWORD="Str0ng-Passw0rd"; npm run create-admin
```

Passwords need 8-72 characters with an upper-case letter, a lower-case letter and a number.

## 6. Run the application

```bash
npm run dev          # http://localhost:3000
```

Production build: `npm run build`, then `npm start`. The build downloads the Geist fonts from Google Fonts, so it
needs internet access.

## 7. Operations tools

```bash
npm run ops -- alerts                          # open admin alerts (paid order without stock, payment mismatch ...)
npm run ops -- order show <orderId>
npm run ops -- order confirm-cod <orderId>
npm run ops -- order cancel <orderId> --reason "..." [--allow-paid]
npm run ops -- jobs run                        # run the maintenance job once, by hand
```

The maintenance job (`GET /api/cron/maintenance`, Bearer `CRON_SECRET`) must be called every 10 minutes by an
external scheduler. Full cron-job.org setup: `docs/OPERATIONS.md`, section 1.

## 8. Run the Phase 1 tests

The tests need a **running MongoDB server** (section 3) and nothing else. They do **not** use your `.env.local`.

* They connect to `TEST_MONGODB_URI` (default `mongodb://127.0.0.1:27017`) and work in their own databases:
  `nxtamazon_phase1_test`, `nxtamazon_phase1b_test`, `nxtamazon_phase1c_test`, `nxtamazon_phase1d_test`,
  `nxtamazon_http_test`.
* Those databases are dropped at the start and end of each run. Every drop is refused unless the database name ends in
  `_test`, so a real database cannot be wiped by a test.
* No real e-mail, payment or provider call is made (the HTTP runner replaces your Stripe / PayPal / Resend
  values with throw-away dummies).

To use another server: `TEST_MONGODB_URI=mongodb://host:27017 npm run test:phase1:all`
(PowerShell: `$env:TEST_MONGODB_URI="mongodb://host:27017"; npm run test:phase1:all`).

```bash
npm run test:phase1:all     # everything below, in order (roughly 5 minutes in total)

npm run test:phase1         # 24 tests: roles, validation, pricing, user model, migration, server-side order creation
npm run test:phase1b        # 36 tests: rate limiter, overselling (stock races), PayPal verification vs a LOCAL simulated PayPal
npm run test:phase1c        # 32 tests: crash-safe stock release, COD / cancellation policy, admin alerts, client-IP modes
npm run test:phase1d        # 17 tests: external-scheduler safety (locking, overlapping runs, Bearer auth, batching)
npm run test:phase1:http    # 43 tests: starts the app on port 3100, tests login, RBAC, order ownership,
                            #           Stripe webhook, rate limits, cron endpoint, then stops the app
npm run test:phase1:db      # only the four database suites
npm run test:m20            # 17 tests: Milestone 2.0 (e-mail stack vs a fake Resend API, zod 4, audit gate); no MongoDB needed
npm run test:all            # test:phase1:all + test:m20
npm run audit:gate          # dependency security gate (needs internet; fails on new advisories)
```

Each suite ends with `N/N passed` and exits non-zero on any failure. Notes:

* `[inventory]`, `[ALERT:...]` and `simulated crash` lines in the output are expected: the crash-recovery tests
  cause failures on purpose.
* The HTTP runner compiles pages on first use, so the first minute is slow. Its app log is written to your temp folder
  (`nxtamazon-http-test-app.log`); the path is printed if something fails.
* Port 3100 busy? `HTTP_TEST_PORT=3200 npm run test:phase1:http`.

Other checks: `npx tsc --noEmit` (types), `npm run lint`, `npm run build`.

**Not covered by these tests** (they need your provider accounts): the real Stripe, PayPal and Google sandboxes; follow
`docs/SANDBOX_TESTING.md`. PayPal logic is tested against a local simulator only, and Stripe's webhook against
genuinely signed local events only.

## 9. Project map (what Phase 1 added)

```
auth.ts / auth.config.ts        sign-in, role in session, blocked-user + Google policy, login rate limit
src/middleware.ts               gates /admin (Admin, Manager) and signed-in-only pages
src/lib/rbac.ts                 roles + permission map          src/lib/auth/guards.ts   server-side checks (DB is truth)
src/lib/actions/order.actions.ts        order creation (server pricing + stock reserve), PayPal, cancelMyOrder
src/lib/order-pricing.ts  order-payment.ts  order-lifecycle.ts  inventory.ts  alerts.ts  maintenance.ts  job-lock.ts
src/lib/rate-limit.ts  client-ip.ts  cron-auth.ts  stripe.ts
src/app/api/webhooks/stripe     verified Stripe webhook          src/app/api/cron/maintenance   scheduled job
src/app/api/health/client-ip    deployment self-check for IP trust
scripts/                        migrate-roles, create-admin, ops, check-env, tests/
docs/                           OPERATIONS.md, SANDBOX_TESTING.md
```

## 10. Before real customers (production checklist)

* **Hosting plan:** Vercel's *Hobby* plan is for non-commercial personal use only. A store that takes real payments
  needs a Pro/Enterprise plan or a host whose terms allow commercial use (`docs/OPERATIONS.md`, section 1a).
* Set `IP_SOURCE` for your host and verify it on the live URL (`docs/OPERATIONS.md`, section 5).
* Set `CRON_SECRET` (32+ characters) and schedule the maintenance job (`docs/OPERATIONS.md`, section 1).
* Complete the Stripe / PayPal / Google sandbox runbook, then switch to live keys.
* Run `npm run audit:gate` and resolve anything it reports.

## Known issues

* **Dependencies:** `npm audit` reports 0 advisories as of Milestone 2.0 (it was 41, with 5 critical in production
  dependencies; see `docs/DEPENDENCY_SECURITY.md`). New advisories appear over time: run `npm run audit:gate` regularly.
  `npm run lint` prints a harmless deprecation notice for `next lint`.
* An **unknown product URL** (e.g. `/product/does-not-exist`) returns a 500 error instead of a 404 page. This
  existed in the original project and is not fixed in Phase 1; it is planned with the storefront fixes.
* Phase 1 has no Admin Panel UI (Phase 2+). Customers have no "cancel order" button yet (the server action exists;
  the UI comes with the account pages in Phase 7).
* Orders placed before Phase 1 never deducted stock; correct such products' `countInStock` once by hand.

## Troubleshooting

| Symptom | Fix |
|---|---|
| `Could not reach MongoDB` / `ECONNREFUSED` | MongoDB is not running: section 3. For tests also check `TEST_MONGODB_URI`. |
| App fails on start with a Stripe / Resend / Auth error | a required variable is empty in `.env.local`; run `npm run check:env`. |
| Cannot sign in as the seeded admin | the seed prints a random password once; re-run `npm run seed`, set `SEED_PASSWORD`, or use `create-admin`. |
| `/admin` shows 404 | expected until Phase 2 (the access gate itself works). |
| `next build` fails fetching Google Fonts | the build machine needs internet access. |
| HTTP tests: "Something is already listening on port 3100" | `HTTP_TEST_PORT=<free port>`. |
