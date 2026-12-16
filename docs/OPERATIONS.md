# Operations guide

Covers the scheduled job (external scheduler), stock handling, the cancellation / Cash on Delivery policy, admin alerts and how to
verify client-IP handling in your deployment. Admin tooling before the Phase 4 dashboard is `npm run ops`.

## 1. Scheduled maintenance job (REQUIRED): external scheduler (cron-job.org)

The project runs on Vercel **Hobby** and uses an **external scheduler** instead of Vercel Cron. There is no
`vercel.json` cron entry and none must be added. cron-job.org calls the endpoint every 10 minutes.

**Endpoint contract**

| | |
|---|---|
| URL | `https://<your-domain>/api/cron/maintenance` |
| Method | `GET` (other methods are refused with 405) |
| Auth | header `Authorization: Bearer <CRON_SECRET>` (the scheme word is case-insensitive) |
| `200` | ran, or skipped because another run is in progress (`"skipped":true`) |
| `401` | missing/wrong token, or `CRON_SECRET` unset/shorter than 32 characters (the endpoint fails closed) |
| `500` | a step failed (`"errors":["<step name>"]`, details only in the server log); the scheduler should alert |

The secret is accepted **only** in the header, never in the URL (URLs end up in logs and job lists).

**What a run does** (each step independent; one failing step does not stop the others)

1. finishes stock releases that were interrupted (crash, DB hiccup),
2. gives back stock held by **unpaid PayPal/Stripe** orders older than `ORDER_RESERVATION_MINUTES` (60),
3. auto-cancels **unconfirmed COD** orders older than `COD_AUTO_CANCEL_HOURS` (48),
4. re-sends admin alert e-mails that failed.

**Built for a scheduler that gives up after 30 seconds:** a run starts no new work after 20 s and handles at most 100
items per step; the next run continues (`"moreWork":true` tells you a backlog existed). A normal run takes well under a second.

**Overlapping calls cannot cause duplicates.** Every step is idempotent by itself: stock release is claimed
atomically and restocked with exactly-once tokens, a COD order can be cancelled by only one caller, alerts are
deduplicated and a retry e-mail is claimed before sending. On top of that a lease lock makes a second run
that starts while one is active return `{"skipped":true}` immediately. The lock is only an optimisation; it expires
by itself after 2 minutes, so a crashed run can never block the job.

### Setup (about 10 minutes)

1. **Create the secret** (at least 32 characters; this gives 64): `openssl rand -hex 32`
2. **Vercel** -> Project -> Settings -> Environment Variables, scope *Production* (and Preview if you test there):
   `CRON_SECRET=<the secret>` and `IP_SOURCE=vercel` (plus the other variables from `.env.example`).
   **Redeploy** afterwards: environment variable changes only apply to new deployments.
3. **cron-job.org** -> create cronjob:
   - Title: `NXTAmazon maintenance`; URL: `https://<your-domain>/api/cron/maintenance`
   - Schedule: every 10 minutes
   - Advanced: request method `GET`; add a header named `Authorization` with value `Bearer <the secret>`
     (no quotes, no `<>`, exactly one space after `Bearer`)
   - Keep the request timeout at the maximum (30 s); enable notification on failure (and on recovery)
   - Optional: save responses, so you can read the JSON of past runs
4. **Test run** in the cron-job.org UI: expect status 200 and a body like
   `{"skipped":false,"ok":true,"errors":[],"durationMs":120,"moreWork":false,...}`.
   Then confirm 401 behaviour from your own machine (the token is never needed for this):

```bash
curl -i https://<your-domain>/api/cron/maintenance        # must be: HTTP 401  {"error":"unauthorized"}
curl -i -H "Authorization: Bearer $CRON_SECRET" https://<your-domain>/api/cron/maintenance   # must be: HTTP 200
```

(Menu names in cron-job.org may differ slightly from the above; the settings that matter are URL, GET, the
`Authorization` header, 10-minute schedule and failure notification. Their limits: confirm in their documentation.)

