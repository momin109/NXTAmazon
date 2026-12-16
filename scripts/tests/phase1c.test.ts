/**
 * Phase 1c tests: crash-safe stock release, COD / cancellation policy, admin alerts, trusted client IP.
 * Needs a REAL MongoDB:   npm run test:phase1c
 */
process.env.MONGODB_URI = testMongoUri("nxtamazon_phase1c_test");
process.env.RESEND_API_KEY = "re_test_dummy";
process.env.AUTH_SECRET = "test-secret-test-secret-test-secret";
process.env.PAYPAL_API_URL = "http://127.0.0.1:1"; // never reached in these tests
process.env.PAYPAL_CLIENT_ID = "x";
process.env.PAYPAL_APP_SECRET = "x";
delete process.env.ADMIN_ALERT_EMAILS;

import assert from "node:assert/strict";
import { assertTestDatabase, printHint, testMongoUri } from "./helpers";
import Module from "node:module";

let currentSession: { user: { id: string } } | null = null;
const alertMails: { to: string[]; subject: string; text: string }[] = [];
let failAlertMail = false;
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const M = Module as any;
const originalLoad = M._load;
M._load = function (request: string, ...rest: unknown[]) {
  if (/(^|\/)auth$/.test(request)) return { auth: async () => currentSession };
  if (request === "next/cache") return { revalidatePath() {} };
  if (request === "next/headers") return { headers: async () => new Headers() };
  if (request === "next/navigation") return { redirect() {} };
  if (/(^|\/)emails$/.test(request))
    return {
      sendPurchaseReceipt: async () => undefined,
      sendAdminAlert: async (m: { to: string[]; subject: string; text: string }) => {
        if (failAlertMail) throw new Error("simulated mail outage");
        alertMails.push(m);
      },
    };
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
const H = (o: Record<string, string>) => new Headers(o);

async function main() {
  const { connectToDatabase } = await import("../../src/lib/db");
  const mongoose = (await import("mongoose")).default;
  await connectToDatabase(process.env.MONGODB_URI);
  assertTestDatabase(mongoose.connection.name);
  await mongoose.connection.dropDatabase();

  const ip = await import("../../src/lib/client-ip");
  const { RATE_LIMITS } = await import("../../src/lib/rate-limit");
  const User = (await import("../../src/lib/db/models/user.model")).default;
  const Product = (await import("../../src/lib/db/models/product.model")).default;
  const Order = (await import("../../src/lib/db/models/order.model")).default;
  const AdminAlert = (await import("../../src/lib/db/models/admin-alert.model")).default;
  await AdminAlert.syncIndexes();
  const inventory = await import("../../src/lib/inventory");
  const lifecycle = await import("../../src/lib/order-lifecycle");
  const alerts = await import("../../src/lib/alerts");
  const { markOrderPaid } = await import("../../src/lib/order-payment");
  const { runMaintenanceSteps: runMaintenance } = await import("../../src/lib/maintenance");
  const orderActions = await import("../../src/lib/actions/order.actions");

  // ============================================================================================
  console.log("\n[Trusted client IP: configuration]");
  await test("default is 'none' off-Vercel and 'vercel' on Vercel", () => {
    assert.equal(ip.resolveIpConfig({}).source, "none");
    assert.equal(ip.resolveIpConfig({ VERCEL: "1" }).source, "vercel");
    assert.equal(ip.resolveIpConfig({ VERCEL: "1", IP_SOURCE: "cloudflare" }).source, "cloudflare");
  });
  await test("invalid configuration falls back to the SAFE mode and reports an error", () => {
    const bad = ip.resolveIpConfig({ IP_SOURCE: "whatever" });
    assert.equal(bad.source, "none");
    assert.match(bad.error!, /Unknown IP_SOURCE/);
    for (const hops of [undefined, "0", "11", "abc", "1.5"]) {
      const c = ip.resolveIpConfig({ IP_SOURCE: "forwarded-hops", TRUSTED_PROXY_HOPS: hops });
      assert.equal(c.source, "none", String(hops));
      assert.ok(c.error);
    }
    assert.deepEqual(ip.resolveIpConfig({ IP_SOURCE: "forwarded-hops", TRUSTED_PROXY_HOPS: "2" }), { source: "forwarded-hops", hops: 2 });
  });

  console.log("\n[Trusted client IP: header handling per environment]");
  const cfg = (source: string, hops = 0) => ({ source, hops }) as import("../../src/lib/client-ip").IpConfig;
  await test("vercel: first x-forwarded-for value (Vercel overwrites the header); falls back to x-real-ip", () => {
    assert.equal(ip.clientIpFromHeaders(H({ "x-forwarded-for": "203.0.113.5" }), cfg("vercel")), "203.0.113.5");
    assert.equal(ip.clientIpFromHeaders(H({ "x-real-ip": "203.0.113.6" }), cfg("vercel")), "203.0.113.6");
    assert.equal(ip.clientIpFromHeaders(H({}), cfg("vercel")), "unknown");
  });
  await test("cloudflare: uses CF-Connecting-IP and IGNORES x-forwarded-for (a forged one gains nothing)", () => {
    assert.equal(ip.clientIpFromHeaders(H({ "cf-connecting-ip": "203.0.113.7", "x-forwarded-for": "6.6.6.6" }), cfg("cloudflare")), "203.0.113.7");
    assert.equal(ip.clientIpFromHeaders(H({ "x-forwarded-for": "6.6.6.6" }), cfg("cloudflare")), "unknown");
  });
  await test("forwarded-hops=1 (ALB/nginx append): takes the entry added by YOUR proxy; forged left side ignored", () => {
    assert.equal(ip.clientIpFromHeaders(H({ "x-forwarded-for": "6.6.6.6, 203.0.113.9" }), cfg("forwarded-hops", 1)), "203.0.113.9");
    assert.equal(ip.clientIpFromHeaders(H({ "x-forwarded-for": "203.0.113.9" }), cfg("forwarded-hops", 1)), "203.0.113.9");
    assert.equal(ip.clientIpFromHeaders(H({ "x-forwarded-for": "1.1.1.1, 2.2.2.2, 6.6.6.6, 203.0.113.9" }), cfg("forwarded-hops", 1)), "203.0.113.9");
  });
  await test("forwarded-hops=2 (e.g. CDN + load balancer): second entry from the right", () => {
    assert.equal(ip.clientIpFromHeaders(H({ "x-forwarded-for": "6.6.6.6, 198.51.100.7, 10.0.0.1" }), cfg("forwarded-hops", 2)), "198.51.100.7");
  });
  await test("forwarded-hops: fewer entries than trusted hops, or no header -> unknown (never guess)", () => {
    assert.equal(ip.clientIpFromHeaders(H({ "x-forwarded-for": "203.0.113.9" }), cfg("forwarded-hops", 2)), "unknown");
    assert.equal(ip.clientIpFromHeaders(H({}), cfg("forwarded-hops", 1)), "unknown");
  });
  await test("none: every forwarding header is ignored", () => {
    assert.equal(ip.clientIpFromHeaders(H({ "x-forwarded-for": "203.0.113.5", "x-real-ip": "203.0.113.5", "cf-connecting-ip": "203.0.113.5" }), cfg("none")), "unknown");
  });
  await test("garbage / oversized / multi-value / injected values are rejected", () => {
    for (const bad of ["not-an-ip", "999.1.1.1", "1.2.3.4 5.6.7.8", "a".repeat(5000), "'; DROP", "1.2.3", "<script>", "1.2.3.4/24"])
      assert.equal(ip.clientIpFromHeaders(H({ "cf-connecting-ip": bad }), cfg("cloudflare")), "unknown", bad.slice(0, 30));
  });
  await test("normalisation: ports stripped, IPv6 bucketed by /64, IPv4-mapped IPv6 -> IPv4", () => {
    assert.equal(ip.normalizeIp("203.0.113.5:61234"), "203.0.113.5");
    assert.equal(ip.normalizeIp("[2001:db8::1]:443"), "2001:0db8:0000:0000::/64");
    assert.equal(ip.normalizeIp("2001:db8::1"), ip.normalizeIp("2001:db8:0:0:ffff:ffff:ffff:ffff"));
    assert.notEqual(ip.normalizeIp("2001:db8:0:1::1"), ip.normalizeIp("2001:db8:0:2::1"));
    assert.equal(ip.normalizeIp("2001:db8:1:2:3:4:5:6"), "2001:0db8:0001:0002::/64");
    assert.equal(ip.normalizeIp("::ffff:203.0.113.5"), "203.0.113.5");
    assert.equal(ip.normalizeIp("fe80::1%eth0"), "fe80:0000:0000:0000::/64");
  });
  await test("misconfiguration warnings (what the diagnostics endpoint shows)", () => {
    const prod = { NODE_ENV: "production" };
    assert.ok(ip.ipConfigWarnings(cfg("none"), null, prod).some((w) => /per-IP rate limits are disabled/.test(w)));
    assert.ok(ip.ipConfigWarnings(cfg("unsafe-xff-first"), null, prod).some((w) => /CRITICAL/.test(w)));
    assert.equal(ip.ipConfigWarnings(cfg("vercel"), H({ "x-forwarded-for": "203.0.113.5" }), { ...prod, VERCEL: "1" }).length, 0);
    assert.ok(ip.ipConfigWarnings(cfg("cloudflare"), H({}), prod).some((w) => /did not come through Cloudflare/.test(w)));
    assert.ok(ip.ipConfigWarnings(cfg("forwarded-hops", 2), H({ "x-forwarded-for": "1.1.1.1" }), prod).some((w) => /only 1 entry/.test(w)));
    assert.ok(ip.ipConfigWarnings(cfg("vercel"), H({ "x-forwarded-for": "6.6.6.6, 1.1.1.1" }), { ...prod, VERCEL: "1" }).some((w) => /proxy sits in front of Vercel/.test(w)));
    assert.ok(ip.ipConfigWarnings(cfg("vercel"), null, { ...prod, IP_SOURCE: "vercel" }).some((w) => /does not look like Vercel/.test(w)));
  });
  await test("unknown IP: shared register bucket is large, so everyone is not locked out", () => {
    assert.equal(RATE_LIMITS.register("unknown").limit, 200);
    assert.equal(RATE_LIMITS.register("203.0.113.5").limit, 10);
  });

  // ============================================================================================
  console.log("\n[Crash-safe stock release - real MongoDB]");
  const owner = await User.create({ name: "Owner", email: "owner@example.com", password: "x" });
  const ownerId = String(owner._id);
  const address = { fullName: "A B", street: "1 Main", city: "NYC", postalCode: "10001", province: "NY", phone: "123", country: "US" };
  const mkProduct = (stock: number) =>
    Product.create({ name: "P" + Math.random().toString(36).slice(2, 6), slug: "p-" + Math.random().toString(36).slice(2), category: "Shoes", images: ["/i.jpg"], brand: "B", description: "d", price: 10, listPrice: 12, countInStock: stock, isPublished: true, sizes: ["M"], colors: ["Red"] });
  const cart = (lines: { p: { _id: unknown }; q: number }[], paymentMethod = "PayPal") =>
    ({ items: lines.map((l, i) => ({ clientId: "c" + i, product: String(l.p._id), name: "x", slug: "x", category: "x", image: "/x.jpg", price: 1, countInStock: 1, quantity: l.q, size: "M", color: "Red" })), itemsPrice: 1, taxPrice: 0, shippingPrice: 0, totalPrice: 1, paymentMethod, shippingAddress: address, deliveryDateIndex: 1, expectedDeliveryDate: new Date() }) as never;
  const place = (lines: { p: { _id: unknown }; q: number }[], method = "PayPal", uid = ownerId) => orderActions.createOrderFromCart(cart(lines, method), uid);
  const stockOf = async (p: { _id: unknown }) => (await Product.findById(p._id))!.countInStock;
  const tokensOf = async (p: { _id: unknown }) => (await Product.findById(p._id).select("+restockedOrders"))!.restockedOrders ?? [];
  const inMinutes = (m: number) => new Date(Date.now() + m * 60_000);

  // Simulated crash: make the restock update fail for chosen products.
  const failRestockFor = new Set<string>();
  const realUpdateOne = Product.updateOne.bind(Product);
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  (Product as any).updateOne = (filter: any, update: any, ...rest: any[]) => {
    if (update?.$push?.restockedOrders && failRestockFor.has(String(filter?._id))) return Promise.reject(new Error("simulated crash"));
    return (realUpdateOne as any)(filter, update, ...rest);
  };

  await test("interrupted mid-release: order stays 'pending', nothing is lost or doubled once recovered", async () => {
    const a = await mkProduct(10), b = await mkProduct(10);
    const o = await place([{ p: a, q: 2 }, { p: b, q: 3 }]);
    assert.equal(await stockOf(a), 8);
    assert.equal(await stockOf(b), 7);
    failRestockFor.add(String(b._id)); // 2nd product's restock "crashes"
    assert.equal(await inventory.releaseOrderStock(String(o._id)), true);
    let saved = await Order.findById(o._id);
    assert.equal(saved?.stockReserved, false);
    assert.equal(saved?.stockReleasePending, true);
    assert.equal(saved?.stockReleaseAttempts, 1);
    assert.equal(await stockOf(a), 10); // first product made it back
    assert.equal(await stockOf(b), 7); // second did not
    failRestockFor.clear();
    // too soon: the recovery job leaves fresh releases alone
    assert.deepEqual(await inventory.recoverPendingReleases(new Date()), { found: 0, recovered: 0, failed: 0, more: false });
    const r = await inventory.recoverPendingReleases(inMinutes(10));
    assert.equal(r.recovered, 1);
    assert.equal(await stockOf(a), 10, "already-restocked product must NOT be restocked twice");
    assert.equal(await stockOf(b), 10);
    saved = await Order.findById(o._id);
    assert.equal(saved?.stockReleasePending, false);
    assert.equal((await tokensOf(a)).length, 1);
    assert.equal((await tokensOf(b)).length, 1);
    assert.equal((await inventory.recoverPendingReleases(inMinutes(10))).found, 0); // idempotent
  });
  await test("crash right after the claim (nothing restocked yet) is fully recovered", async () => {
    const a = await mkProduct(6);
    const o = await place([{ p: a, q: 4 }]);
    failRestockFor.add(String(a._id));
    await inventory.releaseOrderStock(String(o._id));
    assert.equal(await stockOf(a), 2);
    failRestockFor.clear();
    await inventory.recoverPendingReleases(inMinutes(10));
    assert.equal(await stockOf(a), 6);
  });
  await test("10 recovery workers at once + a repeat run: every product restored EXACTLY once", async () => {
    const products = await Promise.all([mkProduct(10), mkProduct(10), mkProduct(10)]);
    const orders = [];
    for (const p of products) orders.push(await place([{ p, q: 3 }]));
    for (const p of products) failRestockFor.add(String(p._id));
    for (const o of orders) await inventory.releaseOrderStock(String(o._id));
    failRestockFor.clear();
    await Promise.all(Array.from({ length: 10 }, () => inventory.recoverPendingReleases(inMinutes(10))));
    await inventory.recoverPendingReleases(inMinutes(10));
    for (const p of products) {
      assert.equal(await stockOf(p), 10);
      assert.equal((await tokensOf(p)).length, 1);
    }
  });
  await test("a release that can never finish raises ONE critical alert after 5 failed recoveries", async () => {
    const a = await mkProduct(5);
    const o = await place([{ p: a, q: 1 }]);
    failRestockFor.add(String(a._id));
    await inventory.releaseOrderStock(String(o._id)); // attempt 1
    for (let i = 0; i < 6; i++) await inventory.recoverPendingReleases(inMinutes(10 + i));
    const found = await AdminAlert.find({ type: "stock_release_stuck", orderId: String(o._id) });
    assert.equal(found.length, 1);
    assert.equal(found[0].severity, "critical");
    assert.equal(found[0].status, "open");
    failRestockFor.clear();
    await inventory.recoverPendingReleases(inMinutes(30)); // problem fixed -> recovers
    assert.equal(await stockOf(a), 5);
  });
  await test("restock after a SECOND reserve/release cycle of the same order works (token is per release)", async () => {
    const a = await mkProduct(5);
    const o = await place([{ p: a, q: 2 }]);
    await inventory.releaseOrderStock(String(o._id));
    assert.equal(await stockOf(a), 5);
    await markOrderPaid(String(o._id), { id: "x", status: "COMPLETED", email_address: "", pricePaid: "1" }); // re-reserves
    assert.equal(await stockOf(a), 3);
    await new Promise((r) => setTimeout(r, 5));
    await Order.updateOne({ _id: o._id }, { $set: { isPaid: false } });
    assert.equal(await inventory.releaseOrderStock(String(o._id)), true);
    assert.equal(await stockOf(a), 5);
    assert.equal((await tokensOf(a)).length, 2);
  });

  // ============================================================================================
  console.log("\n[Cancellation + Cash on Delivery policy]");
  const alice = await User.create({ name: "Alice", email: "alice@example.com", password: "x" });
  const bob = await User.create({ name: "Bob", email: "bob@example.com", password: "x" });
  const as = (u: { _id: unknown } | null) => { currentSession = u ? { user: { id: String(u._id) } } : null; };
  const ago = (hours: number) => new Date(Date.now() - hours * 3600_000);
  const backdate = (o: { _id: unknown }, hours: number) => Order.collection.updateOne({ _id: o._id } as never, { $set: { createdAt: ago(hours) } });

  await test("customer cancels their own unpaid COD order: cancelled, stock restored once", async () => {
    const p = await mkProduct(5); as(alice);
    const o = await place([{ p, q: 2 }], "Cash On Delivery", String(alice._id));
    assert.equal(await stockOf(p), 3);
    const r = await orderActions.cancelMyOrder(String(o._id));
    assert.equal(r.success, true, JSON.stringify(r));
    const saved = await Order.findById(o._id);
    assert.equal(saved?.isCancelled, true);
    assert.equal(saved?.cancelledBy, String(alice._id));
    assert.equal(await stockOf(p), 5);
    const again = await orderActions.cancelMyOrder(String(o._id));
    assert.equal(again.success, false);
    assert.match(String(again.message), /already cancelled/);
    assert.equal(await stockOf(p), 5);
  });
  await test("customer cannot cancel: someone else's order, a CONFIRMED COD order, a paid order, a delivered order", async () => {
    const p = await mkProduct(20); as(alice);
    const mine = await place([{ p, q: 1 }], "Cash On Delivery", String(alice._id));
    as(bob);
    assert.match(String((await orderActions.cancelMyOrder(String(mine._id))).message), /Order not found/);
    as(alice);
    assert.equal(await lifecycle.confirmCodOrder(String(mine._id)), true);
    assert.match(String((await orderActions.cancelMyOrder(String(mine._id))).message), /already been confirmed/);
    const paid = await place([{ p, q: 1 }], "PayPal", String(alice._id));
    await markOrderPaid(String(paid._id), { id: "x", status: "COMPLETED", email_address: "", pricePaid: "1" });
    assert.match(String((await orderActions.cancelMyOrder(String(paid._id))).message), /has been paid/);
    const delivered = await place([{ p, q: 1 }], "Cash On Delivery", String(alice._id));
    await Order.updateOne({ _id: delivered._id }, { $set: { isDelivered: true } });
    assert.match(String((await orderActions.cancelMyOrder(String(delivered._id))).message), /Delivered orders cannot be cancelled/);
    as(null);
    assert.match(String((await orderActions.cancelMyOrder(String(mine._id))).message), /signed in/);
  });
  await test("customer cancelling an unpaid online order releases its stock", async () => {
    const p = await mkProduct(5); as(alice);
    const o = await place([{ p, q: 3 }], "Stripe", String(alice._id));
    assert.equal((await orderActions.cancelMyOrder(String(o._id))).success, true);
    assert.equal(await stockOf(p), 5);
  });
  await test("staff cancel of a PAID order needs allowPaid; delivered can never be cancelled", async () => {
    const p = await mkProduct(10);
    const o = await place([{ p, q: 2 }]);
    await markOrderPaid(String(o._id), { id: "x", status: "COMPLETED", email_address: "", pricePaid: "1" });
    const no = await lifecycle.cancelOrder(String(o._id), { by: "ops", reason: "x" });
    assert.equal(no.ok, false);
    const yes = await lifecycle.cancelOrder(String(o._id), { by: "ops", reason: "customer asked", allowPaid: true });
    assert.deepEqual(yes, { ok: true, stockReleased: true });
    assert.equal(await stockOf(p), 10);
    const d = await place([{ p, q: 1 }]);
    await Order.updateOne({ _id: d._id }, { $set: { isDelivered: true } });
    assert.equal((await lifecycle.cancelOrder(String(d._id), { by: "ops", reason: "x", allowPaid: true })).ok, false);
  });
  await test("auto-cancel: only UNCONFIRMED, UNDELIVERED COD orders older than the limit", async () => {
    const p = await mkProduct(30);
    const mk = () => place([{ p, q: 1 }], "Cash On Delivery");
    const stale = await mk(), staleConfirmed = await mk(), fresh = await mk(), staleDelivered = await mk(), staleOnline = await place([{ p, q: 1 }], "PayPal");
    await lifecycle.confirmCodOrder(String(staleConfirmed._id));
    await Order.updateOne({ _id: staleDelivered._id }, { $set: { isDelivered: true } });
    for (const o of [stale, staleConfirmed, staleDelivered, staleOnline]) await backdate(o, lifecycle.COD_AUTO_CANCEL_HOURS + 1);
    assert.equal(await stockOf(p), 25);
    const r = await lifecycle.autoCancelUnconfirmedCod();
    assert.equal(r.cancelled, 1);
    const flag = async (o: { _id: unknown }) => (await Order.findById(o._id))?.isCancelled;
    assert.equal(await flag(stale), true);
    assert.equal(await flag(staleConfirmed), false);
    assert.equal(await flag(fresh), false);
    assert.equal(await flag(staleDelivered), false);
    assert.equal(await flag(staleOnline), false);
    assert.equal((await Order.findById(stale._id))?.cancelledBy, "system");
    assert.equal(await stockOf(p), 26);
    assert.equal((await lifecycle.autoCancelUnconfirmedCod()).cancelled, 0);
    assert.equal(lifecycle.COD_AUTO_CANCEL_HOURS, 48);
  });
  await test("staff 'confirm' and auto-cancel racing for the same order: exactly one wins, never both", async () => {
    const p = await mkProduct(100);
    for (let i = 0; i < 15; i++) {
      const o = await place([{ p, q: 1 }], "Cash On Delivery");
      await backdate(o, 100);
      await Promise.all([lifecycle.autoCancelUnconfirmedCod(), lifecycle.confirmCodOrder(String(o._id))]);
      const s = await Order.findById(o._id);
      assert.ok(!(s?.isCancelled && s?.codConfirmedAt), `trial ${i}: both cancelled and confirmed`);
      assert.ok(s?.isCancelled || s?.codConfirmedAt, `trial ${i}: neither happened`);
    }
  });
  await test("a cancelled order can no longer be marked paid or paid via PayPal", async () => {
    const p = await mkProduct(5); as(alice);
    const o = await place([{ p, q: 1 }], "PayPal", String(alice._id));
    await lifecycle.cancelOrder(String(o._id), { by: "ops", reason: "x" });
    assert.equal(await markOrderPaid(String(o._id), { id: "x", status: "COMPLETED", email_address: "", pricePaid: "1" }), null);
    assert.equal((await Order.findById(o._id))?.isPaid, false);
    assert.match(String((await orderActions.createPayPalOrder(String(o._id))).message), /was cancelled/);
    assert.match(String((await orderActions.approvePayPalOrder(String(o._id), { orderID: "PP-X" })).message), /was cancelled/);
    assert.equal(await stockOf(p), 5);
  });

  // ============================================================================================
  console.log("\n[Admin alerts]");
  const admin = await User.create({ name: "Admin", email: "admin@example.com", password: "x", role: "Admin" });
  await User.create({ name: "Admin2", email: "admin2@example.com", password: "x", role: "Admin" });
  await User.create({ name: "BlockedAdmin", email: "blocked-admin@example.com", password: "x", role: "Admin", isBlocked: true });
  await User.create({ name: "Mgr", email: "mgr@example.com", password: "x", role: "Manager" });
  void admin;

  await test("PAID order that cannot get stock: order flagged, ONE critical alert, e-mailed to active Admins only", async () => {
    alertMails.length = 0;
    const p = await mkProduct(2);
    const o = await place([{ p, q: 2 }]);
    await inventory.releaseOrderStock(String(o._id));
    await place([{ p, q: 2 }]); // another customer takes the stock
    await markOrderPaid(String(o._id), { id: "pi", status: "COMPLETED", email_address: "", pricePaid: "1" });
    const saved = await Order.findById(o._id);
    assert.equal(saved?.isPaid, true);
    assert.equal(saved?.stockIssue, true);
    const found = await AdminAlert.find({ type: "stock_issue", orderId: String(o._id) });
    assert.equal(found.length, 1);
    assert.equal(found[0].severity, "critical");
    assert.equal(found[0].status, "open");
    assert.ok(found[0].notifiedAt);
    assert.equal(alertMails.length, 1);
    assert.deepEqual([...alertMails[0].to].sort(), ["admin2@example.com", "admin@example.com"]);
    assert.match(alertMails[0].subject, /CRITICAL.*stock_issue/);
    assert.match(alertMails[0].text, new RegExp(String(o._id)));
    assert.match(alertMails[0].text, /npm run ops -- alerts resolve/);
  });
  await test("the same problem raised again (retry / replay) does not duplicate the alert or the e-mail", async () => {
    alertMails.length = 0;
    const a = await alerts.raiseAlert({ type: "stock_issue", orderId: "665f0f0f0f0f0f0f0f0f0f01", message: "m" });
    const b = await alerts.raiseAlert({ type: "stock_issue", orderId: "665f0f0f0f0f0f0f0f0f0f01", message: "m again" });
    assert.equal(a.created, true);
    assert.equal(b.created, false);
    assert.equal(a.alertId, b.alertId);
    assert.equal(alertMails.length, 1);
  });
  await test("20 simultaneous identical alerts -> exactly one alert document and one e-mail", async () => {
    alertMails.length = 0;
    const res = await Promise.all(Array.from({ length: 20 }, () => alerts.raiseAlert({ type: "payment_amount_mismatch", dedupeKey: "race-key", message: "race" })));
    assert.equal(res.filter((r) => r.created).length, 1);
    assert.equal(await AdminAlert.countDocuments({ dedupeKey: "race-key" }), 1);
    assert.equal(alertMails.length, 1);
  });
  await test("mail outage: alert is still stored; the maintenance retry delivers it later", async () => {
    alertMails.length = 0; failAlertMail = true;
    const r = await alerts.raiseAlert({ type: "payment_on_cancelled_order", dedupeKey: "outage-key", message: "during outage" });
    assert.equal(r.created, true);
    let doc = await AdminAlert.findById(r.alertId);
    assert.equal(doc?.notifiedAt, undefined);
    assert.equal(doc?.notifyAttempts, 1);
    assert.equal(alertMails.length, 0);
    failAlertMail = false;
    const retry = await alerts.retryUnnotifiedAlerts();
    assert.ok(retry.sent >= 1);
    doc = await AdminAlert.findById(r.alertId);
    assert.ok(doc?.notifiedAt);
    assert.equal(alertMails.filter((m) => /during outage/.test(m.text)).length, 1);
  });
  await test("ADMIN_ALERT_EMAILS overrides the Admin-users list", async () => {
    alertMails.length = 0;
    process.env.ADMIN_ALERT_EMAILS = "ops@example.com, oncall@example.com";
    await alerts.raiseAlert({ type: "stock_release_stuck", dedupeKey: "override-key", message: "override" });
    delete process.env.ADMIN_ALERT_EMAILS;
    assert.deepEqual(alertMails[0].to, ["ops@example.com", "oncall@example.com"]);
  });
  await test("no recipients at all: no crash, alert stays open and un-notified (visible via ops CLI)", async () => {
    await User.deleteMany({ role: "Admin" });
    const r = await alerts.raiseAlert({ type: "stock_issue", dedupeKey: "norecip-key", message: "nobody to tell" });
    const doc = await AdminAlert.findById(r.alertId);
    assert.equal(doc?.status, "open");
    assert.equal(doc?.notifiedAt, undefined);
  });
  await test("resolveAlert closes an open alert once", async () => {
    const r = await alerts.raiseAlert({ type: "stock_issue", dedupeKey: "resolve-key", message: "x" });
    assert.equal(await alerts.resolveAlert(r.alertId, "refunded in Stripe"), true);
    assert.equal(await alerts.resolveAlert(r.alertId, "again"), false);
    const doc = await AdminAlert.findById(r.alertId);
    assert.equal(doc?.status, "resolved");
    assert.equal(doc?.resolvedNote, "refunded in Stripe");
  });

  // ============================================================================================
  console.log("\n[Maintenance job (what the cron endpoint runs)]");
  await test("one run: recovers interrupted releases, expires stale holds, cancels stale COD, retries alert mail", async () => {
    await runMaintenance(); // start clean: earlier tests intentionally left stale orders behind
    const pa = await mkProduct(10), pb = await mkProduct(10), pc = await mkProduct(10);
    const interrupted = await place([{ p: pa, q: 2 }]);
    failRestockFor.add(String(pa._id));
    await inventory.releaseOrderStock(String(interrupted._id));
    failRestockFor.clear();
    await Order.collection.updateOne({ _id: interrupted._id } as never, { $set: { stockReleasedAt: ago(1) } });
    const staleOnline = await place([{ p: pb, q: 3 }], "Stripe");
    await backdate(staleOnline, 3);
    const staleCod = await place([{ p: pc, q: 4 }], "Cash On Delivery");
    await backdate(staleCod, 100);
    const r = await runMaintenance();
    assert.equal(r.recoveredReleases?.recovered, 1);
    assert.equal(r.expiredReservations?.released, 1);
    assert.equal(r.codAutoCancel?.cancelled, 1);
    assert.equal(await stockOf(pa), 10);
    assert.equal(await stockOf(pb), 10);
    assert.equal(await stockOf(pc), 10);
    const again = await runMaintenance();
    assert.equal((again.recoveredReleases?.recovered ?? 9) + (again.expiredReservations?.released ?? 9) + (again.codAutoCancel?.cancelled ?? 9), 0);
  });

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  (Product as any).updateOne = realUpdateOne;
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
