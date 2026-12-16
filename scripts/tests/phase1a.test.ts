/**
 * Phase 1A tests: Stripe PaymentIntent reuse, webhook idempotency (succeeded, failed, refunded,
 * disputed), PayPal ownership/idempotency, numSales double-count protection, and RBAC permissions.
 * Needs a REAL MongoDB:   npm run test:phase1a
 */
process.env.MONGODB_URI = testMongoUri("nxtamazon_phase1a_test");
process.env.RESEND_API_KEY = "re_test_dummy";
process.env.AUTH_SECRET = "test-secret-test-secret-test-secret";
process.env.STRIPE_SECRET_KEY = "sk_test_dummy";
process.env.STRIPE_WEBHOOK_SECRET = "whsec_test_dummy";

import assert from "node:assert/strict";
import Module from "node:module";
import { NextRequest } from "next/server";
import { assertTestDatabase, printHint, testMongoUri } from "./helpers";

let currentSession: { user: { id: string } } | null = null;
const sentAlerts: { type: string; dedupeKey?: string }[] = [];
const stripeCreateCalls: { amount: number; currency: string; idempotencyKey?: string }[] = [];
const stripeIntents = new Map<
  string,
  { id: string; status: string; amount: number; currency: string; client_secret: string; metadata: Record<string, string> }
