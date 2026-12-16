/**
 * Phase 1b tests: rate limiting, overselling protection, PayPal verification (against a LOCAL
 * simulated PayPal API - not PayPal's sandbox), Google sign-in policy.
 * Needs a REAL MongoDB:   npm run test:phase1b
 */
const FAKE_PAYPAL_PORT = 4010;
process.env.MONGODB_URI = testMongoUri("nxtamazon_phase1b_test");
process.env.RESEND_API_KEY = "re_test_dummy";
process.env.AUTH_SECRET = "test-secret-test-secret-test-secret";
process.env.BCRYPT_ROUNDS = "4"; // speed only
process.env.IP_SOURCE = "unsafe-xff-first"; // lets the tests choose client IPs via x-forwarded-for
process.env.PAYPAL_API_URL = `http://127.0.0.1:${FAKE_PAYPAL_PORT}`;
process.env.PAYPAL_CLIENT_ID = "fake-client";
process.env.PAYPAL_APP_SECRET = "fake-secret";

import assert from "node:assert/strict";
import { assertTestDatabase, printHint, testMongoUri } from "./helpers";
import http from "node:http";
import Module from "node:module";

// ---- stand-ins for things that only exist inside a running Next.js server -----------------
let currentSession: { user: { id: string } } | null = null;
let currentIp = "203.0.113.1";
const sentEmails: unknown[] = [];
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const M = Module as any;
const originalLoad = M._load;
M._load = function (request: string, ...rest: unknown[]) {
  if (/(^|\/)auth$/.test(request)) return { auth: async () => currentSession, signIn: async () => undefined, signOut: async () => undefined };
  if (request === "next/cache") return { revalidatePath() {} };
  if (request === "next/headers") return { headers: async () => new Headers({ "x-forwarded-for": currentIp }) };
  if (/(^|\/)emails$/.test(request)) return { sendPurchaseReceipt: async (a: unknown) => void sentEmails.push(a), sendAdminAlert: async () => undefined };
  if (request === "next/navigation") return { redirect() {} };
  return originalLoad.call(this, request, ...rest);
};

