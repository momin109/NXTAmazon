import Order from "@/lib/db/models/order.model";
import Product from "@/lib/db/models/product.model";
import { raiseAlert } from "@/lib/alerts";

/**
 * STOCK STRATEGY: reserve at order creation, release on cancel/expiry.
 *
 * RESERVING
 *  - One conditional update per product:
 *      updateOne({ _id, countInStock: { $gte: qty } }, { $inc: { countInStock: -qty } })
 *    MongoDB applies it atomically, so two buyers can never both take the last item and stock never
 *    goes negative. A multi-product order is reserved product by product; if one is short, the ones
 *    already taken are given back. No transaction (so no replica set) is required.
 *
 * RELEASING (cancel, expiry) - built to survive crashes and be retried safely
 *  1. CLAIM: atomically flip the order stockReserved:true -> false and mark stockReleasePending:true.
 *     Only one caller can win this, so concurrent releases are harmless.
 *  2. RESTOCK each product with an idempotency token "<orderId>:<claimTime>" stored on the product in the
 *     SAME atomic update as the $inc. A retried restock sees its token and adds nothing: exactly once,
 *     even after a crash half-way through, and without transactions.
 *  3. FINISH: clear stockReleasePending.
 *  If the process dies after step 1, the order stays "pending" and recoverPendingReleases() (run by the
 *  maintenance job every few minutes) completes it. After repeated failures an admin alert is raised.
 *
 * KNOWN RESIDUAL RISK: a crash in the milliseconds between reserving the 1st and 2nd product of a
 * multi-product order, before the order is saved, leaves those products under-counted (never oversold).
 * It is rare and fails in the safe direction; see docs/OPERATIONS.md for how to spot and correct it.
 */
export const ORDER_RESERVATION_MINUTES = Number(
  process.env.ORDER_RESERVATION_MINUTES || 60
);
export const RELEASE_RECOVERY_AFTER_MINUTES = 5;
const ALERT_AFTER_ATTEMPTS = 5;

export type StockLine = { product: string; quantity: number };

/** Keeps one scheduled run short: at most `limit` items, and stop starting new work after `deadline` (epoch ms). */
export type BatchOptions = { limit?: number; deadline?: number };
const pastDeadline = (o: BatchOptions) => o.deadline !== undefined && Date.now() > o.deadline;

const merge = (items: StockLine[]) => {
  const byProduct = new Map<string, number>();
  for (const { product, quantity } of items) {
    byProduct.set(String(product), (byProduct.get(String(product)) ?? 0) + quantity);
  }
  return byProduct;
};

export async function reserveStock(
  items: StockLine[]
): Promise<{ ok: true } | { ok: false; productId: string }> {
  const taken: [string, number][] = [];
  for (const [productId, quantity] of merge(items)) {
    const res = await Product.updateOne(
      { _id: productId, countInStock: { $gte: quantity } },
      { $inc: { countInStock: -quantity } }
    );
    if (res.modifiedCount !== 1) {
      // compensate what this call already took
      for (const [id, qty] of taken) {
        await Product.updateOne({ _id: id }, { $inc: { countInStock: qty } });
      }
      return { ok: false, productId };
    }
    taken.push([productId, quantity]);
  }
  return { ok: true };
}

/** Plain restock for compensation paths that have no order token (e.g. the order failed to save). */
export async function restoreStock(items: StockLine[]) {
  for (const [productId, quantity] of merge(items)) {
    await Product.updateOne({ _id: productId }, { $inc: { countInStock: quantity } });
  }
}

/** Adds stock back exactly once per token. Returns false when this token was already applied. */
async function restockOnce(productId: string, token: string, quantity: number) {
  const res = await Product.updateOne(
    { _id: productId, restockedOrders: { $ne: token } },
    {
      $inc: { countInStock: quantity },
      $push: { restockedOrders: { $each: [token], $slice: -1000 } },
    }
  );
  return res.modifiedCount === 1;
}

type ReleasingOrder = {
  _id: unknown;
  stockReleasedAt?: Date;
  items: { product: unknown; quantity: number }[];
};

const lines = (order: ReleasingOrder): StockLine[] =>
  order.items.map((i) => ({ product: String(i.product), quantity: i.quantity }));

// Idempotent: safe to call any number of times, from any number of workers.
async function finishRelease(order: ReleasingOrder) {
  if (!order.stockReleasedAt) throw new Error("release has no claim time");
  const token = `${order._id}:${new Date(order.stockReleasedAt).getTime()}`;
  for (const [productId, quantity] of merge(lines(order))) {
    await restockOnce(productId, token, quantity);
  }
  await Order.updateOne(
    { _id: order._id },
    { $set: { stockReleasePending: false } }
  );
}

