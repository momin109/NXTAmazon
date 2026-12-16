# Dependency security (Milestone 2.0)

## Result

| `npm audit` | Before (Phase 1 lockfile) | After (Milestone 2.0) |
|---|---|---|
| All dependencies | 41 (5 critical, 18 high, 11 moderate, 7 low) | **0** |
| Production dependencies only | 26 (5 critical, 11 high, 6 moderate, 4 low) | **0** |

Run `npm run audit:gate` (needs internet) before every release and at the end of every milestone. It fails on any
production advisory of severity moderate or higher, and on any high/critical advisory anywhere, unless the advisory is
listed in `docs/audit-allowlist.json` with a written reason and an expiry date (the file is currently empty).

## What was upgraded (exact versions from the two lockfiles)

Only the 17 packages below changed among the direct dependencies; none were added or removed. Majors that were *not*
needed for security were deliberately not taken: Next 16, Mongoose 9, Stripe 23, Tailwind 4.

| Package | Before | After | Kind |
|---|---|---|---|
| `next` | 15.1.7 | 15.5.29 | prod |
| `eslint-config-next` | 15.1.7 | 15.5.29 | dev |
| `react`, `react-dom` | 19.0.0 | 19.3.1 | prod |
| `next-auth` | 5.0.0-beta.25 | 5.0.0-beta.32 | prod |
| `@auth/mongodb-adapter` | 3.7.4 | 3.11.3 | prod |
| `mongoose` | 8.10.1 | 8.24.9 | prod |
| `mongodb` | 6.13.0 | 6.20.0 | prod |
| `zod` | 3.24.2 | 4.6.7 (major) | prod |
| `@hookform/resolvers` | 4.1.0 | 5.9.2 (needed for zod 4) | prod |
| `react-hook-form` | 7.54.2 | 7.92.0 | prod |
| `resend` | 4.1.2 | 6.38.1 (major) | prod |
| `@react-email/components` | 0.0.33 | 1.0.12 (major) | prod |
| `react-email` (preview CLI) | 3.0.7 | 6.11.13 (major) | dev |
| `postcss` | 8.5.2 | 8.5.33 | dev |
| `eslint`, `@eslint/eslintrc` | 9.20.1, 3.2.0 | 9.39.5, 3.3.7 | dev |

Plus `package.json` `overrides`: `{"next": {"postcss": "^8.5.33"}}`. Next 15 pins an old, vulnerable `postcss` 8.4.31;
the override makes every PostCSS copy in the tree 8.5.33. The lockfile went from 707 to 634 packages.

## Advisories that mattered most

* **GHSA-f82v-jwr5-mffw (critical), Next.js middleware authorization bypass** (fixed from Next 15.2.3). It was
  **exploitable in this project's Phase 1 setup**: on the old versions a request carrying the header
  `x-middleware-subrequest: src/middleware` repeated five times skipped the middleware that gates `/admin`
  (the server answered 404 instead of redirecting to sign-in). Now every variant is redirected. A permanent regression
  test is in `scripts/tests/phase1.http.test.ts`. Phase 1 never exposed data through this (order pages and actions check
  access again on the server), but from Phase 2 on, admin routes also verify access outside middleware.
* **GHSA-8fpg-xm3f-6cx3 (critical), Auth.js: configuration errors can make existence-based auth checks fail open**
  (affected `next-auth` up to beta.31; beta.32 is the fix).
* **GHSA-mrhx-c7xc-m3w5 (high), zod memory exhaustion on oversized arrays.** Measured with the real order-input schema,
  300,000 items sent against a limit of 50: zod 3.24.2 took 1,300 ms, produced 900,000 error objects and used 255 MB of
  heap; zod 4.6.7 rejects it in about 0 ms with no per-item errors and 34 MB.
* Further critical/high advisories in `next`, `@auth/core`, `mongoose` and transitive tooling (cookie handling, image
  optimizer, dev-server origin checks, glob/minimatch/brace-expansion) are all resolved by the versions above.

## Code changes the upgrades required

| Change | Why |
|---|---|
| `src/lib/db/models/*.model.ts`: `extends Document<string>` | newer Mongoose types a document `_id` as `ObjectId`; the models declare it as a string |
| `user.model.ts`: `delete (ret as {password?: string}).password` | stricter TypeScript rule on `delete` |
| `src/lib/utils.ts` `formatError` reads `error.issues` | zod 4 removed `error.errors`; without this every validation error threw instead of showing a message |
| `emails/index.tsx` `sendPurchaseReceipt` throws on an API error | the Resend SDK returns errors instead of throwing, so a failed receipt looked like a success (callers already catch) |

## Evidence

* All regression suites pass on the final dependency set (see the milestone report): 152 tests = the 151 Phase 1
  tests plus 1 new regression test, and 17 new tests in `npm run test:m20`.
* Receipt e-mail rendering is identical under the old and new e-mail libraries (same text, compared directly).
* The new e-mail, zod and audit-gate tests run against local fakes: `scripts/tests/m20.test.ts`.

## Notes and not verified

* `next build` prints a warning that `jose` (used by Auth.js) references a compression API that the Edge runtime lacks.
  That code only runs for compressed encrypted tokens, which this app does not use; the middleware gate is covered by
  the HTTP tests.
* `npm run lint` prints a notice that `next lint` is deprecated in Next 15.5 and removed in Next 16. Migrating to the
  ESLint CLI is a small follow-up (`npx @next/codemod@canary next-lint-to-eslint-cli .`), not needed yet.
* Not verified: behaviour on Vercel itself, real Resend delivery (a fake Resend API was used), Windows/macOS.
* New advisories appear over time. Re-run `npm run audit:gate` regularly, not only at milestones.
