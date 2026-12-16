/**
 * Phase 1d tests: external-scheduler safety. Overlapping maintenance runs, the job lock, the time budget,
 * batching, step isolation and Bearer-token authentication.
 * Needs a REAL MongoDB:   npm run test:phase1d
 */
process.env.MONGODB_URI = testMongoUri("nxtamazon_phase1d_test");
process.env.RESEND_API_KEY = "re_test_dummy";
process.env.AUTH_SECRET = "test-secret-test-secret-test-secret";
process.env.PAYPAL_API_URL = "http://127.0.0.1:1";
process.env.PAYPAL_CLIENT_ID = "x";
process.env.PAYPAL_APP_SECRET = "x";
delete process.env.ADMIN_ALERT_EMAILS;

import assert from "node:assert/strict";
import { assertTestDatabase, printHint, testMongoUri } from "./helpers";
import Module from "node:module";

const alertMails: { to: string[]; subject: string; text: string }[] = [];
let failAlertMail = false;
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const M = Module as any;
const originalLoad = M._load;
M._load = function (request: string, ...rest: unknown[]) {
  if (/(^|\/)auth$/.test(request)) return { auth: async () => null };
  if (request === "next/cache") return { revalidatePath() {} };
  if (request === "next/headers") return { headers: async () => new Headers() };
  if (request === "next/navigation") return { redirect() {} };
  if (/(^|\/)emails$/.test(request))
    return {
      sendPurchaseReceipt: async () => undefined,
      sendAdminAlert: async (m: { to: string[]; subject: string; text: string }) => {
        await new Promise((r) => setTimeout(r, 15)); // a real mail call takes time: widens the race window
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
const LONG_SECRET = "s3cr3t-".repeat(6); // 42 chars

async function main() {
  const { connectToDatabase } = await import("../../src/lib/db");
  const mongoose = (await import("mongoose")).default;
  await connectToDatabase(process.env.MONGODB_URI);
  assertTestDatabase(mongoose.connection.name);
  await mongoose.connection.dropDatabase();

  const cronAuth = await import("../../src/lib/cron-auth");
  const { withJobLock } = await import("../../src/lib/job-lock");
  const JobLock = (await import("../../src/lib/db/models/job-lock.model")).default;
  const User = (await import("../../src/lib/db/models/user.model")).default;
  const Product = (await import("../../src/lib/db/models/product.model")).default;
  const Order = (await import("../../src/lib/db/models/order.model")).default;
  const AdminAlert = (await import("../../src/lib/db/models/admin-alert.model")).default;
  await AdminAlert.syncIndexes();
  await JobLock.syncIndexes();
  const inventory = await import("../../src/lib/inventory");
  const lifecycle = await import("../../src/lib/order-lifecycle");
  const alerts = await import("../../src/lib/alerts");
  const maintenance = await import("../../src/lib/maintenance");
  const orderActions = await import("../../src/lib/actions/order.actions");

  // ============================================================================================
  console.log("\n[Bearer-token authentication]");
  const req = (headers: Record<string, string> = {}, url = "https://x.test/api/cron/maintenance") => new Request(url, { headers });
  process.env.CRON_SECRET = LONG_SECRET;
  await test("accepts the exact secret as 'Authorization: Bearer <secret>' (scheme case-insensitive)", () => {
    assert.equal(cronAuth.isOpsAuthorized(req({ authorization: `Bearer ${LONG_SECRET}` })), true);
    assert.equal(cronAuth.isOpsAuthorized(req({ authorization: `bearer ${LONG_SECRET}` })), true);
    assert.equal(cronAuth.isOpsAuthorized(req({ authorization: `BEARER   ${LONG_SECRET}  ` })), true);
  });
  await test("refuses missing, wrong, truncated, extended, empty and other-scheme credentials", () => {
    const bad = ["", "Bearer", "Bearer ", `Bearer ${LONG_SECRET}x`, `Bearer ${LONG_SECRET.slice(0, -1)}`, "Bearer wrong", `Basic ${LONG_SECRET}`, LONG_SECRET, `Bearer ${LONG_SECRET} extra`, `Token ${LONG_SECRET}`, "Bearer " + "a".repeat(10_000)];
    for (const h of bad) assert.equal(cronAuth.isOpsAuthorized(req(h ? { authorization: h } : {})), false, h.slice(0, 40));
  });
  await test("the secret in the query string or another header is NOT accepted", () => {
    assert.equal(cronAuth.isOpsAuthorized(req({}, `https://x.test/api/cron/maintenance?secret=${LONG_SECRET}`)), false);
    assert.equal(cronAuth.isOpsAuthorized(req({}, `https://x.test/api/cron/maintenance?token=${LONG_SECRET}`)), false);
    assert.equal(cronAuth.isOpsAuthorized(req({ "x-cron-secret": LONG_SECRET })), false);
  });
  await test("fails closed: no CRON_SECRET, or one shorter than 32 chars, disables the endpoints", () => {
    const short = "x".repeat(31);
    process.env.CRON_SECRET = short;
    assert.equal(cronAuth.isOpsAuthorized(req({ authorization: `Bearer ${short}` })), false);
    process.env.CRON_SECRET = "";
    assert.equal(cronAuth.isOpsAuthorized(req({ authorization: "Bearer " })), false);
    assert.equal(cronAuth.isOpsAuthorized(req({ authorization: "Bearer undefined" })), false);
    delete process.env.CRON_SECRET;
    assert.equal(cronAuth.isOpsAuthorized(req({ authorization: "Bearer undefined" })), false);
    process.env.CRON_SECRET = "x".repeat(32);
    assert.equal(cronAuth.isOpsAuthorized(req({ authorization: `Bearer ${"x".repeat(32)}` })), true); // 32 is enough
    process.env.CRON_SECRET = LONG_SECRET;
  });
  await test("the 401 response is JSON, challenges Bearer, is never cached and reveals no reason", async () => {
    const r = cronAuth.unauthorizedResponse();
    assert.equal(r.status, 401);
    assert.match(r.headers.get("www-authenticate") ?? "", /^Bearer/);
    assert.equal(r.headers.get("cache-control"), "no-store");
    assert.deepEqual(await r.json(), { error: "unauthorized" });
  });

  // ============================================================================================
  console.log("\n[Job lock - real MongoDB]");
  await test("25 simultaneous runs: exactly ONE gets the lock", async () => {
    let executed = 0;
    const res = await Promise.all(Array.from({ length: 25 }, () => withJobLock("t1", 60_000, async () => { executed++; await new Promise((r) => setTimeout(r, 120)); return "done"; })));
    assert.equal(res.filter((r) => r.acquired).length, 1);
    assert.equal(executed, 1);
  });
  await test("the lock is released afterwards, and also when the job throws", async () => {
    assert.equal((await withJobLock("t1", 60_000, async () => 1)).acquired, true);
    await assert.rejects(withJobLock("t2", 60_000, async () => { throw new Error("boom"); }), /boom/);
    assert.equal((await withJobLock("t2", 60_000, async () => 1)).acquired, true);
  });
  await test("a crashed run (lock never released) frees itself when the lease expires", async () => {
    await JobLock.collection.insertOne({ name: "t3", owner: "dead-run", lockedAt: new Date(), lockedUntil: new Date(Date.now() + 60_000) });
    assert.equal((await withJobLock("t3", 60_000, async () => 1)).acquired, false); // still leased
    await JobLock.collection.updateOne({ name: "t3" }, { $set: { lockedUntil: new Date(Date.now() - 1) } });
    assert.equal((await withJobLock("t3", 60_000, async () => 1)).acquired, true);
  });
  await test("a run never releases a lock that a later run took over", async () => {
    await withJobLock("t4", 60_000, async () => {
      await JobLock.collection.updateOne({ name: "t4" }, { $set: { owner: "someone-else", lockedUntil: new Date(Date.now() + 60_000) } });
    });
    const doc = await JobLock.findOne({ name: "t4" });
    assert.equal(doc?.owner, "someone-else");
    assert.ok(doc!.lockedUntil.getTime() > Date.now());
  });

  // ============================================================================================
  console.log("\n[Overlapping maintenance runs: exactly-once effects]");
  const admin = await User.create({ name: "Admin", email: "admin@example.com", password: "x", role: "Admin" });
  void admin;
  const owner = await User.create({ name: "Owner", email: "owner@example.com", password: "x" });
  const ownerId = String(owner._id);
  const address = { fullName: "A B", street: "1 Main", city: "NYC", postalCode: "10001", province: "NY", phone: "123", country: "US" };
  const mkProduct = (stock: number) => Product.create({ name: "P" + Math.random().toString(36).slice(2, 6), slug: "p-" + Math.random().toString(36).slice(2), category: "Shoes", images: ["/i.jpg"], brand: "B", description: "d", price: 10, listPrice: 12, countInStock: stock, isPublished: true, sizes: ["M"], colors: ["Red"] });
  const cart = (p: { _id: unknown }, q: number, method: string) => ({ items: [{ clientId: "c", product: String(p._id), name: "x", slug: "x", category: "x", image: "/x.jpg", price: 1, countInStock: 1, quantity: q, size: "M", color: "Red" }], itemsPrice: 1, taxPrice: 0, shippingPrice: 0, totalPrice: 1, paymentMethod: method, shippingAddress: address, deliveryDateIndex: 1, expectedDeliveryDate: new Date() }) as never;
  const place = (p: { _id: unknown }, q: number, method = "PayPal") => orderActions.createOrderFromCart(cart(p, q, method), ownerId);
  const stockOf = async (p: { _id: unknown }) => (await Product.findById(p._id))!.countInStock;
  const backdate = (o: { _id: unknown }, hours: number) => Order.collection.updateOne({ _id: o._id } as never, { $set: { createdAt: new Date(Date.now() - hours * 3600_000) } });

  // Failing restock simulation (a crash during release) to create "interrupted" releases.
  const failRestockFor = new Set<string>();
  const realUpdateOne = Product.updateOne.bind(Product);
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  (Product as any).updateOne = (filter: any, update: any, ...rest: any[]) => {
    if (update?.$push?.restockedOrders && failRestockFor.has(String(filter?._id))) return Promise.reject(new Error("simulated crash"));
    return (realUpdateOne as any)(filter, update, ...rest);
  };

  async function buildWorkload() {
    alertMails.length = 0;
    await alerts.resolveAlert("000000000000000000000000", "noop").catch(() => undefined);
    const w = { interrupted: [] as { _id: unknown }[], stalePaypal: [] as { _id: unknown }[], staleCod: [] as { _id: unknown }[], confirmedCod: null as unknown as { _id: unknown }, products: [] as { _id: unknown }[], alertId: "" };
    const mkOrder = async (q: number, method: string) => { const p = await mkProduct(10); w.products.push(p); const o = await place(p, q, method); return { p, o }; };
    for (let i = 0; i < 3; i++) { const { p, o } = await mkOrder(2, "PayPal"); failRestockFor.add(String(p._id)); await inventory.releaseOrderStock(String(o._id)); failRestockFor.delete(String(p._id)); await Order.collection.updateOne({ _id: o._id } as never, { $set: { stockReleasedAt: new Date(Date.now() - 3600_000) } }); w.interrupted.push(o); }
    for (let i = 0; i < 3; i++) { const { o } = await mkOrder(3, "Stripe"); await backdate(o, 3); w.stalePaypal.push(o); }
    for (let i = 0; i < 3; i++) { const { o } = await mkOrder(4, "Cash On Delivery"); await backdate(o, 100); w.staleCod.push(o); }
    { const { o } = await mkOrder(1, "Cash On Delivery"); await backdate(o, 100); await lifecycle.confirmCodOrder(String(o._id)); w.confirmedCod = o; }
    failAlertMail = true;
    const a = await alerts.raiseAlert({ type: "stock_issue", dedupeKey: "wl-" + Math.random(), message: "pending mail" });
    failAlertMail = false;
    w.alertId = a.alertId;
    alertMails.length = 0;
    return w;
  }
  async function assertWorkloadDone(w: Awaited<ReturnType<typeof buildWorkload>>) {
    // every product that had an order: interrupted -> full stock back; stale online -> full back; stale COD -> full back; confirmed COD -> still reserved
    const expectedStock = [...w.interrupted, ...w.stalePaypal, ...w.staleCod].map(() => 10);
    const all = [...w.interrupted, ...w.stalePaypal, ...w.staleCod];
    for (let i = 0; i < all.length; i++) {
      const o = await Order.findById(all[i]._id);
      const p = await Product.findById(o!.items[0].product).select("+restockedOrders");
      assert.equal(p!.countInStock, expectedStock[i], `order ${i}: stock must be back to exactly 10`);
      assert.equal((p!.restockedOrders ?? []).length, 1, `order ${i}: exactly one restock token`);
    }
    for (const o of w.staleCod) assert.equal((await Order.findById(o._id))?.isCancelled, true);
    assert.equal((await Order.findById(w.confirmedCod._id))?.isCancelled, false);
    assert.equal((await Order.findById(w.confirmedCod._id))?.stockReserved, true);
    for (const o of w.interrupted) assert.equal((await Order.findById(o._id))?.stockReleasePending, false);
    assert.equal(await Order.countDocuments({ stockReleasePending: true }), 0);
    assert.equal(alertMails.length, 1, "the pending alert e-mail must be sent exactly once");
    assert.ok((await AdminAlert.findById(w.alertId))?.notifiedAt);
  }

  await test("10 simultaneous LOCKED runs (what overlapping scheduler calls do): every effect exactly once", async () => {
    const w = await buildWorkload();
    const runs = await Promise.all(Array.from({ length: 10 }, () => maintenance.runMaintenance()));
    const done = runs.filter((r): r is import("../../src/lib/maintenance").MaintenanceDone => !r.skipped);
    assert.ok(done.length >= 1);
    assert.ok(runs.some((r) => r.skipped), "overlapping runs should be skipped by the lock");
    assert.equal(done.reduce((n, r) => n + (r.expiredReservations?.released ?? 0), 0), 3);
    assert.equal(done.reduce((n, r) => n + (r.codAutoCancel?.cancelled ?? 0), 0), 3);
    await assertWorkloadDone(w);
  });
  await test("10 simultaneous UNLOCKED runs (lock disabled): the SAME exactly-once result, reported counts included", async () => {
    const w = await buildWorkload();
    const runs = await Promise.all(Array.from({ length: 10 }, () => maintenance.runMaintenanceSteps()));
    assert.equal(runs.reduce((n, r) => n + (r.expiredReservations?.released ?? 0), 0), 3, "each stale order released by exactly one run");
    assert.equal(runs.reduce((n, r) => n + (r.codAutoCancel?.cancelled ?? 0), 0), 3, "each stale COD order cancelled by exactly one run");
    assert.ok(runs.every((r) => r.ok));
    await assertWorkloadDone(w);
  });
  await test("mixed locked + unlocked runs in several waves, then a quiet run: nothing is applied twice", async () => {
    const w = await buildWorkload();
    for (let wave = 0; wave < 3; wave++)
      await Promise.all([...Array.from({ length: 4 }, () => maintenance.runMaintenance()), ...Array.from({ length: 4 }, () => maintenance.runMaintenanceSteps())]);
    await assertWorkloadDone(w);
    const quiet = await maintenance.runMaintenanceSteps();
    assert.equal((quiet.expiredReservations?.released ?? 9) + (quiet.codAutoCancel?.cancelled ?? 9), 0);
    assert.equal(alertMails.length, 1);
  });
  await test("overlapping alert-mail retries send ONE e-mail (claim), and alert documents are never duplicated", async () => {
    alertMails.length = 0; failAlertMail = true;
    const a = await alerts.raiseAlert({ type: "payment_amount_mismatch", dedupeKey: "retry-race", message: "retry race" });
    await Promise.all(Array.from({ length: 10 }, () => alerts.raiseAlert({ type: "payment_amount_mismatch", dedupeKey: "retry-race", message: "retry race" })));
    failAlertMail = false;
    await AdminAlert.updateOne({ _id: a.alertId }, { $unset: { notifyClaimedUntil: 1 } });
    await Promise.all(Array.from({ length: 10 }, () => alerts.retryUnnotifiedAlerts()));
    assert.equal(alertMails.filter((m) => /retry race/.test(m.text)).length, 1);
    assert.equal(await AdminAlert.countDocuments({ dedupeKey: "retry-race" }), 1);
  });

  // ============================================================================================
  console.log("\n[Time budget, batching, failure isolation]");
  await test("an exhausted time budget starts no new work and reports moreWork; the next run finishes it", async () => {
    const p = await mkProduct(20);
    const o = await place(p, 2, "Cash On Delivery");
    await backdate(o, 100);
    const none = await maintenance.runMaintenanceSteps({ budgetMs: -1 });
    assert.equal(none.codAutoCancel?.cancelled, 0);
    assert.equal(none.moreWork, true);
    assert.equal((await Order.findById(o._id))?.isCancelled, false);
    const next = await maintenance.runMaintenanceSteps();
    assert.equal(next.codAutoCancel?.cancelled, 1);
    assert.equal(await stockOf(p), 20);
  });
  await test("250 stale COD orders are drained in batches of 100 across runs: no duplicates, no misses", async () => {
    const p = await mkProduct(1000);
    const base = (await place(p, 1, "Cash On Delivery")).toObject();
    await Order.deleteOne({ _id: base._id });
    await Product.updateOne({ _id: p._id }, { $set: { countInStock: 1000 - 250 } });
    const docs = Array.from({ length: 250 }, (_, i) => ({ ...base, _id: new mongoose.Types.ObjectId(), createdAt: new Date(Date.now() - (200 + i) * 3600_000), stockReserved: true, isCancelled: false }));
    await Order.collection.insertMany(docs as never);
    const r1 = await maintenance.runMaintenanceSteps({ limit: 100 });
    assert.equal(r1.codAutoCancel?.cancelled, 100);
    assert.equal(r1.moreWork, true);
    const r2 = await maintenance.runMaintenanceSteps({ limit: 100 });
    assert.equal(r2.codAutoCancel?.cancelled, 100);
    const r3 = await maintenance.runMaintenanceSteps({ limit: 100 });
    assert.equal(r3.codAutoCancel?.cancelled, 50);
    assert.equal(r3.moreWork, false);
    const r4 = await maintenance.runMaintenanceSteps({ limit: 100 });
    assert.equal(r4.codAutoCancel?.cancelled, 0);
    assert.equal(await stockOf(p), 1000);
    assert.equal(await Order.countDocuments({ cancelledBy: "system", "items.product": p._id } as never), 250);
  });
  await test("a failing step is isolated: other steps still run, run is reported failed (so the scheduler alerts), only step names exposed", async () => {
    const p = await mkProduct(5);
    const o = await place(p, 1, "Cash On Delivery");
    await backdate(o, 100);
    const realFind = AdminAlert.find.bind(AdminAlert);
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    (AdminAlert as any).find = () => { throw new Error("secret internal detail: db password=hunter2"); };
    let r;
    try { r = await maintenance.runMaintenanceSteps(); } finally { (AdminAlert as any).find = realFind; }
    assert.equal(r.ok, false);
    assert.deepEqual(r.errors, ["retryUnnotifiedAlerts"]);
    assert.equal(r.codAutoCancel?.cancelled, 1);
    assert.ok(!JSON.stringify(r).includes("hunter2"));
  });
  await test("one run's lock is released after the work, so the next scheduler call is not skipped", async () => {
    await maintenance.runMaintenance();
    const next = await maintenance.runMaintenance();
    assert.equal(next.skipped, false);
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