/**
 * Gives an order's stock back. Returns true when THIS call claimed the release.
 * If finishing fails (crash, DB hiccup) the order stays pending and is recovered later.
 */
export async function releaseOrderStock(orderId: string): Promise<boolean> {
  const claimed = await Order.findOneAndUpdate(
    { _id: orderId, stockReserved: true, stockReleasePending: { $ne: true } },
    {
      $set: {
        stockReserved: false,
        stockReleasePending: true,
        stockReleasedAt: new Date(),
      },
    },
    { new: true }
  );
  if (!claimed) return false; // already released / never reserved / release in progress
  try {
    await finishRelease(claimed);
  } catch (error) {
    await Order.updateOne({ _id: orderId }, { $inc: { stockReleaseAttempts: 1 } });
    console.error(`[inventory] stock release for order ${orderId} not finished; will be retried`, error);
  }
  return true;
}

/** Completes releases that were interrupted. Run by the maintenance job. */
export async function recoverPendingReleases(now = new Date(), opts: BatchOptions = {}) {
  const limit = opts.limit ?? 200;
  const cutoff = new Date(now.getTime() - RELEASE_RECOVERY_AFTER_MINUTES * 60 * 1000);
  const pending = await Order.find({
    stockReleasePending: true,
    stockReleasedAt: { $lt: cutoff },
  })
    .sort({ stockReleasedAt: 1 })
    .limit(limit);
  let recovered = 0;
  let failed = 0;
  let stoppedEarly = false;
  for (const order of pending) {
    if (pastDeadline(opts)) {
      stoppedEarly = true;
      break;
    }
    try {
      await finishRelease(order);
      recovered++;
    } catch (error) {
      failed++;
      const updated = await Order.findOneAndUpdate(
        { _id: order._id },
        { $inc: { stockReleaseAttempts: 1 } },
        { new: true }
      );
      console.error(`[inventory] recovery of order ${order._id} failed`, error);
      if (updated && updated.stockReleaseAttempts >= ALERT_AFTER_ATTEMPTS) {
        await raiseAlert({
          type: "stock_release_stuck",
          orderId: String(order._id),
          message: `Stock release for order ${order._id} failed ${updated.stockReleaseAttempts} times. Product stock may be too low until it is fixed.`,
        });
      }
    }
  }
  return {
    found: pending.length,
    recovered,
    failed,
    more: stoppedEarly || pending.length === limit,
  };
}

/**
 * Called after an order becomes paid. If its reservation had expired in the meantime the stock is taken
 * again; if it is gone, the order is flagged AND an admin alert is raised (refund / backorder needed).
 */
export async function ensureStockForPaidOrder(order: {
  _id: unknown;
  stockReserved?: boolean;
  items: { product: unknown; quantity: number }[];
}) {
  if (order.stockReserved) return { ok: true as const };
  const r = await reserveStock(
    order.items.map((i) => ({ product: String(i.product), quantity: i.quantity }))
  );
  if (r.ok) {
    await Order.updateOne({ _id: order._id }, { $set: { stockReserved: true } });
    return { ok: true as const };
  }
  await Order.updateOne({ _id: order._id }, { $set: { stockIssue: true } });
  await raiseAlert({
    type: "stock_issue",
    orderId: String(order._id),
    message: `Order ${order._id} was PAID but product ${r.productId} is out of stock. The customer has paid for goods you may not be able to ship: arrange a backorder or a refund.`,
    data: { productId: r.productId },
  });
  return { ok: false as const, productId: r.productId };
}

/** Releases reservations of unpaid online-payment orders older than the hold time. */
export async function expireUnpaidReservations(now = new Date(), opts: BatchOptions = {}) {
  const limit = opts.limit ?? 200;
  const cutoff = new Date(now.getTime() - ORDER_RESERVATION_MINUTES * 60 * 1000);
  const stale = await Order.find({
    stockReserved: true,
    isPaid: false,
    isCancelled: { $ne: true },
    paymentMethod: { $in: ["PayPal", "Stripe"] },
    createdAt: { $lt: cutoff },
  })
    .sort({ createdAt: 1 })
    .select("_id")
    .limit(limit);
  let released = 0;
  let stoppedEarly = false;
  for (const o of stale) {
    if (pastDeadline(opts)) {
      stoppedEarly = true;
      break;
    }
    if (await releaseOrderStock(String(o._id))) released++;
  }
  return {
    checked: stale.length,
    released,
    more: stoppedEarly || stale.length === limit,
  };
}