**Operating it**
- *Secret rotation:* generate a new secret, change `CRON_SECRET` in Vercel, redeploy, then update the header in
  cron-job.org. Until both match the job answers 401 (harmless: reservations just wait).
- *If the scheduler stops* (account disabled, repeated failures): nothing breaks immediately; abandoned checkouts hold
  stock and unconfirmed COD orders stay open until it runs again. Run it by hand with `npm run ops -- jobs run`.
  Keep failure notifications on so you hear about it.
- *Never* put the secret in the URL, in screenshots, or in the repository.

## 1a. Hosting plan before accepting real payments (Vercel Hobby is not allowed for commercial use)

Vercel's documentation states that **Hobby is restricted to non-commercial, personal use only**, and that all
commercial usage requires a **Pro or Enterprise** plan. Its fair-use guidelines describe commercial usage as a
deployment used for the financial gain of anyone involved in producing the project. A store that takes customer payments
(Stripe/PayPal/COD) is commercial, so **Hobby is fine for development and testing with sandbox keys, but not for
real customers**. Before switching Stripe/PayPal to live keys:

- [ ] move the project to a Vercel Pro (or Enterprise) team, or to another host whose terms allow commercial use;
- [ ] re-check `IP_SOURCE`, `CRON_SECRET` and the scheduler against the new production URL (section 5);
- [ ] re-read Vercel's current terms (`vercel.com/docs/limits/fair-use-guidelines`, `vercel.com/legal/terms`):
  this is a summary of their public documentation, not legal advice. If in doubt ask Vercel or a lawyer.

## 2. Stock handling

Stock is **reserved when the order is created** (atomic conditional update, never negative, no oversell) and
**released** on cancel/expiry. Release is crash-safe: claim -> restock with a per-release idempotency token stored
on the product in the same atomic update -> finish. A retry can never restock twice; an interrupted release stays
`stockReleasePending` and the maintenance job completes it. After 5 failed recoveries an alert is raised.

Known residual risk: a process crash in the few milliseconds *between reserving the first and the second product of
one multi-product order, before the order is saved*, leaves those products under-counted (never oversold). To audit
after an incident, compare each product's `countInStock` plus the quantity held by active reserved orders with
your physical stock:

```js
db.orders.aggregate([
  { $match: { stockReserved: true } }, { $unwind: "$items" },
  { $group: { _id: "$items.product", reserved: { $sum: "$items.quantity" } } }
])  // physical stock = product.countInStock + reserved (for orders not yet shipped)
```

Orders placed before this feature never deducted stock; correct those products' `countInStock` by hand once.

## 3. Cancellation and Cash on Delivery policy

| Situation | Who may cancel | Result |
|---|---|---|
| Unpaid PayPal/Stripe order | customer or staff | stock released |
| Unpaid PayPal/Stripe order left open | automatic | stock released after `ORDER_RESERVATION_MINUTES`; the order stays payable and re-reserves if stock remains when paid |
| COD order, **not yet confirmed** | customer or staff | cancelled, stock released |
| COD order not confirmed within `COD_AUTO_CANCEL_HOURS` | automatic | cancelled, stock released |
| COD order **confirmed** by staff | staff only | confirmed orders are never auto-cancelled |
| Paid order | staff only, explicit `--allow-paid` | cancelled; **you must refund in Stripe/PayPal** |
| Delivered order | nobody | refused |

A cancelled order cannot be paid. If a payment still arrives (e.g. the customer had the payment page open), the
order is not marked paid and a `payment_on_cancelled_order` alert is raised so it gets refunded.
Confirm a COD order as soon as you accept it: `npm run ops -- order confirm-cod <orderId>`
(the Phase 4 dashboard will do this with a button). Customers cancel through the `cancelMyOrder` server action
(UI button arrives with the account pages in Phase 7).

## 4. Admin alerts

Raised once per problem (replays and retries never duplicate), stored in MongoDB, e-mailed to `ADMIN_ALERT_EMAILS`
(comma separated) or, when unset, to every active Admin. If the e-mail cannot be sent the alert still exists and the
maintenance job retries. List and manage them:

