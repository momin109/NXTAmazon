/**
 * Phase 2.1 tests: Admin dashboard RBAC, verified net revenue (paid + delivered COD,
 * minus refunds, excluding unpaid & cancelled), alert listing authorization, and alert resolution.
 * Needs a REAL MongoDB:   npm run test:phase21
 */
process.env.MONGODB_URI = testMongoUri("nxtamazon_phase21_test");
process.env.AUTH_SECRET = "test-secret-test-secret-test-secret";

import assert from "node:assert/strict";
import Module from "node:module";
import { assertTestDatabase, printHint, testMongoUri } from "./helpers";

let currentSession: { user: { id: string } } | null = null;

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const M = Module as any;
const originalLoad = M._load;
M._load = function (request: string, ...rest: unknown[]) {
  if (/(^|\/)auth$/.test(request)) {
    return {
      auth: async () => currentSession,
      signIn: async () => undefined,
      signOut: async () => undefined,
    };
  }
  if (request === "next/cache") return { revalidatePath() {} };
  if (request === "next/headers") return { headers: async () => new Headers() };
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

async function main() {
  const { connectToDatabase } = await import("../../src/lib/db");
  const mongoose = (await import("mongoose")).default;
  await connectToDatabase(process.env.MONGODB_URI);
  assertTestDatabase(mongoose.connection.name);
  await mongoose.connection.dropDatabase();

  const User = (await import("../../src/lib/db/models/user.model")).default;
  const Product = (await import("../../src/lib/db/models/product.model")).default;
  const Order = (await import("../../src/lib/db/models/order.model")).default;
  const AdminAlert = (await import("../../src/lib/db/models/admin-alert.model")).default;
  const { hasPermission } = await import("../../src/lib/rbac");
  const dashboardActions = await import("../../src/lib/actions/admin/dashboard.actions");

  const admin = await User.create({ name: "Admin", email: "admin21@example.com", role: "Admin" });
  const manager = await User.create({ name: "Manager", email: "mgr21@example.com", role: "Manager" });
  const customer = await User.create({ name: "Customer", email: "user21@example.com", role: "User" });

  const prodA = await Product.create({
    name: "In Stock Item",
    slug: "in-stock-item",
    category: "Shoes",
    images: ["/images/p11-1.jpg"],
    brand: "Apex",
    description: "Desc",
    price: 100,
    listPrice: 120,
    countInStock: 12,
    isPublished: true,
  });
  await Product.create({
    name: "Low Stock Draft",
    slug: "low-stock-draft",
    category: "Shoes",
    images: ["/images/p11-2.jpg"],
    brand: "Apex",
    description: "Desc",
    price: 50,
    listPrice: 60,
    countInStock: 3,
    isPublished: false,
  });

  const makeOrder = (overrides: Record<string, unknown>) =>
    Order.create({
      user: customer._id,
      items: [
        {
          product: prodA._id,
          clientId: "c1",
          name: prodA.name,
          slug: prodA.slug,
          image: prodA.images[0],
          category: prodA.category,
          price: 100,
          countInStock: 12,
          quantity: 1,
        },
      ],
      shippingAddress: {
        fullName: "Cust",
        street: "123 St",
        city: "NYC",
        postalCode: "10001",
        country: "US",
        province: "NY",
        phone: "1234567890",
      },
      expectedDeliveryDate: new Date(Date.now() + 86_400_000),
      paymentMethod: "Stripe",
      itemsPrice: 100,
      shippingPrice: 0,
      taxPrice: 15,
      totalPrice: 115,
      ...overrides,
    });

  // 1) Paid Stripe ($115) -> +115
  await makeOrder({ paymentMethod: "Stripe", isPaid: true });
  // 2) Paid Stripe with partial refund ($115 - $40) -> +75
  await makeOrder({ paymentMethod: "Stripe", isPaid: true, refundAmount: 40 });
  // 3) Delivered COD ($115) -> +115
  await makeOrder({ paymentMethod: "Cash On Delivery", isPaid: false, isDelivered: true });
  // 4) Unpaid Stripe -> 0
  await makeOrder({ paymentMethod: "Stripe", isPaid: false });
  // 5) Undelivered COD -> 0
  await makeOrder({ paymentMethod: "Cash On Delivery", isPaid: false, isDelivered: false });
  // 6) Cancelled paid order -> 0
  await makeOrder({ paymentMethod: "Stripe", isPaid: true, isCancelled: true });

  const alert = await AdminAlert.create({
    type: "stock_issue",
    severity: "critical",
    message: "Test alert",
    dedupeKey: "test:21:1",
    status: "open",
  });

  await test("RBAC defines explicit alerts:view and alerts:manage permissions", () => {
    assert.equal(hasPermission("Admin", "alerts:view"), true);
    assert.equal(hasPermission("Admin", "alerts:manage"), true);
    assert.equal(hasPermission("Manager", "alerts:view"), true);
    assert.equal(hasPermission("Manager", "alerts:manage"), false);
    assert.equal(hasPermission("User", "alerts:view"), false);
    assert.equal(hasPermission("User", "alerts:manage"), false);
  });

  await test("Unauthenticated and User role are rejected from dashboard and alerts", async () => {
    currentSession = null;
    await assert.rejects(() => dashboardActions.getAdminDashboardStats(), /signed in/i);
    await assert.rejects(() => dashboardActions.getAdminAlerts(), /signed in/i);

    currentSession = { user: { id: String(customer._id) } };
    await assert.rejects(() => dashboardActions.getAdminDashboardStats(), /permission/i);
    await assert.rejects(() => dashboardActions.getAdminAlerts(), /permission/i);
    const resolveDenied = await dashboardActions.resolveAdminAlert({
      alertId: String(alert._id),
      note: "user attempt",
    });
    assert.equal(resolveDenied.success, false);
    assert.match(resolveDenied.message, /permission/i);
  });

  await test("Dashboard metrics and verified net revenue exclude unpaid/cancelled and deduct refunds", async () => {
    currentSession = { user: { id: String(manager._id) } };
    const stats = await dashboardActions.getAdminDashboardStats();
    assert.equal(stats.totalProducts, 2);
    assert.equal(stats.publishedProducts, 1);
    assert.equal(stats.lowStockProducts, 1);
    assert.equal(stats.totalCustomers, 1);
    assert.equal(stats.totalOrders, 6);
    assert.equal(stats.openAlertsCount, 1);
    // 115 + (115 - 40) + 115 = 305
    assert.equal(stats.verifiedNetRevenue, 305);
  });

  await test("Manager can view alerts but cannot resolve them; Admin can resolve alerts", async () => {
    currentSession = { user: { id: String(manager._id) } };
    const mgrList = await dashboardActions.getAdminAlerts({ status: "open" });
    assert.equal(mgrList.totalAlerts, 1);

    const mgrResolve = await dashboardActions.resolveAdminAlert({
      alertId: String(alert._id),
      note: "manager resolve",
    });
    assert.equal(mgrResolve.success, false);
    assert.match(mgrResolve.message, /permission/i);

    currentSession = { user: { id: String(admin._id) } };
    const adminResolve = await dashboardActions.resolveAdminAlert({
      alertId: String(alert._id),
      note: "verified and resolved by admin",
    });
    assert.equal(adminResolve.success, true);

    const after = await AdminAlert.findById(alert._id);
    assert.equal(after?.status, "resolved");
    assert.equal(after?.resolvedBy, "admin21@example.com");
  });

  await mongoose.connection.dropDatabase();
  await mongoose.disconnect();

  const failed = results.filter((r) => !r.ok);
  console.log(`\n${results.length - failed.length}/${results.length} passed`);
  if (failed.length) process.exit(1);
}

main().catch((e) => {
  printHint(e);
  console.error("Test run crashed:", e);
  process.exit(1);
});
