/**
 * Phase 1 HTTP tests, against a RUNNING app that uses the same "_test" database.
 * Easiest way to run them (starts the app, runs this file, stops the app):   npm run test:phase1:http
 * (See scripts/tests/run-http-tests.ts. Running this file directly needs the app started by hand with the
 * environment that runner uses.)
 */
import assert from "node:assert/strict";
import bcrypt from "bcryptjs";
import Stripe from "stripe";
import mongoose from "mongoose";
import { assertTestDatabase } from "./helpers";

const BASE = process.env.BASE_URL || "http://localhost:3000";
const WEBHOOK_SECRET = process.env.STRIPE_WEBHOOK_SECRET || "whsec_test";
const PASSWORD = "Str0ngPassw0rd";

type Result = { name: string; ok: boolean; error?: string };
const results: Result[] = [];
async function test(name: string, fn: () => Promise<void>) {
  try {
    await fn();
    results.push({ name, ok: true });
    console.log(`  PASS  ${name}`);
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    results.push({ name, ok: false, error: msg });
    console.log(`  FAIL  ${name}\n        ${msg.split("\n").slice(0, 3).join(" | ")}`);
  }
}

const http = (path: string, cookie = "", init: RequestInit = {}) =>
  fetch(BASE + path, {
    redirect: "manual",
    signal: AbortSignal.timeout(150_000),
    ...init,
    headers: { ...(cookie ? { cookie } : {}), ...(init.headers || {}) },
  });

function cookiesFrom(res: Response, jar: Map<string, string>) {
  for (const c of res.headers.getSetCookie()) {
    const [pair] = c.split(";");
    const i = pair.indexOf("=");
    const k = pair.slice(0, i);
    const v = pair.slice(i + 1);
    if (!v) jar.delete(k);
    else jar.set(k, v);
  }
}
const cookieHeader = (jar: Map<string, string>) => [...jar].map(([k, v]) => `${k}=${v}`).join("; ");

async function loginRaw(email: string, password = PASSWORD, ip?: string) {
  const jar = new Map<string, string>();
  const csrfRes = await http("/api/auth/csrf");
  cookiesFrom(csrfRes, jar);
  const { csrfToken } = (await csrfRes.json()) as { csrfToken: string };
  const res = await http("/api/auth/callback/credentials", cookieHeader(jar), {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded", ...(ip ? { "x-forwarded-for": ip } : {}) },
    body: new URLSearchParams({ csrfToken, email, password, callbackUrl: BASE + "/" }),
  });
  cookiesFrom(res, jar);
  return { cookie: cookieHeader(jar), location: res.headers.get("location") || "" };
}
const login = async (email: string, password = PASSWORD, ip?: string) => (await loginRaw(email, password, ip)).cookie;
const session = async (cookie: string) => (await http("/api/auth/session", cookie)).json() as Promise<null | { user?: { role?: string; email?: string } }>;
const loc = (r: Response) => r.headers.get("location") || "";

