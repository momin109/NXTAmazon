/**
 * Phase 2.3.1 tests: Admin order listing RBAC (Admin/Manager vs User/unauthenticated),
 * search by Order ID and customer name/email, payment & order status filters,
 * date range filtering & reversed-date rejection, pagination bounds, and safe projections.
 * Needs a REAL MongoDB:   npm run test:phase23
 */
process.env.MONGODB_URI = testMongoUri("nxtamazon_phase23_test");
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
  const { AdminOrdersQuerySchema } = await import("../../src/lib/validator");
  const adminOrderActions = await import("../../src/lib/actions/admin/order.actions");

  const admin = await User.create({ name: "Admin", email: "admin23@example.com", role: "Admin" });
  const manager = await User.create({ name: "Manager", email: "mgr23@example.com", role: "Manager" });
  const alice = await User.create({ name: "Alice Buyer", email: "alice23@example.com", role: "User" });
  const bob = await User.create({ name: "Bob Shopper", email: "bob23@example.com", role: "User" });

  const product = await Product.create({
    name: "Order List Shoe",
    slug: "order-list-shoe",
    category: "Shoes",
    images: ["/images/p11-1.jpg"],
    brand: "Apex",
    description: "Desc",
    price: 50,
    listPrice: 60,
    countInStock: 20,
    isPublished: true,
  });

  const makeOrder = (userId: unknown, overrides: Record<string, unknown> = {}) =>
    Order.create({
      user: userId,
      items: [
        {
          product: product._id,
          clientId: "c1",
          name: product.name,
          slug: product.slug,
          image: product.images[0],
          category: product.category,
          price: 50,
          countInStock: 20,
          quantity: 1,
        },
      ],
      shippingAddress: {
        fullName: "Secret Full Name",
        street: "123 Private St",
        city: "NYC",
        postalCode: "10001",
        country: "US",
        province: "NY",
        phone: "555-0000",
      },
      expectedDeliveryDate: new Date("2026-12-25T00:00:00.000Z"),
      paymentMethod: "Stripe",
      itemsPrice: 50,
      shippingPrice: 0,
      taxPrice: 7.5,
      totalPrice: 57.5,
      stripePaymentIntentId: "pi_secret_123",
      paymentResult: {
        id: "ch_secret_123",
        status: "COMPLETED",
        email_address: "secret@example.com",
        pricePaid: "57.50",
      },
      ...overrides,
    });

  const oPaid = await makeOrder(alice._id, {
    isPaid: true,
    totalPrice: 120,
    createdAt: new Date("2026-12-01T10:00:00.000Z"),
  });
  const oCodUnconfirmed = await makeOrder(bob._id, {
    paymentMethod: "Cash On Delivery",
    isPaid: false,
    codConfirmedAt: null,
    totalPrice: 60,
    paymentResult: undefined,
    createdAt: new Date("2026-12-05T10:00:00.000Z"),
  });
  const oRefunded = await makeOrder(alice._id, {
    isPaid: true,
    isRefunded: true,
    refundAmount: 57.5,
    paymentResult: { id: "ch_ref", status: "REFUNDED", email_address: "a@b.c", pricePaid: "57.50" },
    createdAt: new Date("2026-12-10T10:00:00.000Z"),
  });
  const oPartialRefund = await makeOrder(alice._id, {
    isPaid: true,
    isRefunded: false,
    refundAmount: 20,
    totalPrice: 80,
    paymentResult: { id: "ch_pref", status: "PARTIALLY_REFUNDED", email_address: "a@b.c", pricePaid: "80.00" },
    createdAt: new Date("2026-12-11T10:00:00.000Z"),
  });
  const oFailed = await makeOrder(bob._id, {
    isPaid: false,
    paymentResult: { id: "pi_fail", status: "FAILED", email_address: "b@b.c", pricePaid: "0" },
    createdAt: new Date("2026-12-12T10:00:00.000Z"),
  });
  await makeOrder(alice._id, {
    isPaid: true,
    isDelivered: true,
    stockIssue: true,
    createdAt: new Date("2026-12-14T10:00:00.000Z"),
  });
  await makeOrder(bob._id, {
    isPaid: false,
    isCancelled: true,
    createdAt: new Date("2026-12-15T10:00:00.000Z"),
  });

  await test("Unauthenticated and User role are rejected from getAdminOrders", async () => {
    currentSession = null;
    await assert.rejects(() => adminOrderActions.getAdminOrders(), /signed in/i);

    currentSession = { user: { id: String(alice._id) } };
    await assert.rejects(() => adminOrderActions.getAdminOrders(), /permission/i);
  });

  await test("Admin and Manager can list orders without exposing sensitive payment or address fields", async () => {
    currentSession = { user: { id: String(manager._id) } };
    const mgrRes = await adminOrderActions.getAdminOrders();
    assert.equal(mgrRes.totalOrders, 7);

    currentSession = { user: { id: String(admin._id) } };
    const res = await adminOrderActions.getAdminOrders({ limit: 999 });
    assert.equal(res.limit, 15); // >50 falls back to default 15
    assert.equal(res.orders.length, 7);

    const sample = res.orders[0] as Record<string, unknown>;
    assert.equal("stripePaymentIntentId" in sample, false);
    assert.equal("paymentResult" in sample, false);
    assert.equal("shippingAddress" in sample, false);
    assert.equal("email" in sample, false);
  });

  await test("Search works by exact Order ID, customer name/email, and escapes regex special chars", async () => {
    currentSession = { user: { id: String(admin._id) } };
    const byId = await adminOrderActions.getAdminOrders({ q: String(oPaid._id) });
    assert.equal(byId.totalOrders, 1);
    assert.equal(byId.orders[0]._id, String(oPaid._id));

    const byName = await adminOrderActions.getAdminOrders({ q: "Alice" });
    assert.equal(byName.totalOrders, 4);

    const byEmail = await adminOrderActions.getAdminOrders({ q: "bob23@example.com" });
    assert.equal(byEmail.totalOrders, 3);

    const regexWildcard = await adminOrderActions.getAdminOrders({ q: ".*" });
    assert.equal(regexWildcard.totalOrders, 0);
  });

  await test("Payment status, order status, and combined filters return matching orders", async () => {
    currentSession = { user: { id: String(admin._id) } };
    assert.equal((await adminOrderActions.getAdminOrders({ paymentStatus: "paid" })).totalOrders, 4);
    assert.equal((await adminOrderActions.getAdminOrders({ paymentStatus: "unpaid" })).totalOrders, 3);

    const refunded = await adminOrderActions.getAdminOrders({ paymentStatus: "refunded" });
    assert.equal(refunded.totalOrders, 2);
    const refundedIds = refunded.orders.map((o) => o._id);
    assert.equal(refundedIds.includes(String(oRefunded._id)), true);
    assert.equal(refundedIds.includes(String(oPartialRefund._id)), true);

    const failed = await adminOrderActions.getAdminOrders({ paymentStatus: "failed" });
    assert.equal(failed.totalOrders, 1);
    assert.equal(failed.orders[0]._id, String(oFailed._id));

    const codUnconfirmed = await adminOrderActions.getAdminOrders({ orderStatus: "cod-unconfirmed" });
    assert.equal(codUnconfirmed.totalOrders, 1);
    assert.equal(codUnconfirmed.orders[0]._id, String(oCodUnconfirmed._id));

    assert.equal((await adminOrderActions.getAdminOrders({ orderStatus: "processing" })).totalOrders, 5);
    assert.equal((await adminOrderActions.getAdminOrders({ orderStatus: "delivered" })).totalOrders, 1);
    assert.equal((await adminOrderActions.getAdminOrders({ orderStatus: "cancelled" })).totalOrders, 1);
    assert.equal((await adminOrderActions.getAdminOrders({ orderStatus: "stock-issue" })).totalOrders, 1);

    const combined = await adminOrderActions.getAdminOrders({
      q: "Alice",
      paymentStatus: "refunded",
      orderStatus: "processing",
    });
    assert.equal(combined.totalOrders, 2);
  });

  await test("Date filtering and calendar-date validation handle valid and impossible dates", async () => {
    assert.equal(AdminOrdersQuerySchema.safeParse({ dateFrom: "2026-02-28" }).success, true);
    assert.equal(AdminOrdersQuerySchema.safeParse({ dateFrom: "2024-02-29" }).success, true);
    assert.equal(AdminOrdersQuerySchema.safeParse({ dateFrom: "2026-02-29" }).success, false);
    assert.equal(AdminOrdersQuerySchema.safeParse({ dateFrom: "2026-02-31" }).success, false);
    assert.equal(AdminOrdersQuerySchema.safeParse({ dateFrom: "2026-13-01" }).success, false);

    currentSession = { user: { id: String(admin._id) } };
    const ranged = await adminOrderActions.getAdminOrders({
      dateFrom: "2026-12-05",
      dateTo: "2026-12-12",
    });
    assert.equal(ranged.totalOrders, 4);

    await assert.rejects(
      () =>
        adminOrderActions.getAdminOrders({
          dateFrom: "2026-12-15",
          dateTo: "2026-12-01",
        }),
      /after end date/i
    );
    await assert.rejects(
      () => adminOrderActions.getAdminOrders({ dateFrom: "not-a-date" }),
      /Invalid date format/i
    );
  });

  await test("Pagination and sorting (oldest, total-high, total-low) work deterministically", async () => {
    currentSession = { user: { id: String(admin._id) } };
    const page1 = await adminOrderActions.getAdminOrders({
      sort: "total-high",
      page: 1,
      limit: 2,
    });
    assert.equal(page1.orders.length, 2);
    assert.equal(page1.totalPages, 4);
    assert.equal(page1.orders[0]._id, String(oPaid._id));

    const oldest = await adminOrderActions.getAdminOrders({ sort: "oldest" });
    assert.equal(oldest.orders[0]._id, String(oPaid._id));

    const totalLow = await adminOrderActions.getAdminOrders({ sort: "total-low" });
    assert.equal(totalLow.orders[0].totalPrice <= totalLow.orders[totalLow.orders.length - 1].totalPrice, true);
  });

  await test("getAdminOrderById enforces RBAC, validates ID, and excludes sensitive provider tokens", async () => {
    currentSession = { user: { id: String(alice._id) } };
    await assert.rejects(() => adminOrderActions.getAdminOrderById(String(oPaid._id)), /permission/i);

    currentSession = { user: { id: String(manager._id) } };
    assert.equal(await adminOrderActions.getAdminOrderById("invalid-id"), null);

    const detail = await adminOrderActions.getAdminOrderById(String(oPaid._id));
    assert.ok(detail);
    assert.equal(detail.customer.email, "alice23@example.com");
    assert.equal("stripePaymentIntentId" in (detail as Record<string, unknown>), false);
  });

  await test("confirmAdminCodOrder and markAdminOrderDelivered enforce eligibility and idempotency", async () => {
    currentSession = { user: { id: String(manager._id) } };

    // Cannot confirm COD on a Stripe order
    assert.equal((await adminOrderActions.confirmAdminCodOrder(String(oPaid._id))).success, false);

    // Confirm COD once; second call is rejected as already confirmed
    assert.equal((await adminOrderActions.confirmAdminCodOrder(String(oCodUnconfirmed._id))).success, true);
    assert.equal((await adminOrderActions.confirmAdminCodOrder(String(oCodUnconfirmed._id))).success, false);

    // Unpaid Stripe order cannot be marked delivered
    assert.equal((await adminOrderActions.markAdminOrderDelivered(String(oFailed._id))).success, false);

    // Confirmed COD order can be delivered once and increments numSales once
    const beforeSales = (await Product.findById(product._id))?.numSales ?? 0;
    assert.equal((await adminOrderActions.markAdminOrderDelivered(String(oCodUnconfirmed._id))).success, true);
    assert.equal((await adminOrderActions.markAdminOrderDelivered(String(oCodUnconfirmed._id))).success, false);
    assert.equal((await Product.findById(product._id))?.numSales, beforeSales + 1);
  });

  await test("cancelAdminOrder enforces reason, Admin-only paid cancel, delivered guard, stock release, and no false refund", async () => {
    // Manager can cancel unpaid order
    const unpaidToCancel = await makeOrder(alice._id, {
      isPaid: false,
      stockReserved: true,
    });
    await Product.updateOne({ _id: product._id }, { $set: { countInStock: 10 } });

    currentSession = { user: { id: String(manager._id) } };
    const badReason = await adminOrderActions.cancelAdminOrder({
      orderId: String(unpaidToCancel._id),
      reason: "no",
    });
    assert.equal(badReason.success, false);

    const mgrCancelUnpaid = await adminOrderActions.cancelAdminOrder({
      orderId: String(unpaidToCancel._id),
      reason: "Customer requested cancellation",
    });
    assert.equal(mgrCancelUnpaid.success, true);
    assert.equal((await Product.findById(product._id))?.countInStock, 11);

    // Manager CANNOT cancel a paid order
    const mgrCancelPaid = await adminOrderActions.cancelAdminOrder({
      orderId: String(oPaid._id),
      reason: "Manager attempt on paid order",
      confirmPaidCancel: true,
    });
    assert.equal(mgrCancelPaid.success, false);
    assert.match(mgrCancelPaid.message, /Admin/i);

    // Admin CAN cancel a paid order with confirmPaidCancel, and isRefunded stays false
    currentSession = { user: { id: String(admin._id) } };
    const adminCancelPaid = await adminOrderActions.cancelAdminOrder({
      orderId: String(oPaid._id),
      reason: "Out of stock fulfillment cancel",
      confirmPaidCancel: true,
    });
    assert.equal(adminCancelPaid.success, true);
    const cancelledPaid = await Order.findById(oPaid._id);
    assert.equal(cancelledPaid?.isCancelled, true);
    assert.equal(cancelledPaid?.isRefunded, false);

    // Delivered order cannot be cancelled
    const delivCancel = await adminOrderActions.cancelAdminOrder({
      orderId: String(oCodUnconfirmed._id),
      reason: "Too late",
      confirmPaidCancel: true,
    });
    assert.equal(delivCancel.success, false);
  });

  await test("resolveAdminOrderStockIssue requires Admin, verifies stock availability, and resolves alerts", async () => {
    const stockProd = await Product.create({
      name: "Out Of Stock Shoe",
      slug: "out-of-stock-shoe",
      category: "Shoes",
      images: ["/images/p11-1.jpg"],
      brand: "Apex",
      description: "Desc",
      price: 50,
      listPrice: 60,
      countInStock: 0,
      isPublished: true,
    });
    const stockOrder = await Order.create({
      user: alice._id,
      items: [
        {
          product: stockProd._id,
          clientId: "c1",
          name: stockProd.name,
          slug: stockProd.slug,
          image: stockProd.images[0],
          category: stockProd.category,
          price: 50,
          countInStock: 0,
          quantity: 2,
        },
      ],
      shippingAddress: {
        fullName: "Alice",
        street: "123 St",
        city: "NYC",
        postalCode: "10001",
        country: "US",
        province: "NY",
        phone: "555-0000",
      },
      expectedDeliveryDate: new Date("2026-12-25T00:00:00.000Z"),
      paymentMethod: "Stripe",
      itemsPrice: 100,
      shippingPrice: 0,
      taxPrice: 15,
      totalPrice: 115,
      isPaid: true,
      stockReserved: false,
      stockIssue: true,
    });
    await AdminAlert.create({
      type: "stock_issue",
      severity: "critical",
      orderId: String(stockOrder._id),
      message: "Paid order out of stock",
      dedupeKey: `stock_issue:${stockOrder._id}`,
      status: "open",
    });

    // Manager is rejected
    currentSession = { user: { id: String(manager._id) } };
    const mgrResolve = await adminOrderActions.resolveAdminOrderStockIssue({
      orderId: String(stockOrder._id),
      note: "Trying as manager",
    });
    assert.equal(mgrResolve.success, false);
    assert.match(mgrResolve.message, /permission/i);

    // Admin cannot clear stockIssue while stock is still 0
    currentSession = { user: { id: String(admin._id) } };
    const noStockRes = await adminOrderActions.resolveAdminOrderStockIssue({
      orderId: String(stockOrder._id),
      note: "Attempt before restocking",
    });
    assert.equal(noStockRes.success, false);
    assert.match(noStockRes.message, /unavailable/i);

    // Cannot mark delivered while stockIssue is true
    const blockedDeliver = await adminOrderActions.markAdminOrderDelivered(String(stockOrder._id));
    assert.equal(blockedDeliver.success, false);

    // Replenish stock -> Admin can resolve, reserves stock, clears stockIssue, closes alert
    await Product.updateOne({ _id: stockProd._id }, { $set: { countInStock: 5 } });
    const okResolve = await adminOrderActions.resolveAdminOrderStockIssue({
      orderId: String(stockOrder._id),
      note: "Replenished 5 units and reserved 2",
    });
    assert.equal(okResolve.success, true);
    assert.equal((await Product.findById(stockProd._id))?.countInStock, 3);
    assert.equal((await Order.findById(stockOrder._id))?.stockIssue, false);
    assert.equal(
      (await AdminAlert.findOne({ orderId: String(stockOrder._id), type: "stock_issue" }))?.status,
      "resolved"
    );

    // Once stockIssue is resolved, order can be marked delivered
    const okDeliver = await adminOrderActions.markAdminOrderDelivered(String(stockOrder._id));
    assert.equal(okDeliver.success, true);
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
