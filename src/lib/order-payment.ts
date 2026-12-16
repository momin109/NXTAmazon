import Order from "@/lib/db/models/order.model";
import Product from "@/lib/db/models/product.model";
import { ensureStockForPaidOrder } from "@/lib/inventory";
import { getStripe } from "@/lib/stripe";

/**
 * Does the amount reported by the payment provider equal the order total?
 * Compared in integer cents to avoid floating point errors. Orders are USD only.
 */
export function amountMatchesOrder(
  order: { totalPrice: number },
  paidAmount: number | string | undefined,
  currency: string | undefined
): boolean {
  const paid = Number(paidAmount);
  if (!Number.isFinite(paid) || !currency) return false;
  if (currency.toUpperCase() !== "USD") return false;
  return Math.round(paid * 100) === Math.round(order.totalPrice * 100);
}

const COD_PAYMENT_METHOD = "Cash On Delivery";

/**
 * Increments `Product.numSales` at most once per order using an atomic
 * `salesCounted: false -> true` claim on the order document.
 * Only paid orders (e.g. Stripe/PayPal) or delivered COD orders are eligible.
 */
export async function recordOrderSales(orderId: string): Promise<boolean> {
  const claimed = await Order.findOneAndUpdate(
    {
      _id: orderId,
      salesCounted: { $ne: true },
      isCancelled: { $ne: true },
      $or: [
        { isPaid: true },
        { paymentMethod: COD_PAYMENT_METHOD, isDelivered: true },
      ],
    },
    { $set: { salesCounted: true } },
    { new: true }
  ).select("items");
  if (!claimed) return false;

  const byProduct = new Map<string, number>();
  for (const item of claimed.items) {
    const id = String(item.product);
    byProduct.set(id, (byProduct.get(id) ?? 0) + item.quantity);
  }
  for (const [productId, quantity] of byProduct) {
    await Product.updateOne({ _id: productId }, { $inc: { numSales: quantity } });
  }
  return true;
}

/**
 * Atomically flips an order from unpaid to paid. Returns the updated order, or
 * null when the order does not exist or was already paid (so webhooks / double
 * clicks can never process a payment twice).
 */
export async function markOrderPaid(
  orderId: string,
  paymentResult: {
    id: string;
    status: string;
    email_address: string;
    pricePaid: string;
  }
) {
  const order = await Order.findOneAndUpdate(
    { _id: orderId, isPaid: false, isCancelled: { $ne: true } },
    { $set: { isPaid: true, paidAt: new Date(), paymentResult } },
    { new: true }
  ).populate("user", "email");
  // Normally the stock is already reserved from checkout. If the hold expired while the
  // customer was paying, take it again (or flag the order if it sold out meanwhile).
  if (order) {
    await ensureStockForPaidOrder(order);
    await recordOrderSales(String(order._id));
  }
  return order;
}

const REUSABLE_PI_STATUSES = new Set([
  "requires_payment_method",
  "requires_confirmation",
  "requires_action",
  "processing",
]);

/**
 * Retrieves an existing Stripe PaymentIntent for this order (if still usable and
 * matching the order amount/currency/metadata) or creates one with an idempotency key
 * and persists its ID on the order.
 */
export async function getOrCreateStripePaymentIntent(
  order: {
    _id: unknown;
    user: unknown;
    totalPrice: number;
    paymentMethod: string;
    isPaid: boolean;
    isCancelled?: boolean;
    stripePaymentIntentId?: string;
  },
  userId: string
): Promise<{ clientSecret: string | null; paymentIntentId: string; reused: boolean } | null> {
  const ownerId =
    order.user && typeof order.user === "object" && "_id" in order.user
      ? String((order.user as { _id: unknown })._id)
      : String(order.user);
  if (
    order.paymentMethod !== "Stripe" ||
    order.isPaid ||
    order.isCancelled ||
    ownerId !== userId
  ) {
    return null;
  }

  const stripe = getStripe();
  const orderId = String(order._id);
  const amountInCents = Math.round(order.totalPrice * 100);

  if (order.stripePaymentIntentId) {
    try {
      const existing = await stripe.paymentIntents.retrieve(order.stripePaymentIntentId);
      if (
        REUSABLE_PI_STATUSES.has(existing.status) &&
        existing.metadata?.orderId === orderId &&
        existing.amount === amountInCents &&
        existing.currency?.toLowerCase() === "usd"
      ) {
        return {
          clientSecret: existing.client_secret,
          paymentIntentId: existing.id,
          reused: true,
        };
      }
    } catch {
      // If retrieval fails (e.g. deleted/invalid in Stripe), create a fresh intent below.
    }
  }

  const idempotencyKey = order.stripePaymentIntentId
    ? `order_pi_${orderId}_${amountInCents}_${Date.now()}`
    : `order_pi_${orderId}_${amountInCents}`;

  const created = await stripe.paymentIntents.create(
    {
      amount: amountInCents,
      currency: "USD",
      metadata: { orderId, userId },
    },
    { idempotencyKey }
  );

  await Order.updateOne(
    { _id: orderId, isPaid: false },
    { $set: { stripePaymentIntentId: created.id } }
  );

  return {
    clientSecret: created.client_secret,
    paymentIntentId: created.id,
    reused: false,
  };
}