async function main() {
  const uri = process.env.MONGODB_URI;
  if (!uri) throw new Error("MONGODB_URI is required (must be the same DB the running app uses)");
  await mongoose.connect(uri);
  assertTestDatabase(mongoose.connection.name); // the app under test must use a database ending in "_test"
  await mongoose.connection.dropDatabase();

  const User = (await import("../../src/lib/db/models/user.model")).default;
  const Product = (await import("../../src/lib/db/models/product.model")).default;
  const Order = (await import("../../src/lib/db/models/order.model")).default;

  const hash = await bcrypt.hash(PASSWORD, 4);
  const mk = (name: string, role: string, extra: Record<string, unknown> = {}) =>
    User.collection.insertOne({ name, email: `${name}@example.com`, password: hash, role, isBlocked: false, ...extra }).then((r) => r.insertedId);
  const adminId = await mk("admin", "Admin");
  await mk("manager", "Manager");
  const aliceId = await mk("alice", "User");
  const bobId = await mk("bob", "User");
  await mk("blocked", "User", { isBlocked: true });
  await mk("victim", "User");
  await mk("legacy", "admin"); // old lower-case role value
  void adminId;

  const product = await Product.create({
    name: "Shirt", slug: "shirt", category: "T-Shirts", images: ["/images/p11-1.jpg"], brand: "B", description: "d",
    price: 10, listPrice: 12, countInStock: 5, isPublished: true,
  });
  const orderOf = (user: unknown, paymentMethod: string) =>
    Order.create({
      user, paymentMethod, itemsPrice: 20, shippingPrice: 6.9, taxPrice: 3, totalPrice: 29.9,
      expectedDeliveryDate: new Date(Date.now() + 3 * 86400000),
      shippingAddress: { fullName: "A", street: "s", city: "c", postalCode: "1", province: "p", phone: "1", country: "US" },
      items: [{ product: product._id, clientId: "c", name: "Shirt", slug: "shirt", image: "/images/p11-1.jpg", category: "T-Shirts", price: 10, countInStock: 5, quantity: 2 }],
    });
  const aliceCod = await orderOf(aliceId, "Cash On Delivery");
  const aliceStripe = await orderOf(aliceId, "Stripe");
  const bobStripe = await orderOf(bobId, "Stripe");
  const bobCod = await orderOf(bobId, "Cash On Delivery");

  console.log("\n[Authentication]");
  const cookies: Record<string, string> = {};
  for (const n of ["admin", "manager", "alice", "bob", "legacy"]) cookies[n] = await login(`${n}@example.com`);
  await test("valid credentials sign in with the right role in the session", async () => {
    assert.equal((await session(cookies.admin))?.user?.role, "Admin");
    assert.equal((await session(cookies.manager))?.user?.role, "Manager");
    assert.equal((await session(cookies.alice))?.user?.role, "User");
  });
  await test("wrong password and unknown email get no session", async () => {
    assert.equal(await session(await login("alice@example.com", "WrongPassw0rd")), null);
    assert.equal(await session(await login("nobody@example.com")), null);
  });
  await test("blocked user cannot sign in (correct password, no session)", async () => {
    assert.equal(await session(await login("blocked@example.com")), null);
  });
  await test("legacy role 'admin' is normalised to Admin in session AND database", async () => {
    assert.equal((await session(cookies.legacy))?.user?.role, "Admin");
    assert.equal((await User.collection.findOne({ email: "legacy@example.com" }))?.role, "Admin");
  });
  await test("old low-cost bcrypt hash is upgraded on login", async () => {
    const u = await User.findOne({ email: "alice@example.com" }).select("+password");
    assert.equal(bcrypt.getRounds(u!.password!), 12);
  });
  await test("a user blocked while signed in loses the session (after refresh interval)", async () => {
    const c = await login("victim@example.com");
    assert.equal((await session(c))?.user?.email, "victim@example.com");
    await User.collection.updateOne({ email: "victim@example.com" }, { $set: { isBlocked: true } });
    await new Promise((r) => setTimeout(r, 1200)); // server runs with SESSION_REFRESH_MS=500
    assert.equal(await session(c), null);
  });
  await test("sign-in page has no pre-filled admin credentials", async () => {
    const html = await (await http("/sign-in")).text();
    assert.ok(html.includes("Sign In"));
    assert.ok(!html.includes("admin@example.com"));
    assert.ok(!html.includes("123456"));
  });
  await test("signed-in user cannot be bounced to an external callbackUrl (open redirect)", async () => {
    for (const bad of ["https://evil.com", "//evil.com"]) {
      const r = await http(`/sign-in?callbackUrl=${encodeURIComponent(bad)}`, cookies.alice);
      assert.ok([302, 303, 307].includes(r.status), String(r.status));
      assert.ok(!loc(r).includes("evil.com"), loc(r));
    }
  });

  console.log("\n[Admin area authorization (middleware)]");
  await test("anonymous -> redirected to sign-in", async () => {
    const r = await http("/admin");
    assert.ok([302, 307].includes(r.status), String(r.status));
    assert.match(loc(r), /\/sign-in\?callbackUrl=/);
  });
  await test("signed-in User -> redirected home, never reaches /admin", async () => {
    for (const p of ["/admin", "/admin/overview", "/admin/users"]) {
      const r = await http(p, cookies.alice);
      assert.ok([302, 307].includes(r.status), `${p} ${r.status}`);
      assert.ok(!loc(r).includes("/sign-in") && !loc(r).includes("/admin"), loc(r));
    }
  });
  await test("Manager and Admin pass the gate (404 only because the admin pages arrive in Phase 2)", async () => {
    for (const c of [cookies.manager, cookies.admin]) {
      const r = await http("/admin/overview", c);
      assert.equal(r.status, 404);
    }
  });
  await test("GHSA-f82v-jwr5-mffw regression: the x-middleware-subrequest header cannot skip the /admin gate", async () => {
    // Fixed in the Milestone 2.0 upgrade (Next 15.1.7 let the 5x 'src/middleware' variant straight through).
    const variants = ["middleware", "src/middleware", "middleware:middleware:middleware:middleware:middleware", "src/middleware:src/middleware:src/middleware:src/middleware:src/middleware"];
    for (const v of variants) {
      const anon = await http("/admin", "", { headers: { "x-middleware-subrequest": v } });
      assert.ok([302, 307].includes(anon.status), `anonymous + "${v.slice(0, 24)}": ${anon.status}`);
      assert.match(loc(anon), /\/sign-in/);
      const user = await http("/admin/overview", cookies.alice, { headers: { "x-middleware-subrequest": v } });
      assert.ok([302, 307].includes(user.status), `user + "${v.slice(0, 24)}": ${user.status}`);
      assert.ok(!loc(user).includes("/admin"));
    }
  });
  await test("checkout/account stay protected for anonymous users", async () => {
    for (const p of ["/checkout", `/account/orders/${aliceCod._id}`, `/checkout/${aliceCod._id}`]) {
      const r = await http(p);
      assert.ok([302, 307].includes(r.status), `${p} ${r.status}`);
      assert.match(loc(r), /\/sign-in/);
    }
  });

  console.log("\n[Order ownership]");
  const orderPage = async (who: string, id: unknown) => (await http(`/account/orders/${id}`, cookies[who])).status;
  await test("owner can open own order", async () => {
    assert.equal(await orderPage("alice", aliceCod._id), 200);
    assert.equal(await orderPage("bob", bobCod._id), 200);
  });
  await test("another user gets 404 (cannot read someone else's order)", async () => {
    assert.equal(await orderPage("bob", aliceCod._id), 404);
    assert.equal(await orderPage("alice", bobStripe._id), 404);
  });
  await test("Manager and Admin can open any order; invalid ids give 404", async () => {
    assert.equal(await orderPage("manager", aliceCod._id), 200);
    assert.equal(await orderPage("admin", bobCod._id), 200);
    assert.equal(await orderPage("alice", "123456789012"), 404);
    assert.equal(await orderPage("alice", "not-an-id"), 404);
  });
  await test("payment page: owner 200, other user 404", async () => {
    assert.equal((await http(`/checkout/${aliceCod._id}`, cookies.alice)).status, 200);
    assert.equal((await http(`/checkout/${aliceCod._id}`, cookies.bob)).status, 404);
    assert.equal((await http(`/checkout/${bobStripe._id}`, cookies.alice)).status, 404);
  });

  console.log("\n[Stripe webhook]");
  const stripe = new Stripe("sk_test_dummy");
  const send = async (charge: Record<string, unknown>, opts: { badSig?: boolean; noSig?: boolean } = {}) => {
    const payload = JSON.stringify({ id: "evt_" + Math.random().toString(36).slice(2), object: "event", type: "charge.succeeded", data: { object: { object: "charge", paid: true, status: "succeeded", currency: "usd", billing_details: { email: "b@example.com" }, ...charge } } });
    const header = stripe.webhooks.generateTestHeaderString({ payload, secret: opts.badSig ? "whsec_wrong" : WEBHOOK_SECRET });
    return http("/api/webhooks/stripe", "", { method: "POST", body: payload, headers: opts.noSig ? {} : { "stripe-signature": header } });
  };
  const state = async (id: unknown) => Order.findById(id);
  await test("missing or forged signature is rejected (400) and nothing is paid", async () => {
    assert.equal((await send({ id: "ch_1", amount: 2990, metadata: { orderId: String(aliceStripe._id) } }, { noSig: true })).status, 400);
    assert.equal((await send({ id: "ch_1", amount: 2990, metadata: { orderId: String(aliceStripe._id) } }, { badSig: true })).status, 400);
    assert.equal((await state(aliceStripe._id))?.isPaid, false);
  });
  await test("amount mismatch is rejected (400), order stays unpaid", async () => {
    assert.equal((await send({ id: "ch_2", amount: 1, metadata: { orderId: String(aliceStripe._id) } })).status, 400);
    assert.equal((await state(aliceStripe._id))?.isPaid, false);
  });
  await test("wrong currency is rejected (400)", async () => {
    assert.equal((await send({ id: "ch_3", amount: 2990, currency: "eur", metadata: { orderId: String(aliceStripe._id) } })).status, 400);
    assert.equal((await state(aliceStripe._id))?.isPaid, false);
  });
  await test("charge for a non-Stripe order is rejected (400)", async () => {
    assert.equal((await send({ id: "ch_4", amount: 2990, metadata: { orderId: String(aliceCod._id) } })).status, 400);
    assert.equal((await state(aliceCod._id))?.isPaid, false);
  });
  await test("bad / missing / unknown order id -> 400", async () => {
    assert.equal((await send({ id: "ch_5", amount: 2990, metadata: { orderId: "nope" } })).status, 400);
    assert.equal((await send({ id: "ch_6", amount: 2990, metadata: {} })).status, 400);
    assert.equal((await send({ id: "ch_7", amount: 2990, metadata: { orderId: "665f0f0f0f0f0f0f0f0f0f99" } })).status, 400);
  });
  await test("correct signed charge marks the order paid, stores pricePaid, DB connection works", async () => {
    const r = await send({ id: "ch_ok", amount: 2990, metadata: { orderId: String(aliceStripe._id) } });
    assert.equal(r.status, 200, await r.clone().text());
    const o = await state(aliceStripe._id);
    assert.equal(o?.isPaid, true);
    assert.equal(o?.paymentResult?.pricePaid, "29.90");
    assert.equal(o?.paymentResult?.status, "COMPLETED");
    assert.ok(o?.paidAt);
  });
  await test("replayed webhook is harmless (paidAt unchanged)", async () => {
    const before = (await state(aliceStripe._id))?.paidAt?.getTime();
    const r = await send({ id: "ch_ok", amount: 2990, metadata: { orderId: String(aliceStripe._id) } });
    assert.equal(r.status, 200);
    assert.equal((await state(aliceStripe._id))?.paidAt?.getTime(), before);
  });

  console.log("\n[Brute-force protection on login]");
  for (const n of ["bruteforce", "clearme", "ipvictim", "dist"]) await mk(n, "User");
  const isLimited = (loc: string) => /code=rate_limited/.test(loc);
  await test("5 wrong passwords from one IP, then even the CORRECT password is refused (rate_limited)", async () => {
    for (let i = 0; i < 5; i++) {
      const r = await loginRaw("bruteforce@example.com", "WrongPassw0rd", "10.1.1.1");
      assert.ok(!isLimited(r.location), `attempt ${i + 1} should be a normal failure: ${r.location}`);
      assert.equal(await session(r.cookie), null);
    }
    const r = await loginRaw("bruteforce@example.com", PASSWORD, "10.1.1.1");
    assert.ok(isLimited(r.location), r.location);
    assert.equal(await session(r.cookie), null);
  });
  await test("the same account is still reachable from a different IP (attacker cannot lock the owner out)", async () => {
    const r = await loginRaw("bruteforce@example.com", PASSWORD, "10.1.1.2");
    assert.equal((await session(r.cookie))?.user?.email, "bruteforce@example.com");
  });
  await test("a successful login resets the account counter", async () => {
    for (let i = 0; i < 4; i++) await loginRaw("clearme@example.com", "WrongPassw0rd", "10.1.2.1");
    assert.equal((await session((await loginRaw("clearme@example.com", PASSWORD, "10.1.2.1")).cookie))?.user?.email, "clearme@example.com");
    for (let i = 0; i < 4; i++) await loginRaw("clearme@example.com", "WrongPassw0rd", "10.1.2.1");
    const r = await loginRaw("clearme@example.com", PASSWORD, "10.1.2.1"); // 5th since reset: still allowed
    assert.equal((await session(r.cookie))?.user?.email, "clearme@example.com");
  });
  await test("one IP trying many accounts is cut off after 40 attempts (even for a valid user)", async () => {
    for (let i = 0; i < 40; i++) await loginRaw(`nobody${i}@example.com`, "WrongPassw0rd", "10.1.3.1");
    const r = await loginRaw("ipvictim@example.com", PASSWORD, "10.1.3.1");
    assert.ok(isLimited(r.location), r.location);
    const other = await loginRaw("ipvictim@example.com", PASSWORD, "10.1.3.2");
    assert.equal((await session(other.cookie))?.user?.email, "ipvictim@example.com");
  });
  await test("distributed guessing: 20 attempts on one e-mail from 20 IPs locks that e-mail (21st refused)", async () => {
    for (let i = 0; i < 20; i++) await loginRaw("dist@example.com", "WrongPassw0rd", `10.2.0.${i + 1}`);
    const r = await loginRaw("dist@example.com", PASSWORD, "10.2.0.200");
    assert.ok(isLimited(r.location), r.location);
  });

  console.log("\n[Scheduled maintenance endpoint]");
  const CRON = process.env.CRON_SECRET || "";
  if (CRON.length < 32) throw new Error("CRON_SECRET (>= 32 chars) must be set for the HTTP tests, on the app and here");
  await test("rejects missing / wrong secret (401)", async () => {
    assert.equal((await http("/api/cron/maintenance")).status, 401);
    assert.equal((await http("/api/cron/maintenance", "", { headers: { authorization: "Bearer wrong" } })).status, 401);
    assert.equal((await http("/api/cron/maintenance", "", { headers: { authorization: "Bearer " } })).status, 401);
  });
  await test("with the secret it releases an expired unpaid PayPal reservation and restores stock", async () => {
    const p = await Product.create({ name: "Cron Shirt", slug: "cron-shirt", category: "T-Shirts", images: ["/i.jpg"], brand: "B", description: "d", price: 10, listPrice: 12, countInStock: 3, isPublished: true });
    const o = await orderOf(aliceId, "PayPal");
    await Order.collection.updateOne({ _id: o._id } as never, { $set: { stockReserved: true, createdAt: new Date(Date.now() - 3 * 3600 * 1000), items: [{ product: p._id, clientId: "c", name: "x", slug: "x", image: "/i.jpg", category: "x", price: 10, countInStock: 5, quantity: 2 }] } });
    const r = await http("/api/cron/maintenance", "", { headers: { authorization: `Bearer ${CRON}` } });
    assert.equal(r.status, 200);
    const body = (await r.json()) as { expiredReservations: { released: number }; recoveredReleases: unknown; codAutoCancel: unknown; alertEmails: unknown };
    assert.ok(body.expiredReservations.released >= 1, JSON.stringify(body));
    assert.ok(body.recoveredReleases && body.codAutoCancel && body.alertEmails);
    assert.equal((await Product.findById(p._id))?.countInStock, 5);
    assert.equal((await Order.findById(o._id))?.stockReserved, false);
  });

  console.log("\n[External scheduler (cron-job.org style requests)]");
  // What cron-job.org sends: a plain GET with the custom header configured in its UI.
  const schedulerCall = (headers: Record<string, string> = { authorization: `Bearer ${CRON}` }, path = "/api/cron/maintenance", method = "GET") =>
    http(path, "", { method, headers: { "user-agent": "cron-job.org", accept: "*/*", ...headers } });
  await test("authorised GET -> 200, JSON, never cached, run summary", async () => {
    const r = await schedulerCall();
    assert.equal(r.status, 200);
    assert.match(r.headers.get("content-type") ?? "", /application\/json/);
    assert.equal(r.headers.get("cache-control"), "no-store");
    const j = (await r.json()) as { ok: boolean; skipped: boolean; durationMs: number; errors: string[]; moreWork: boolean };
    assert.equal(j.ok, true);
    assert.equal(j.skipped, false);
    assert.equal(typeof j.durationMs, "number");
    assert.deepEqual(j.errors, []);
    assert.equal(j.moreWork, false);
  });
  await test("401 for: no header, wrong token, token in query string, other scheme, empty bearer (and a clear JSON body)", async () => {
    const cases: [string, Record<string, string>, string][] = [
      ["no header", {}, "/api/cron/maintenance"],
      ["wrong token", { authorization: "Bearer not-the-secret" }, "/api/cron/maintenance"],
      ["secret in query only", {}, `/api/cron/maintenance?secret=${CRON}`],
      ["secret in query + token param", {}, `/api/cron/maintenance?token=${CRON}&key=${CRON}`],
      ["Basic scheme", { authorization: `Basic ${CRON}` }, "/api/cron/maintenance"],
      ["empty bearer", { authorization: "Bearer " }, "/api/cron/maintenance"],
      ["token without scheme", { authorization: CRON }, "/api/cron/maintenance"],
      ["token with a trailing character", { authorization: `Bearer ${CRON}x` }, "/api/cron/maintenance"],
    ];
    for (const [label, headers, path] of cases) {
      const r = await schedulerCall(headers, path);
      assert.equal(r.status, 401, label);
      assert.match(r.headers.get("www-authenticate") ?? "", /^Bearer/, label);
      assert.deepEqual(await r.json(), { error: "unauthorized" }, label);
    }
  });
  await test("scheme name is case-insensitive ('bearer <secret>' works, as a hand-typed header might be)", async () => {
    assert.equal((await schedulerCall({ authorization: `bearer ${CRON}` })).status, 200);
  });
  await test("only GET runs the job: POST / PUT / DELETE are refused (405) even with a valid token", async () => {
    for (const m of ["POST", "PUT", "DELETE"]) assert.equal((await schedulerCall({ authorization: `Bearer ${CRON}` }, "/api/cron/maintenance", m)).status, 405, m);
  });
  await test("the diagnostics endpoint uses the same strict auth (401 JSON)", async () => {
    const r = await schedulerCall({}, "/api/health/client-ip");
    assert.equal(r.status, 401);
    assert.deepEqual(await r.json(), { error: "unauthorized" });
  });
  await test("10 OVERLAPPING scheduler calls over HTTP: all answer 200 and every effect happens exactly once", async () => {
    const mkProd = async (stock: number) => Product.create({ name: "Race " + Math.random().toString(36).slice(2, 6), slug: "race-" + Math.random().toString(36).slice(2), category: "T-Shirts", images: ["/i.jpg"], brand: "B", description: "d", price: 10, listPrice: 12, countInStock: stock, isPublished: true });
    const staleOnline: { o: { _id: unknown }; p: { _id: unknown } }[] = [];
    const staleCod: { o: { _id: unknown }; p: { _id: unknown } }[] = [];
    const seed = async (method: string, hours: number, bucket: typeof staleOnline) => {
      const p = await mkProd(8); // 10 originally, 2 reserved by the order below
      const o = await orderOf(aliceId, method);
      await Order.collection.updateOne({ _id: o._id } as never, { $set: { stockReserved: true, createdAt: new Date(Date.now() - hours * 3600_000), items: [{ product: p._id, clientId: "c", name: "x", slug: "x", image: "/i.jpg", category: "x", price: 10, countInStock: 5, quantity: 2 }] } });
      bucket.push({ o, p });
    };
    for (let i = 0; i < 4; i++) await seed("PayPal", 3, staleOnline);
    for (let i = 0; i < 4; i++) await seed("Cash On Delivery", 100, staleCod);
    const started = Date.now();
    const res = await Promise.all(Array.from({ length: 10 }, () => schedulerCall()));
    const elapsed = Date.now() - started;
    assert.ok(res.every((r) => r.status === 200), res.map((r) => r.status).join(","));
    const bodies = (await Promise.all(res.map((r) => r.json()))) as { skipped: boolean; ok: boolean; expiredReservations?: { released: number }; codAutoCancel?: { cancelled: number } }[];
    assert.ok(bodies.every((b) => b.ok));
    assert.equal(bodies.reduce((n, b) => n + (b.expiredReservations?.released ?? 0), 0), 4, "each stale online order released by exactly one call");
    assert.equal(bodies.reduce((n, b) => n + (b.codAutoCancel?.cancelled ?? 0), 0), 4, "each stale COD order cancelled by exactly one call");
    for (const { o, p } of [...staleOnline, ...staleCod]) {
      assert.equal((await Product.findById(p._id))?.countInStock, 10, "stock restored exactly once, never twice");
      assert.equal((await Order.findById(o._id))?.stockReserved, false);
    }
    for (const { o } of staleCod) assert.equal((await Order.findById(o._id))?.isCancelled, true);
    for (const { o } of staleOnline) assert.equal((await Order.findById(o._id))?.isCancelled, false);
    assert.ok(elapsed < 20_000, `took ${elapsed} ms; must stay well inside the scheduler's 30 s timeout`);
  });

  console.log("\n[Client IP diagnostics endpoint]");
  const diag = (headers: Record<string, string> = {}, auth = true) =>
    http("/api/health/client-ip", "", { headers: { ...(auth ? { authorization: `Bearer ${CRON}` } : {}), ...headers } });
  await test("requires the secret (401 without / with a wrong one)", async () => {
    assert.equal((await diag({}, false)).status, 401);
    assert.equal((await diag({ authorization: "Bearer nope" }, false)).status, 401);
  });
  await test("reports the configured mode, the detected IP and warnings", async () => {
    const r = await diag({ "x-forwarded-for": "203.0.113.55" });
    assert.equal(r.status, 200);
    const j = (await r.json()) as { ipSource: string; detectedIp: string; perIpRateLimiting: boolean; warnings: string[]; seenHeaders: Record<string, string | null> };
    assert.equal(j.ipSource, process.env.EXPECT_IP_SOURCE || "unsafe-xff-first");
    assert.equal(j.detectedIp, process.env.EXPECT_DETECTED_IP || "203.0.113.55");
    assert.equal(j.seenHeaders["x-forwarded-for"], "203.0.113.55");
    assert.ok(Array.isArray(j.warnings));
  });
  await test("does not echo cookies or authorization headers", async () => {
    const r = await diag({ cookie: "session=SECRET123" });
    const text = await r.text();
    assert.ok(!text.includes("SECRET123") && !text.includes(CRON));
  });

  console.log("\n[Cancelled orders and payment alerts]");
  const AdminAlert = (await import("../../src/lib/db/models/admin-alert.model")).default;
  await test("a signed Stripe charge for a CANCELLED order is not applied, answers 200, and raises a critical alert (once)", async () => {
    const o = await orderOf(aliceId, "Stripe");
    await Order.updateOne({ _id: o._id }, { $set: { isCancelled: true, cancelReason: "test" } });
    const r1 = await send({ id: "ch_cancelled", amount: 2990, metadata: { orderId: String(o._id) } });
    assert.equal(r1.status, 200, await r1.clone().text());
    const r2 = await send({ id: "ch_cancelled", amount: 2990, metadata: { orderId: String(o._id) } }); // Stripe retry
    assert.equal(r2.status, 200);
    assert.equal((await Order.findById(o._id))?.isPaid, false);
    const alerts = await AdminAlert.find({ type: "payment_on_cancelled_order", orderId: String(o._id) });
    assert.equal(alerts.length, 1);
    assert.equal(alerts[0].severity, "critical");
  });
  await test("a mismatched Stripe charge also raises a critical alert (once, even if Stripe retries)", async () => {
    const o = await orderOf(aliceId, "Stripe");
    for (let i = 0; i < 2; i++) assert.equal((await send({ id: "ch_mismatch", amount: 5, metadata: { orderId: String(o._id) } })).status, 400);
    const alerts = await AdminAlert.find({ type: "payment_amount_mismatch", orderId: String(o._id) });
    assert.equal(alerts.length, 1);
    assert.equal((await Order.findById(o._id))?.isPaid, false);
  });
  await test("the payment page of a cancelled order redirects to the order page instead of offering payment", async () => {
    const o = await orderOf(aliceId, "Cash On Delivery");
    await Order.updateOne({ _id: o._id }, { $set: { isCancelled: true, cancelReason: "test" } });
    const r = await http(`/checkout/${o._id}`, cookies.alice);
    assert.ok([302, 303, 307].includes(r.status), String(r.status));
    assert.match(loc(r), new RegExp(`/account/orders/${o._id}`));
    const page = await http(`/account/orders/${o._id}`, cookies.alice);
    assert.equal(page.status, 200);
    assert.match(await page.text(), /This order was cancelled/);
  });

  assertTestDatabase(mongoose.connection.name);
  await mongoose.connection.dropDatabase();
  await mongoose.disconnect();
  const failed = results.filter((r) => !r.ok);
  console.log(`\n${results.length - failed.length}/${results.length} passed`);
  if (failed.length) {
    console.log("FAILED:\n" + failed.map((f) => ` - ${f.name}: ${f.error}`).join("\n"));
    process.exit(1);
  }
  process.exit(0);
}
main().catch((e) => {
  console.error("HTTP test run crashed:", e);
  process.exit(1);
});
