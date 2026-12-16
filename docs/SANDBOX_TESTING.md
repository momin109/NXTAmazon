# Sandbox test runbook: Stripe, PayPal, Google sign-in

These checks need real provider accounts, so they must be run by a person with credentials.
Everything else is covered by the automated suites (`npm run test:phase1`, `test:phase1b`,
`test:phase1:http`). Allow about 30 minutes.

## 0. Prepare

1. `cp .env.example .env.local`, then fill it in with **sandbox / test** keys only.
2. `npm run check:env`. Fix every FAIL before continuing. It verifies the MongoDB connection, the PayPal
   credentials (and that the sandbox URL matches sandbox keys), the Stripe key mode, and prints the exact
   Google redirect URI to register.
3. `npm run migrate:roles`, then `npm run seed` (prints the demo admin password once), then `npm run dev`.
4. Handy check after every step (mongosh):
   ```js
   db.orders.find({}, {paymentMethod:1,isPaid:1,totalPrice:1,stockReserved:1,stockIssue:1,"paymentResult.pricePaid":1}).sort({createdAt:-1}).limit(3)
   db.products.find({slug:"<slug>"}, {countInStock:1})
   ```

## 1. Stripe (test mode)

Setup: dashboard -> Developers -> API keys (test) -> `STRIPE_SECRET_KEY`, `NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY`.
In a second terminal: `stripe listen --forward-to localhost:3000/api/webhooks/stripe`. Copy the printed `whsec_...`
into `STRIPE_WEBHOOK_SECRET` and restart `npm run dev`.

| # | Do | Expected |
|---|----|----------|
| S1 | Sign in as a customer, add 2 of a product, check out with **Stripe**, pay with `4242 4242 4242 4242` (any future date, any CVC) | Success page; order shows paid; `isPaid:true`, `pricePaid` = order total, `stockReserved:true`; product stock reduced by 2 **once** (not 4) |
| S2 | Same, with the declined card `4000 0000 0000 9995` | Error shown; order stays `isPaid:false`; stock still reserved |
| S3 | 3-D Secure card `4000 0025 0000 3155`, complete the challenge | Paid as in S1 |
| S4 | `stripe events resend <evt_id>` for the S1 charge | HTTP 200; `paidAt` unchanged; no second receipt e-mail |
| S5 | Open `/checkout/<S1 order id>` while signed in as a **different** customer | 404 |
| S6 | Stripe dashboard -> webhook endpoint: send a test `charge.succeeded` whose `metadata.orderId` is a real order but amount differs | 400, order unchanged |

## 2. PayPal (sandbox)

Setup: developer.paypal.com -> Apps & Credentials -> Sandbox -> create an app. Set `PAYPAL_CLIENT_ID`, `PAYPAL_APP_SECRET`,
`PAYPAL_API_URL=https://api-m.sandbox.paypal.com`. Use the sandbox **personal** (buyer) account to pay.

| # | Do | Expected |
|---|----|----------|
| P1 | Check out with **PayPal**, approve as the sandbox buyer | Order paid; `pricePaid` equals total; `paymentResult.email_address` = buyer; receipt e-mail once; stock reduced once |
| P2 | Click Pay, then close the PayPal window without approving | Order unpaid, still reserved; can pay again |
| P3 | Pay, then reload the order page and press the PayPal button again (if shown) | No second charge in the sandbox account |
| P4 | Place a PayPal order, do not pay, set `ORDER_RESERVATION_MINUTES=1`, wait, then `curl -H "Authorization: Bearer $CRON_SECRET" localhost:3000/api/cron/maintenance` | `released >= 1`; product stock restored; `stockReserved:false`. Paying that order afterwards re-reserves stock |
| P5 | Customer A starts an order; as customer B call the order page / pay | 404 / "Order not found" |

## 3. Google sign-in

Setup: Google Cloud Console -> APIs & Services -> Credentials -> OAuth client (Web). Authorised redirect URI:
`<NEXT_PUBLIC_SERVER_URL>/api/auth/callback/google`. Set `AUTH_GOOGLE_ID`, `AUTH_GOOGLE_SECRET`. For an app in
"Testing" status add your Google accounts as test users.

| # | Do | Expected |
|---|----|----------|
| G1 | Click **Sign in with Google** with a Google account that has no store account | Signed in; `users` doc created with `role:"User"`, `isBlocked:false` |
| G2 | Register a password account with e-mail X, sign out, then use Google with the same address X | Redirected to `/sign-in` with the "already registered with a password" message; **no** session; the Google login is NOT linked |
| G3 | Set `isBlocked:true` on the G1 user, sign out, Google sign-in again | Access denied message; no session |
| G4 | Sign in via Google, then set `isBlocked:true` | Within about a minute the session ends (any page load signs you out) |
| G5 | Google user visits `/admin` | Redirected home |

## 4. Operations checks (no provider account needed, but needs Resend for e-mail)

| # | Do | Expected |
|---|----|----------|
| O1 | Place a COD order; wait or backdate `createdAt` beyond `COD_AUTO_CANCEL_HOURS`; run the maintenance endpoint | Order `isCancelled:true`, `cancelledBy:"system"`, stock restored; order page shows the cancelled notice |
| O2 | Place a COD order, `npm run ops -- order confirm-cod <id>`, backdate and run maintenance | Not cancelled |
| O3 | Force a stock issue (see `docs/OPERATIONS.md` section 4): pay an order whose hold expired while stock sold out | Admin e-mail arrives; `npm run ops -- alerts` lists it; resolving it clears the order flag |
| O4 | After deploying, run the client-IP verification in `docs/OPERATIONS.md` section 5 | detectedIp = your IP; forged `X-Forwarded-For` does not change it |

## 5. Record results

Copy the S/P/G tables into your release notes with PASS/FAIL and the order ids you used. Any FAIL blocks sign-off.
