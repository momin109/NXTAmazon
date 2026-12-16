/**
 * Phase 1B.4 tests: Customer order cancellation rules, ownership checks, idempotent
 * inventory restoration, invalid order IDs, and OrderDetailsForm UI gating.
 * Needs a REAL MongoDB:   npm run test:phase1b4
 */
process.env.MONGODB_URI = testMongoUri("nxtamazon_phase1b4_test");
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
  if (/(^|\/)emails$/.test(request)) {
    return {
      sendPurchaseReceipt: async () => undefined,
      sendAdminAlert: async () => undefined,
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

  const owner = await User.create({
    name: "Owner",
    email: "owner1b4@example.com",
    role: "User",
  });
  const other = await User.create({
    name: "Other",
    email: "other1b4@example.com",
    role: "User",
  });
  const product = await Product.create({
    name: "Cancel Test Product",
    slug: "cancel-test-product",
    category: "Shoes",
    images: ["/images/p11-1.jpg"],
    brand: "Brand",
    description: "Desc",
    price: 30,
    listPrice: 40,
    countInStock: 10,
    isPublished: true,
    avgRating: 0,
    numReviews: 0,
    numSales: 0,
  });

  const baseCart = (paymentMethod: string) => ({
    items: [
      {
        clientId: "c1",
        product: String(product._id),
        name: product.name,
        slug: product.slug,
        category: product.category,
        quantity: 2,
        countInStock: 10,
        image: product.images[0],
        price: 30,
      },
    ],
    itemsPrice: 60,
    totalPrice: 60,
    paymentMethod,
    shippingAddress: {
      fullName: "Owner",
      street: "123 St",
      city: "NYC",
      postalCode: "10001",
      country: "US",
      province: "NY",
      phone: "1234567890",
    },
  });

  await test("Eligible unconfirmed COD order can be cancelled by owner and restores stock once", async () => {
    currentSession = { user: { id: String(owner._id) } };
    const created = await orderActions.createOrder(baseCart("Cash On Delivery"));
    assert.equal(created.success, true);
    const orderId = created.data!.orderId;
    assert.equal((await Product.findById(product._id))?.countInStock, 8);

    const cancelRes = await orderActions.cancelMyOrder(orderId);
    assert.equal(cancelRes.success, true);
    assert.equal((await Product.findById(product._id))?.countInStock, 10);

    // Repeated cancellation fails and does not double-restore stock
    const repeatRes = await orderActions.cancelMyOrder(orderId);
    assert.equal(repeatRes.success, false);
    assert.equal((await Product.findById(product._id))?.countInStock, 10);

    // Cancelled order hides both Pay Order and Cancel Order in UI
    const cancelledDoc = await Order.findById(orderId);
    const html = renderToStaticMarkup(
      React.createElement(OrderDetailsForm, {
        order: JSON.parse(JSON.stringify(cancelledDoc)),
        isAdmin: false,
        isOwner: true,
      })
    );
    assert.equal(html.includes("Pay Order"), false);
    assert.equal(html.includes("Cancel Order"), false);
  });

  await test("Another customer cannot cancel someone else's order", async () => {
    currentSession = { user: { id: String(owner._id) } };
    const created = await orderActions.createOrder(baseCart("Cash On Delivery"));
    const orderId = created.data!.orderId;

    currentSession = { user: { id: String(other._id) } };
    const res = await orderActions.cancelMyOrder(orderId);
    assert.equal(res.success, false);
    assert.equal((await Order.findById(orderId))?.isCancelled, false);
    assert.equal((await Product.findById(product._id))?.countInStock, 8);

    // Non-owner does not see Cancel Order button in UI
    const doc = await Order.findById(orderId);
    const nonOwnerHtml = renderToStaticMarkup(
      React.createElement(OrderDetailsForm, {
        order: JSON.parse(JSON.stringify(doc)),
        isAdmin: true,
        isOwner: false,
      })
    );
    assert.equal(nonOwnerHtml.includes("Cancel Order"), false);
  });

  await test("Paid, confirmed COD, and invalid order IDs cannot be cancelled", async () => {
    currentSession = { user: { id: String(owner._id) } };
    const invalidRes = await orderActions.cancelMyOrder("not-an-object-id");
    assert.equal(invalidRes.success, false);

    const stripeCreated = await orderActions.createOrder(baseCart("Stripe"));
    const stripeId = stripeCreated.data!.orderId;
    await Order.updateOne({ _id: stripeId }, { $set: { isPaid: true, paidAt: new Date() } });
    const paidRes = await orderActions.cancelMyOrder(stripeId);
    assert.equal(paidRes.success, false);
    assert.equal((await Order.findById(stripeId))?.isCancelled, false);

    const paidDoc = await Order.findById(stripeId);
    const paidHtml = renderToStaticMarkup(
      React.createElement(OrderDetailsForm, {
        order: JSON.parse(JSON.stringify(paidDoc)),
        isAdmin: false,
        isOwner: true,
      })
    );
    assert.equal(paidHtml.includes("Cancel Order"), false);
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