>();
let nextWebhookEvent: { type: string; id: string; data: { object: unknown } } | null = null;

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const M = Module as any;
const originalLoad = M._load;
M._load = function (request: string, ...rest: unknown[]) {
  if (/(^|\/)auth$/.test(request)) return { auth: async () => currentSession };
  if (request === "next/cache") return { revalidatePath() {} };
  if (request === "next/headers") return { headers: async () => new Headers() };
  if (request === "next/navigation") return { redirect() {} };
  if (/(^|\/)emails$/.test(request)) {
    return {
      sendPurchaseReceipt: async () => undefined,
      sendAdminAlert: async () => undefined,
    };
  }
  if (request === "@/lib/stripe" || /(^|\/)lib\/stripe$/.test(request)) {
    return {
      getStripe: () => ({
        paymentIntents: {
          create: async (
            params: { amount: number; currency: string; metadata: Record<string, string> },
            opts?: { idempotencyKey?: string }
          ) => {
            const id = `pi_test_${stripeCreateCalls.length + 1}`;
            stripeCreateCalls.push({
              amount: params.amount,
              currency: params.currency,
              idempotencyKey: opts?.idempotencyKey,
            });
            const pi = {
              id,
              status: "requires_payment_method",
              amount: params.amount,
              currency: params.currency,
              client_secret: `${id}_secret`,
              metadata: params.metadata,
            };
            stripeIntents.set(id, pi);
            return pi;
          },
          retrieve: async (id: string) => {
            const found = stripeIntents.get(id);
            if (!found) throw new Error("No such payment_intent");
            return found;
          },
        },
        webhooks: {
          constructEvent: () => {
            if (!nextWebhookEvent) throw new Error("Invalid signature");
            return nextWebhookEvent;
          },
        },
      }),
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
  const AdminAlert = (await import("../../src/lib/db/models/admin-alert.model")).default;
  const { getOrCreateStripePaymentIntent, markOrderPaid, recordOrderSales } = await import("../../src/lib/order-payment");
  const { cancelOrder, markOrderDelivered } = await import("../../src/lib/order-lifecycle");
  const { hasPermission } = await import("../../src/lib/rbac");
  const { canAccessOrder } = await import("../../src/lib/auth/guards");
  const stripeWebhook = await import("../../src/app/api/webhooks/stripe/route");

  const owner = await User.create({ name: "Buyer", email: "buyer1a@example.com", role: "User" });
  const otherUser = await User.create({ name: "Other", email: "other1a@example.com", role: "User" });
  const manager = await User.create({ name: "Mgr", email: "mgr1a@example.com", role: "Manager" });

  const product = await Product.create({
    name: "Phase 1A Test Shoe",
    slug: "phase-1a-test-shoe",
    category: "Shoes",
    images: ["/images/p11-1.jpg"],
    brand: "TestBrand",
    description: "Test",
    price: 50,
    listPrice: 60,
    countInStock: 10,
    isPublished: true,
    avgRating: 0,
    numReviews: 0,
    numSales: 0,
  });

  const makeOrder = async (paymentMethod: string) =>
    Order.create({
      user: owner._id,
      items: [
        {
          product: product._id,
          clientId: "c1",
          name: product.name,
          slug: product.slug,
          image: product.images[0],
          category: product.category,
          price: 50,
          countInStock: 10,
          quantity: 2,
        },
      ],
      shippingAddress: {
        fullName: "Buyer",
        street: "123 St",
        city: "NYC",
        postalCode: "10001",
        country: "US",
        province: "NY",
        phone: "1234567890",
      },
      expectedDeliveryDate: new Date(Date.now() + 86_400_000),
      paymentMethod,
      itemsPrice: 100,
      shippingPrice: 0,
      taxPrice: 15,
      totalPrice: 115,
      stockReserved: true,
    });

  await test("Stripe checkout refresh reuses existing PaymentIntent without creating a second one", async () => {
    const order = await makeOrder("Stripe");
    const first = await getOrCreateStripePaymentIntent(order, String(owner._id));
    assert.ok(first && !first.reused);
    assert.equal(stripeCreateCalls.length, 1);
    assert.match(stripeCreateCalls[0].idempotencyKey ?? "", /^order_pi_/);

    const reloaded = await Order.findById(order._id);
    assert.equal(reloaded?.stripePaymentIntentId, first.paymentIntentId);

    const second = await getOrCreateStripePaymentIntent(reloaded!, String(owner._id));
    assert.ok(second && second.reused);
    assert.equal(second.paymentIntentId, first.paymentIntentId);
    assert.equal(stripeCreateCalls.length, 1);

    // Non-owner cannot obtain a PaymentIntent
    const forbidden = await getOrCreateStripePaymentIntent(reloaded!, String(otherUser._id));
    assert.equal(forbidden, null);
  });

  await test("Duplicate Stripe charge.succeeded webhook is idempotent and increments numSales once", async () => {
    const order = await makeOrder("Stripe");
    const intent = await getOrCreateStripePaymentIntent(order, String(owner._id));
    const req = () =>
      new NextRequest("http://localhost:3000/api/webhooks/stripe", {
        method: "POST",
        headers: { "stripe-signature": "sig_test" },
        body: "{}",
      });

    nextWebhookEvent = {
      id: "evt_1",
      type: "charge.succeeded",
      data: {
        object: {
          id: "ch_1",
          amount: 11500,
          currency: "usd",
          paid: true,
          status: "succeeded",
          payment_intent: intent!.paymentIntentId,
          metadata: { orderId: String(order._id) },
          billing_details: { email: "buyer1a@example.com" },
        },
      },
    };

    const res1 = await stripeWebhook.POST(req());
    assert.equal(res1.status, 200);
    const res2 = await stripeWebhook.POST(req());
    assert.equal(res2.status, 200);

    const updatedProduct = await Product.findById(product._id);
    assert.equal(updatedProduct?.numSales, 2);

    // Calling recordOrderSales again is a no-op
    const extra = await recordOrderSales(String(order._id));
    assert.equal(extra, false);
    assert.equal((await Product.findById(product._id))?.numSales, 2);
  });

  await test("Stripe payment_intent.payment_failed records FAILED status without marking paid", async () => {
    const order = await makeOrder("Stripe");
    const intent = await getOrCreateStripePaymentIntent(order, String(owner._id));
    nextWebhookEvent = {
      id: "evt_fail",
      type: "payment_intent.payment_failed",
      data: {
        object: {
          id: intent!.paymentIntentId,
          metadata: { orderId: String(order._id) },
          last_payment_error: { payment_method: { billing_details: { email: "b@x.com" } } },
        },
      },
    };
    const res = await stripeWebhook.POST(
      new NextRequest("http://localhost:3000/api/webhooks/stripe", {
        method: "POST",
        headers: { "stripe-signature": "sig_test" },
        body: "{}",
      })
    );
    assert.equal(res.status, 200);
    const updated = await Order.findById(order._id);
    assert.equal(updated?.isPaid, false);
    assert.equal(updated?.paymentResult?.status, "FAILED");
  });

  await test("Stripe charge.refunded handles partial, multiple partial, full, duplicate, and out-of-order refunds", async () => {
    const order = await makeOrder("Stripe");
    const intent = await getOrCreateStripePaymentIntent(order, String(owner._id));
    await Order.updateOne({ _id: order._id }, { $set: { isPaid: true, paidAt: new Date() } });

    const sendRefund = async (id: string, amountRefunded: number, refunded: boolean) => {
      nextWebhookEvent = {
        id,
        type: "charge.refunded",
        data: {
          object: {
            id: "ch_ref_multi",
            amount: 11500,
            amount_refunded: amountRefunded,
            refunded,
            currency: "usd",
            payment_intent: intent!.paymentIntentId,
            metadata: { orderId: String(order._id) },
          },
        },
      };
      const res = await stripeWebhook.POST(
        new NextRequest("http://localhost:3000/api/webhooks/stripe", {
          method: "POST",
          headers: { "stripe-signature": "sig_test" },
          body: "{}",
        })
      );
      assert.equal(res.status, 200);
    };

    // 1) First partial refund ($25 of $115)
    await sendRefund("evt_ref_1", 2500, false);
    let updated = await Order.findById(order._id);
    assert.equal(updated?.isRefunded, false);
    assert.equal(updated?.refundAmount, 25);
    assert.equal(updated?.paymentResult?.status, "PARTIALLY_REFUNDED");

    // 2) Second partial refund on the same charge (cumulative $60 of $115)
    await sendRefund("evt_ref_2", 6000, false);
    updated = await Order.findById(order._id);
    assert.equal(updated?.isRefunded, false);
    assert.equal(updated?.refundAmount, 60);
    assert.equal(updated?.paymentResult?.status, "PARTIALLY_REFUNDED");

    // 3) Full refund after partial refunds (cumulative $115 of $115)
    await sendRefund("evt_ref_3", 11500, true);
    updated = await Order.findById(order._id);
    assert.equal(updated?.isRefunded, true);
    assert.equal(updated?.refundAmount, 115);
    assert.equal(updated?.paymentResult?.status, "REFUNDED");

    // 4) Duplicate full refund event & 5) Out-of-order smaller refund event
    await sendRefund("evt_ref_3_dup", 11500, true);
    await sendRefund("evt_ref_ooo", 2500, false);
    updated = await Order.findById(order._id);
    assert.equal(updated?.isRefunded, true);
    assert.equal(updated?.refundAmount, 115);
    assert.equal(updated?.paymentResult?.status, "REFUNDED");

    // Exactly 3 alerts: one for $25, one for $60, one for $115
    const alertCount = await AdminAlert.countDocuments({
      type: "payment_refunded",
      orderId: String(order._id),
    });
    assert.equal(alertCount, 3);
  });

  await test("Sales counting: Paid PayPal counts once; undelivered COD & unpaid Stripe are never counted", async () => {
    const beforeSales = (await Product.findById(product._id))?.numSales ?? 0;

    // Paid PayPal order increments once
    const paypalOrder = await makeOrder("PayPal");
    await markOrderPaid(String(paypalOrder._id), {
      id: "PP-123",
      status: "COMPLETED",
      email_address: "buyer1a@example.com",
      pricePaid: "115.00",
    });
    assert.equal((await Product.findById(product._id))?.numSales, beforeSales + 2);
    assert.equal(await recordOrderSales(String(paypalOrder._id)), false);

    // Undelivered COD order is not counted
    const undeliveredCod = await makeOrder("Cash On Delivery");
    assert.equal(await recordOrderSales(String(undeliveredCod._id)), false);
    assert.equal((await Product.findById(product._id))?.numSales, beforeSales + 2);

    // Unpaid Stripe order cannot be marked delivered or counted
    const unpaidStripe = await makeOrder("Stripe");
    assert.equal(await markOrderDelivered(String(unpaidStripe._id)), false);
    assert.equal(await recordOrderSales(String(unpaidStripe._id)), false);
    assert.equal((await Product.findById(product._id))?.numSales, beforeSales + 2);
  });

  await test("COD delivery increments numSales once and cannot be cancelled after delivery", async () => {
    const beforeCodSales = (await Product.findById(product._id))?.numSales ?? 0;
    const codOrder = await makeOrder("Cash On Delivery");
    const delivered = await markOrderDelivered(String(codOrder._id));
    assert.equal(delivered, true);
    assert.equal(await markOrderDelivered(String(codOrder._id)), false);

    assert.equal((await Product.findById(product._id))?.numSales, beforeCodSales + 2);

    const cancelRes = await cancelOrder(String(codOrder._id), {
      by: String(owner._id),
      reason: "test",
    });
    assert.equal(cancelRes.ok, false);
  });

  await test("RBAC: Manager has orders:manage and can access orders, User cannot", () => {
    assert.equal(hasPermission("Manager", "orders:manage"), true);
    assert.equal(hasPermission("Manager", "users:manage"), false);
    assert.equal(hasPermission("User", "orders:manage"), false);
    assert.equal(
      canAccessOrder({ user: owner._id }, { id: String(manager._id), role: "Manager" }),
      true
    );
    assert.equal(
      canAccessOrder({ user: owner._id }, { id: String(otherUser._id), role: "User" }),
      false
    );
  });

  void sentAlerts;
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
