/**
 * Phase 1B.3 tests: Customer order history isolation, pagination, status filtering,
 * invalid query parameter handling, order detail ownership, and cancelled-order Pay Order suppression.
 * Needs a REAL MongoDB:   npm run test:phase1b3
 */
process.env.MONGODB_URI = testMongoUri("nxtamazon_phase1b3_test");
process.env.AUTH_SECRET = "test-secret-test-secret-test-secret";

import assert from "node:assert/strict";
import Module from "node:module";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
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
  if (request === "next/navigation") {
    return {
      redirect() {},
      useRouter: () => ({ refresh() {}, push() {} }),
    };
  }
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
  const orderActions = await import("../../src/lib/actions/order.actions");
  const OrderDetailsForm = (
    await import("../../src/components/shared/order/order-details-form")
  ).default;

  const userA = await User.create({
    name: "Customer A",
    email: "custA1b3@example.com",
    role: "User",
  });
  const userB = await User.create({
    name: "Customer B",
    email: "custB1b3@example.com",
    role: "User",
  });
  const product = await Product.create({
    name: "History Test Item",
    slug: "history-test-item",
    category: "Shoes",
    images: ["/images/p11-1.jpg"],
    brand: "Brand",
    description: "Desc",
    price: 25,
    listPrice: 30,
    countInStock: 20,
    isPublished: true,
    avgRating: 0,
    numReviews: 0,
    numSales: 0,
  });

  const makeOrder = async (
    userId: unknown,
    overrides: Partial<{
      isPaid: boolean;
      isDelivered: boolean;
      isCancelled: boolean;
      createdAt: Date;
    }> = {}
  ) =>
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
          price: 25,
          countInStock: 20,
          quantity: 1,
        },
      ],
      shippingAddress: {
        fullName: "Test",
        street: "123 St",
        city: "NYC",
        postalCode: "10001",
        country: "US",
        province: "NY",
        phone: "1234567890",
      },
      expectedDeliveryDate: new Date(Date.now() + 86_400_000),
      paymentMethod: "Stripe",
      itemsPrice: 25,
      shippingPrice: 0,
      taxPrice: 3.75,
      totalPrice: 28.75,
      ...overrides,
    });

  const now = Date.now();
  const aPaid = await makeOrder(userA._id, {
    isPaid: true,
    createdAt: new Date(now - 3000),
  });
  const aDelivered = await makeOrder(userA._id, {
    isPaid: true,
    isDelivered: true,
    createdAt: new Date(now - 2000),
  });
  const aCancelled = await makeOrder(userA._id, {
    isPaid: false,
    isCancelled: true,
    createdAt: new Date(now - 1000),
  });
  const bOrder = await makeOrder(userB._id, {
    isPaid: true,
    createdAt: new Date(now),
  });

  await test("Unauthenticated getMyOrders is rejected", async () => {
    currentSession = null;
    await assert.rejects(() => orderActions.getMyOrders(), /signed in/i);
  });

  await test("Authenticated customer retrieves only their own orders", async () => {
    currentSession = { user: { id: String(userA._id) } };
    const res = await orderActions.getMyOrders();
    assert.equal(res.totalOrders, 3);
    assert.equal(res.orders.length, 3);
    const ids = res.orders.map((o) => o._id);
    assert.equal(ids.includes(String(bOrder._id)), false);
    // Default sort is newest first
    assert.equal(ids[0], String(aCancelled._id));
    assert.equal(ids[2], String(aPaid._id));
  });

  await test("Pagination, filtering, and oldest sorting work correctly", async () => {
    currentSession = { user: { id: String(userA._id) } };
    const page1 = await orderActions.getMyOrders({ page: 1, limit: 2, sort: "oldest" });
    assert.equal(page1.orders.length, 2);
    assert.equal(page1.totalPages, 2);
    assert.equal(page1.orders[0]._id, String(aPaid._id));

    const paidOnly = await orderActions.getMyOrders({ status: "paid" });
    assert.equal(paidOnly.totalOrders, 2);

    const deliveredOnly = await orderActions.getMyOrders({ status: "delivered" });
    assert.equal(deliveredOnly.totalOrders, 1);
    assert.equal(deliveredOnly.orders[0]._id, String(aDelivered._id));

    const cancelledOnly = await orderActions.getMyOrders({ status: "cancelled" });
    assert.equal(cancelledOnly.totalOrders, 1);
    assert.equal(cancelledOnly.orders[0]._id, String(aCancelled._id));
  });

  await test("Invalid page, limit, status, and sort parameters fall back safely", async () => {
    currentSession = { user: { id: String(userA._id) } };
    const res = await orderActions.getMyOrders({
      page: "not-a-number",
      limit: 9999,
      status: "invalid_status",
      sort: "hacked_sort",
    });
    assert.equal(res.page, 1);
    assert.equal(res.limit, 10);
    assert.equal(res.status, "all");
    assert.equal(res.sort, "newest");
    assert.equal(res.orders.length, 3);
  });

  await test("Customer cannot access another user's order detail", async () => {
    currentSession = { user: { id: String(userA._id) } };
    const denied = await orderActions.getOrderById(String(bOrder._id));
    assert.equal(denied, null);

    const allowed = await orderActions.getOrderById(String(aPaid._id));
    assert.ok(allowed);
  });

  await test("Cancelled order does not render Pay Order link in OrderDetailsForm", () => {
    const cancelledHtml = renderToStaticMarkup(
      React.createElement(OrderDetailsForm, {
        order: JSON.parse(JSON.stringify(aCancelled)),
        isAdmin: false,
      })
    );
    assert.equal(cancelledHtml.includes("Pay Order"), false);

    const unpaidActive = JSON.parse(JSON.stringify(aCancelled));
    unpaidActive.isCancelled = false;
    const activeHtml = renderToStaticMarkup(
      React.createElement(OrderDetailsForm, {
        order: unpaidActive,
        isAdmin: false,
      })
    );
    assert.equal(activeHtml.includes("Pay Order"), true);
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