type Result = { name: string; ok: boolean; error?: string };
const results: Result[] = [];
async function test(name: string, fn: () => Promise<void> | void) {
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
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

// ---- local simulated PayPal API -------------------------------------------------------------
const paypalLog = { created: [] as { value: string; currency: string }[], captures: 0 };
const paypalScenario = { captureValue: undefined as string | undefined, captureCurrency: "USD", captureStatus: "COMPLETED" };
const orderAmounts = new Map<string, { value: string; currency_code: string }>();
const fakePaypal = http.createServer((req, res) => {
  let body = "";
  req.on("data", (c) => (body += c));
  req.on("end", () => {
    const send = (code: number, json: unknown) => {
      res.writeHead(code, { "content-type": "application/json" });
      res.end(JSON.stringify(json));
    };
    if (req.url === "/v1/oauth2/token") return send(200, { access_token: "fake-token" });
    if (req.url === "/v2/checkout/orders" && req.method === "POST") {
      const amount = JSON.parse(body).purchase_units[0].amount;
      paypalLog.created.push({ value: amount.value, currency: amount.currency_code });
      const id = "PP-" + Math.random().toString(36).slice(2, 10).toUpperCase();
      orderAmounts.set(id, amount);
      return send(201, { id, status: "CREATED" });
    }
    const m = req.url?.match(/^\/v2\/checkout\/orders\/([^/]+)\/capture$/);
    if (m) {
      paypalLog.captures++;
      const amount = orderAmounts.get(m[1]);
      if (!amount) return send(404, { name: "RESOURCE_NOT_FOUND" });
      return send(201, {
        id: m[1],
        status: paypalScenario.captureStatus,
        payer: { email_address: "buyer@example.com" },
        purchase_units: [{ payments: { captures: [{ id: "CAP-1", status: paypalScenario.captureStatus, amount: { value: paypalScenario.captureValue ?? amount.value, currency_code: paypalScenario.captureCurrency } }] } }],
      });
    }
    send(404, { name: "NOT_FOUND", url: req.url });
  });
});

async function main() {
  await new Promise<void>((r) => fakePaypal.listen(FAKE_PAYPAL_PORT, "127.0.0.1", r));
  const { connectToDatabase } = await import("../../src/lib/db");
  const mongoose = (await import("mongoose")).default;
  await connectToDatabase(process.env.MONGODB_URI);
  assertTestDatabase(mongoose.connection.name);
  await mongoose.connection.dropDatabase();

  const { consumeRateLimit, clearRateLimit, RATE_LIMITS } = await import("../../src/lib/rate-limit");
  const RateLimit = (await import("../../src/lib/db/models/rate-limit.model")).default;
  const User = (await import("../../src/lib/db/models/user.model")).default;
  const Product = (await import("../../src/lib/db/models/product.model")).default;
  const Order = (await import("../../src/lib/db/models/order.model")).default;
  await RateLimit.syncIndexes();
  await Order.syncIndexes();
  const inventory = await import("../../src/lib/inventory");
  const { markOrderPaid } = await import("../../src/lib/order-payment");
  const orderActions = await import("../../src/lib/actions/order.actions");
  const { registerUser } = await import("../../src/lib/actions/user.actions");
  const { evaluateGoogleSignIn } = await import("../../src/lib/auth/oauth-policy");

  // ------------------------------------------------------------------------------------------
  console.log("\n[Rate limiter - real MongoDB]");
  const rule = (key: string, limit = 5, windowSeconds = 60) => ({ key, limit, windowSeconds });
  await test("allows up to the limit, then blocks, with correct remaining / retryAfter", async () => {
    const r = rule("t:basic", 5, 60);
    const seen = [];
    for (let i = 0; i < 7; i++) seen.push(await consumeRateLimit(r));
    assert.deepEqual(seen.map((s) => s.allowed), [true, true, true, true, true, false, false]);
    assert.equal(seen[0].remaining, 4);
    assert.equal(seen[4].remaining, 0);
    assert.ok(seen[5].retryAfterSeconds >= 1 && seen[5].retryAfterSeconds <= 60);
  });
  await test("different keys are independent", async () => {
    for (let i = 0; i < 6; i++) await consumeRateLimit(rule("t:a", 5));
    assert.equal((await consumeRateLimit(rule("t:b", 5))).allowed, true);
  });
  await test("60 concurrent requests with limit 10 -> exactly 10 allowed", async () => {
    const res = await Promise.all(Array.from({ length: 60 }, () => consumeRateLimit(rule("t:conc", 10))));
    assert.equal(res.filter((r) => r.allowed).length, 10);
  });
  await test("30 concurrent requests racing on a brand-new key -> exactly 10 allowed, no crash", async () => {
    const res = await Promise.all(Array.from({ length: 30 }, () => consumeRateLimit(rule("t:fresh-race", 10))));
    assert.equal(res.filter((r) => r.allowed).length, 10);
  });
  await test("window expiry starts a fresh window (1s window)", async () => {
    const r = rule("t:expire", 2, 1);
    assert.equal((await consumeRateLimit(r)).allowed, true);
    assert.equal((await consumeRateLimit(r)).allowed, true);
    assert.equal((await consumeRateLimit(r)).allowed, false);
    await sleep(1200);
    const again = await consumeRateLimit(r);
    assert.equal(again.allowed, true);
    assert.equal(again.count, 1);
  });
  await test("expired-but-not-yet-purged document + 30 concurrent requests -> exactly `limit` allowed", async () => {
    await RateLimit.collection.insertOne({ key: "t:stale", count: 99, expiresAt: new Date(Date.now() - 5000) });
    const res = await Promise.all(Array.from({ length: 30 }, () => consumeRateLimit(rule("t:stale", 10))));
    assert.equal(res.filter((r) => r.allowed).length, 10);
  });
  await test("clearRateLimit resets a counter", async () => {
    const r = rule("t:clear", 1);
    await consumeRateLimit(r);
    assert.equal((await consumeRateLimit(r)).allowed, false);
    await clearRateLimit(r.key);
    assert.equal((await consumeRateLimit(r)).allowed, true);
  });
  await test("TTL index exists so old windows are purged by MongoDB", async () => {
    const idx = await RateLimit.collection.indexes();
    assert.ok(idx.some((i) => i.key?.expiresAt === 1 && i.expireAfterSeconds === 0), JSON.stringify(idx));
  });

  console.log("\n[Rate limiting on actions]");
  const strong = "Str0ngPassw0rd";
  await test("registerUser: 10 per IP per hour, 11th refused; other IP unaffected; limit applies before DB write", async () => {
    currentIp = "198.51.100.7";
    for (let i = 0; i < 10; i++) {
      const r = await registerUser({ name: "User " + i, email: `u${i}@example.com`, password: strong, confirmPassword: strong });
      assert.equal(r.success, true, JSON.stringify(r));
    }
    const blocked = await registerUser({ name: "Spam", email: "spam@example.com", password: strong, confirmPassword: strong });
    assert.equal(blocked.success, false);
    assert.match(String(blocked.error), /Too many requests/);
    assert.equal(await User.countDocuments({ email: "spam@example.com" }), 0);
    currentIp = "198.51.100.8";
    assert.equal((await registerUser({ name: "Other", email: "other@example.com", password: strong, confirmPassword: strong })).success, true);
  });
  await test("registerUser always creates role 'User' with a hashed password", async () => {
    const u = await User.findOne({ email: "u0@example.com" }).select("+password");
    assert.equal(u?.role, "User");
    assert.match(u!.password!, /^\$2[aby]\$/);
  });

  // ------------------------------------------------------------------------------------------
  console.log("\n[Inventory: no overselling - real MongoDB]");
  const owner = await User.create({ name: "Owner", email: "owner@example.com", password: "x" });
  const ownerId = String(owner._id);
  const address = { fullName: "A B", street: "1 Main", city: "NYC", postalCode: "10001", province: "NY", phone: "123", country: "US" };
  const mkProduct = (stock: number, over: Record<string, unknown> = {}) =>
    Product.create({ name: "P" + Math.random().toString(36).slice(2, 6), slug: "p-" + Math.random().toString(36).slice(2), category: "Shoes", images: ["/i.jpg"], brand: "B", description: "d", price: 10, listPrice: 12, countInStock: stock, isPublished: true, sizes: ["M"], colors: ["Red"], ...over });
  const cart = (lines: { p: { _id: unknown }; q: number }[], paymentMethod = "PayPal") =>
    ({
      items: lines.map((l, i) => ({ clientId: "c" + i, product: String(l.p._id), name: "x", slug: "x", category: "x", image: "/x.jpg", price: 1, countInStock: 1, quantity: l.q, size: "M", color: "Red" })),
      itemsPrice: 1, taxPrice: 0, shippingPrice: 0, totalPrice: 1, paymentMethod, shippingAddress: address, deliveryDateIndex: 1, expectedDeliveryDate: new Date(),
    }) as never;
  const stockOf = async (p: { _id: unknown }) => (await Product.findById(p._id))!.countInStock;
  const settle = (ps: Promise<unknown>[]) => Promise.allSettled(ps);

  await test("50 buyers race for the last 5 items -> exactly 5 orders, stock 0, never negative", async () => {
    const p = await mkProduct(5);
    const res = await settle(Array.from({ length: 50 }, () => orderActions.createOrderFromCart(cart([{ p, q: 1 }]), ownerId)));
    assert.equal(res.filter((r) => r.status === "fulfilled").length, 5);
    assert.equal(await stockOf(p), 0);
    assert.equal(await Order.countDocuments({ "items.product": p._id } as never), 5);
    assert.equal(await Order.countDocuments({ "items.product": p._id, stockReserved: true } as never), 5);
  });
  await test("buyers wanting 2 each for stock of 7 -> exactly 3 orders, 1 left", async () => {
    const p = await mkProduct(7);
    const res = await settle(Array.from({ length: 25 }, () => orderActions.createOrderFromCart(cart([{ p, q: 2 }]), ownerId)));
    assert.equal(res.filter((r) => r.status === "fulfilled").length, 3);
    assert.equal(await stockOf(p), 1);
  });
  await test("multi-product order that fails on the 2nd product restores the 1st (no leak)", async () => {
    const a = await mkProduct(10), b = await mkProduct(1);
    await assert.rejects(orderActions.createOrderFromCart(cart([{ p: a, q: 2 }, { p: b, q: 2 }]), ownerId));
    assert.equal(await stockOf(a), 10);
    assert.equal(await stockOf(b), 1);
  });
  await test("20 parallel 2-product orders, scarce 2nd product (3) -> exactly 3 orders, A=97, B=0", async () => {
    const a = await mkProduct(100), b = await mkProduct(3);
    const res = await settle(Array.from({ length: 20 }, () => orderActions.createOrderFromCart(cart([{ p: a, q: 1 }, { p: b, q: 1 }]), ownerId)));
    assert.equal(res.filter((r) => r.status === "fulfilled").length, 3);
    assert.equal(await stockOf(a), 97);
    assert.equal(await stockOf(b), 0);
  });
  await test("if saving the order fails, the reserved stock is given back", async () => {
    const p = await mkProduct(4);
    const original = Order.create;
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    (Order as any).create = async () => { throw new Error("simulated DB failure"); };
    try {
      await assert.rejects(orderActions.createOrderFromCart(cart([{ p, q: 3 }]), ownerId), /simulated DB failure/);
    } finally {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      (Order as any).create = original;
    }
    assert.equal(await stockOf(p), 4);
  });
  await test("releaseOrderStock restores once even with 10 concurrent calls", async () => {
    const p = await mkProduct(5);
    const o = await orderActions.createOrderFromCart(cart([{ p, q: 3 }]), ownerId);
    assert.equal(await stockOf(p), 2);
    const res = await Promise.all(Array.from({ length: 10 }, () => inventory.releaseOrderStock(String(o._id))));
    assert.equal(res.filter(Boolean).length, 1);
    assert.equal(await stockOf(p), 5);
    assert.equal((await Order.findById(o._id))?.stockReserved, false);
    assert.equal(await inventory.releaseOrderStock(String(o._id)), false);
    assert.equal(await stockOf(p), 5);
  });
  await test("expiry job releases only OLD, UNPAID, ONLINE-payment orders", async () => {
    const p = await mkProduct(20);
    const mk = async (method: string) => orderActions.createOrderFromCart(cart([{ p, q: 1 }], method), ownerId);
    const oldPaypal = await mk("PayPal"), freshPaypal = await mk("PayPal"), oldCod = await mk("Cash On Delivery"), oldPaid = await mk("Stripe");
    await markOrderPaid(String(oldPaid._id), { id: "x", status: "COMPLETED", email_address: "", pricePaid: "1" });
    const longAgo = new Date(Date.now() - 3 * 3600 * 1000);
    for (const o of [oldPaypal, oldCod, oldPaid]) await Order.collection.updateOne({ _id: o._id } as never, { $set: { createdAt: longAgo } });
    assert.equal(await stockOf(p), 16);
    const r = await inventory.expireUnpaidReservations();
    assert.equal(r.released, 1);
    assert.equal(await stockOf(p), 17);
    const flag = async (o: { _id: unknown }) => (await Order.findById(o._id))?.stockReserved;
    assert.equal(await flag(oldPaypal), false);
    assert.equal(await flag(freshPaypal), true);
    assert.equal(await flag(oldCod), true);
    assert.equal(await flag(oldPaid), true);
    assert.equal((await inventory.expireUnpaidReservations()).released, 0); // idempotent
  });
  await test("paying normally does NOT deduct a second time", async () => {
    const p = await mkProduct(5);
    const o = await orderActions.createOrderFromCart(cart([{ p, q: 2 }]), ownerId);
    await markOrderPaid(String(o._id), { id: "pi", status: "COMPLETED", email_address: "", pricePaid: "1" });
    assert.equal(await stockOf(p), 3);
  });
  await test("payment arriving AFTER expiry re-reserves the stock when still available", async () => {
    const p = await mkProduct(5);
    const o = await orderActions.createOrderFromCart(cart([{ p, q: 2 }]), ownerId);
    await inventory.releaseOrderStock(String(o._id));
    assert.equal(await stockOf(p), 5);
    await markOrderPaid(String(o._id), { id: "pi", status: "COMPLETED", email_address: "", pricePaid: "1" });
    assert.equal(await stockOf(p), 3);
    const saved = await Order.findById(o._id);
    assert.equal(saved?.stockReserved, true);
    assert.equal(saved?.stockIssue, false);
  });
  await test("payment after expiry when stock sold out: order paid + flagged stockIssue, stock never negative", async () => {
    const p = await mkProduct(2);
    const o = await orderActions.createOrderFromCart(cart([{ p, q: 2 }]), ownerId);
    await inventory.releaseOrderStock(String(o._id));
    await orderActions.createOrderFromCart(cart([{ p, q: 2 }]), ownerId); // someone else takes it
    await markOrderPaid(String(o._id), { id: "pi", status: "COMPLETED", email_address: "", pricePaid: "1" });
    const saved = await Order.findById(o._id);
    assert.equal(saved?.isPaid, true);
    assert.equal(saved?.stockIssue, true);
    assert.equal(saved?.stockReserved, false);
    assert.equal(await stockOf(p), 0);
  });

  // ------------------------------------------------------------------------------------------
  console.log("\n[Payment actions vs a LOCAL SIMULATED PayPal API (not PayPal's real sandbox)]");
  const alice = await User.create({ name: "Alice", email: "alice@example.com", password: "x" });
  const bob = await User.create({ name: "Bob", email: "bob@example.com", password: "x" });
  const manager = await User.create({ name: "Mgr", email: "mgr@example.com", password: "x", role: "Manager" });
  const blocked = await User.create({ name: "Blk", email: "blk@example.com", password: "x", isBlocked: true });
  const as = (u: { _id: unknown } | null) => { currentSession = u ? { user: { id: String(u._id) } } : null; };
  const reset = () => { paypalScenario.captureValue = undefined; paypalScenario.captureCurrency = "USD"; paypalScenario.captureStatus = "COMPLETED"; };
  const pp = await mkProduct(500);
  const newOrder = async (u: { _id: unknown }, method = "PayPal") => orderActions.createOrderFromCart(cart([{ p: pp, q: 2 }], method), String(u._id));
  const paypalId = async (o: { _id: unknown }) => (await orderActions.createPayPalOrder(String(o._id))) as { success: boolean; data?: string; message?: string };

  await test("happy path: amount sent to PayPal is the SERVER total as a 2-decimal string; capture marks paid; receipt sent once", async () => {
    reset(); as(alice); paypalLog.created.length = 0; sentEmails.length = 0;
    const o = await newOrder(alice);
    assert.equal(o.totalPrice, 29.9);
    const c = await paypalId(o);
    assert.ok(c.success && c.data, JSON.stringify(c));
    assert.deepEqual(paypalLog.created.at(-1), { value: "29.90", currency: "USD" });
    const before = paypalLog.captures;
    const a = await orderActions.approvePayPalOrder(String(o._id), { orderID: c.data! });
    assert.equal(a.success, true, JSON.stringify(a));
    const saved = await Order.findById(o._id);
    assert.equal(saved?.isPaid, true);
    assert.equal(saved?.paymentResult?.pricePaid, "29.90");
    assert.equal(saved?.paymentResult?.email_address, "buyer@example.com");
    assert.equal(sentEmails.length, 1);
    // replay
    const again = await orderActions.approvePayPalOrder(String(o._id), { orderID: c.data! });
    assert.equal(again.success, true);
    assert.match(again.message, /already paid/);
    assert.equal(paypalLog.captures, before + 1, "PayPal must not be asked to capture twice");
    assert.equal(sentEmails.length, 1);
  });
  await test("PayPal reports a DIFFERENT amount -> not marked paid, error returned", async () => {
    reset(); as(alice);
    const o = await newOrder(alice); const c = await paypalId(o);
    paypalScenario.captureValue = "0.01";
    const a = await orderActions.approvePayPalOrder(String(o._id), { orderID: c.data! });
    assert.equal(a.success, false);
    assert.match(a.message, /does not match/);
    assert.equal((await Order.findById(o._id))?.isPaid, false);
  });
  await test("PayPal reports a different currency -> not marked paid", async () => {
    reset(); as(alice);
    const o = await newOrder(alice); const c = await paypalId(o);
    paypalScenario.captureCurrency = "EUR";
    assert.equal((await orderActions.approvePayPalOrder(String(o._id), { orderID: c.data! })).success, false);
    assert.equal((await Order.findById(o._id))?.isPaid, false);
  });
  await test("each payment mismatch raised exactly one critical admin alert", async () => {
    const AdminAlert = (await import("../../src/lib/db/models/admin-alert.model")).default;
    const found = await AdminAlert.find({ type: "payment_amount_mismatch" });
    assert.equal(found.length, 2);
    assert.ok(found.every((a) => a.severity === "critical" && a.status === "open" && /PayPal capture/.test(a.message)));
  });
  await test("capture status not COMPLETED -> not marked paid", async () => {
    reset(); as(alice);
    const o = await newOrder(alice); const c = await paypalId(o);
    paypalScenario.captureStatus = "PENDING";
    assert.equal((await orderActions.approvePayPalOrder(String(o._id), { orderID: c.data! })).success, false);
    assert.equal((await Order.findById(o._id))?.isPaid, false);
  });
  await test("client sends a PayPal order id that is not this order's -> refused BEFORE any capture", async () => {
    reset(); as(alice);
    const o1 = await newOrder(alice), o2 = await newOrder(alice);
    await paypalId(o1); const c2 = await paypalId(o2);
    const before = paypalLog.captures;
    const a = await orderActions.approvePayPalOrder(String(o1._id), { orderID: c2.data! });
    assert.equal(a.success, false);
    assert.match(a.message, /does not match this order/);
    assert.equal(paypalLog.captures, before);
    assert.equal((await Order.findById(o1._id))?.isPaid, false);
  });
  await test("another customer, a Manager, a blocked user and anonymous cannot pay / create PayPal for Alice's order", async () => {
    reset(); as(alice);
    const o = await newOrder(alice); const c = await paypalId(o);
    const before = paypalLog.captures;
    for (const [who, label] of [[bob, "bob"], [manager, "manager"]] as const) {
      as(who);
      const create = await paypalId(o);
      assert.equal(create.success, false, label);
      assert.match(String(create.message), /Order not found/, label);
      const approve = await orderActions.approvePayPalOrder(String(o._id), { orderID: c.data! });
      assert.equal(approve.success, false, label);
    }
    as(blocked);
    assert.equal((await paypalId(o)).success, false);
    as(null);
    const anon = await paypalId(o);
    assert.equal(anon.success, false);
    assert.match(String(anon.message), /signed in/);
    assert.equal(paypalLog.captures, before);
    assert.equal((await Order.findById(o._id))?.isPaid, false);
  });
  await test("non-PayPal and already-paid orders cannot start a PayPal payment", async () => {
    reset(); as(alice);
    const cod = await newOrder(alice, "Cash On Delivery");
    assert.match(String((await paypalId(cod)).message), /not payable with PayPal/);
    const paid = await newOrder(alice);
    await markOrderPaid(String(paid._id), { id: "x", status: "COMPLETED", email_address: "", pricePaid: "1" });
    assert.match(String((await paypalId(paid)).message), /already paid/);
  });
  await test("invalid / injected order ids are rejected", async () => {
    as(alice);
    for (const bad of ["abc", "{$ne:null}", "123456789012", ""]) {
      const r = await orderActions.createPayPalOrder(bad);
      assert.equal(r.success, false);
    }
    assert.equal(await orderActions.getOrderById("123456789012"), null);
  });
  await test("getOrderById: owner/staff get it, others and anonymous get null", async () => {
    as(alice); const o = await newOrder(alice);
    assert.ok(await orderActions.getOrderById(String(o._id)));
    as(manager); assert.ok(await orderActions.getOrderById(String(o._id)));
    as(bob); assert.equal(await orderActions.getOrderById(String(o._id)), null);
    as(blocked); assert.equal(await orderActions.getOrderById(String(o._id)), null);
    as(null); assert.equal(await orderActions.getOrderById(String(o._id)), null);
  });
  await test("payment actions are rate limited (30 / 10 min per user): 31st call refused", async () => {
    await RateLimit.deleteMany({ key: /^payment:user:/ });
    as(bob);
    const rs = [];
    for (let i = 0; i < 31; i++) rs.push(await orderActions.createPayPalOrder("665f0f0f0f0f0f0f0f0f0f99"));
    assert.ok(rs.slice(0, 30).every((r) => !/Too many/.test(String(r.message))));
    assert.match(String(rs[30].message), /Too many requests/);
  });
  await test("createOrder (the real server action) is rate limited (20 / 10 min per user): 21st refused", async () => {
    await RateLimit.deleteMany({ key: /^order:user:/ });
    as(bob);
    const rs = [];
    for (let i = 0; i < 21; i++) rs.push(await orderActions.createOrder({} as never));
    assert.ok(rs.slice(0, 20).every((r) => !/Too many/.test(String(r.message))));
    assert.match(String(rs[20].message), /Too many requests/);
    assert.equal(RATE_LIMITS.placeOrder("x").limit, 20);
  });
  await test("createOrder places a valid order end-to-end through the real action", async () => {
    await RateLimit.deleteMany({ key: /^order:user:/ });
    as(alice);
    const p = await mkProduct(3);
    const r = await orderActions.createOrder(cart([{ p, q: 1 }]));
    assert.equal(r.success, true, JSON.stringify(r));
    assert.equal(await stockOf(p), 2);
  });

  // ------------------------------------------------------------------------------------------
  console.log("\n[Google sign-in policy (pure logic; NOT a live Google test)]");
  await test("verified + not blocked -> allowed", () => {
    assert.deepEqual(evaluateGoogleSignIn({ email: "a@b.co", email_verified: true }, null), { allowed: true });
    assert.deepEqual(evaluateGoogleSignIn({ email: "a@b.co", email_verified: true }, { isBlocked: false }), { allowed: true });
  });
  await test("unverified / missing e-mail -> denied", () => {
    for (const p of [{ email: "a@b.co", email_verified: false }, { email: "a@b.co" }, { email: "a@b.co", email_verified: null }, { email_verified: true }, null, undefined])
      assert.deepEqual(evaluateGoogleSignIn(p as never, null), { allowed: false, reason: "email_not_verified" });
  });
  await test("blocked local user -> denied even with verified Google e-mail", () => {
    assert.deepEqual(evaluateGoogleSignIn({ email: "a@b.co", email_verified: true }, { isBlocked: true }), { allowed: false, reason: "blocked" });
  });

  fakePaypal.close();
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
  console.error("Test run crashed:", e);
  printHint(e);
  process.exit(1);
});