```
npm run ops -- alerts                       # open alerts (add --all for resolved too)
npm run ops -- order show <orderId>
npm run ops -- alerts resolve <alertId> --note "refunded in Stripe, ref re_123"
```

| Alert | Meaning | What to do |
|---|---|---|
| `stock_issue` | Customer **paid**, but stock ran out meanwhile | Backorder it, or refund and cancel: `npm run ops -- order resolve-stock-issue <orderId> --note "..." [--cancel]` then refund in the provider dashboard |
| `stock_release_stuck` | A stock release failed 5+ times | Check DB health/logs, run `npm run ops -- jobs run`; product stock is too low until it finishes |
| `payment_amount_mismatch` | Provider reported another amount/currency; order NOT marked paid | Inspect the charge in Stripe/PayPal; refund it or correct the order manually |
| `payment_on_cancelled_order` | Money received for a cancelled order | Refund in the provider dashboard, then resolve the alert |

## 5. Verifying client IP handling (do this after every deployment change)

Rate limiting by IP is only as good as the IP. Whether a forwarding header can be trusted depends on your
infrastructure, so it is an explicit setting. **Unset = trust nothing** (per-IP limits off; per-account and per-email
limits still protect logins).

| Your hosting | Set | Why |
|---|---|---|
| Vercel (direct, your setup) | `IP_SOURCE=vercel` (also auto-detected when `VERCEL` is set) | Vercel overwrites `x-forwarded-for` (documented). Verify on the production URL with the check below |
| Cloudflare in front of your server | `IP_SOURCE=cloudflare` | uses `CF-Connecting-IP`; **origin must accept only Cloudflare** (IP allow-list, Tunnel or authenticated origin pulls) |
| AWS ALB / nginx / most load balancers (they *append* to `x-forwarded-for`) | `IP_SOURCE=forwarded-hops` and `TRUSTED_PROXY_HOPS=<number of proxies you run>` | takes the Nth entry from the **right**; the left side is client-forgeable. **The app must be reachable only through the proxy** |
| Several proxies (CDN + load balancer) | hops = number of them | e.g. Cloudflare + ALB: `2` (verify with the check below) |
| Direct to the internet / unsure | nothing | safe default |

`IP_SOURCE=unsafe-xff-first` exists for local tests only; `npm run check:env` fails it in production.

**Verification procedure** (needs `CRON_SECRET`; replace the host):

```bash
# 1. What does the app see? detectedIp must equal your real public IP (compare with: curl ifconfig.me)
curl -s -H "Authorization: Bearer $CRON_SECRET" https://your-site/api/health/client-ip

# 2. Forgery test: detectedIp must NOT become 6.6.6.6
curl -s -H "Authorization: Bearer $CRON_SECRET" -H "X-Forwarded-For: 6.6.6.6" https://your-site/api/health/client-ip

# 3. Cloudflare only: forged header straight at the origin must not be accepted / must be blocked
curl -s --resolve your-site:443:<ORIGIN_IP> -H "CF-Connecting-IP: 6.6.6.6" -H "Authorization: Bearer $CRON_SECRET" https://your-site/api/health/client-ip
# 4. Proxy setups: call the origin directly (bypassing the proxy). It should be unreachable from the internet.
```

Read the JSON: `perIpRateLimiting:false` means the IP could not be determined (per-IP limits off) and `warnings` lists
misconfigurations. Passing 1 and 2 on the real production URL is the sign-off. Checks 3-4 verify your *network*
(origin lock); the app cannot detect that from inside.
On IPv6, addresses are bucketed per /64 so rotating addresses inside one customer's block does not bypass limits.

## 6. Environment variables added in Phase 1

`IP_SOURCE`, `TRUSTED_PROXY_HOPS`, `CRON_SECRET` (>= 32 characters), `ORDER_RESERVATION_MINUTES`, `COD_AUTO_CANCEL_HOURS`,
`ADMIN_ALERT_EMAILS`, `TAX_RATE`, `BCRYPT_ROUNDS`, `SESSION_REFRESH_MS` (see `.env.example`).
