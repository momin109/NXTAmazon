import Order from "@/lib/db/models/order.model";
import { BatchOptions, releaseOrderStock } from "@/lib/inventory";
import { recordOrderSales } from "@/lib/order-payment";

/**
 * CANCELLATION + CASH ON DELIVERY POLICY (full text in docs/OPERATIONS.md)
 *
 *  - A COD order reserves stock immediately (that is what prevents overselling).
 *  - It must be CONFIRMED by staff within COD_AUTO_CANCEL_HOURS (default 48h). A COD order that is still
 *    unconfirmed after that is auto-cancelled and its stock released, so fake or abandoned orders cannot
 *    hold inventory hostage.
 *  - A customer may cancel their own order while it is unpaid and (for COD) unconfirmed. Once a COD order is
 *    confirmed, or any order is paid or delivered, only staff can cancel it.
 *  - Cancelling a PAID order is staff-only and explicit (allowPaid): money must be refunded in the
 *    provider's dashboard. Delivered orders can never be cancelled.
 *  - Cancelling releases the stock (crash-safe, exactly once). A cancelled order can no longer be paid; if a
 *    payment still arrives for it, an admin alert is raised so it gets refunded.
 */
export const COD_METHOD = "Cash On Delivery";
export const COD_AUTO_CANCEL_HOURS = Number(process.env.COD_AUTO_CANCEL_HOURS || 48);

export type CancelResult =
  | { ok: true; stockReleased: boolean }
  | { ok: false; reason: string };

export async function cancelOrder(
  orderId: string,
  opts: {
    by: string;
    reason: string;
    allowPaid?: boolean; // staff only: the refund must be handled in the provider dashboard
    requireUnconfirmedCod?: boolean; // customer / auto-cancel: never cancel a staff-confirmed COD order
  }
): Promise<CancelResult> {
  const filter: Record<string, unknown> = {
    _id: orderId,
    isCancelled: { $ne: true },
    isDelivered: false,
  };
  if (!opts.allowPaid) filter.isPaid = false;
  if (opts.requireUnconfirmedCod) filter.codConfirmedAt = null;

  // One atomic flip decides who cancels; everything after it is idempotent.
  const order = await Order.findOneAndUpdate(
    filter,
    {
      $set: {
        isCancelled: true,
        cancelledAt: new Date(),
        cancelReason: opts.reason,
        cancelledBy: opts.by,
      },
    },
    { new: true }
  );

  if (!order) {
    const current = await Order.findById(orderId).select(
      "isCancelled isDelivered isPaid codConfirmedAt"
    );
    if (!current) return { ok: false, reason: "Order not found" };
    if (current.isCancelled) return { ok: false, reason: "Order is already cancelled" };
    if (current.isDelivered) return { ok: false, reason: "Delivered orders cannot be cancelled" };
    if (current.isPaid && !opts.allowPaid)
      return { ok: false, reason: "This order has been paid. Please contact support to cancel and refund it." };
    if (current.codConfirmedAt && opts.requireUnconfirmedCod)
      return { ok: false, reason: "This order has already been confirmed. Please contact support to change it." };
    return { ok: false, reason: "Order could not be cancelled" };
  }

  const stockReleased = await releaseOrderStock(String(order._id));
  return { ok: true, stockReleased };
}

/** Staff confirms a COD order: it keeps its stock and is no longer auto-cancelled. */
export async function confirmCodOrder(orderId: string): Promise<boolean> {
  const res = await Order.updateOne(
    {
      _id: orderId,
      paymentMethod: COD_METHOD,
      isCancelled: { $ne: true },
      isDelivered: false,
      codConfirmedAt: null,
    },
    { $set: { codConfirmedAt: new Date() } }
  );
  return res.modifiedCount === 1;
}

/** Cancels COD orders nobody confirmed in time. */
export async function autoCancelUnconfirmedCod(now = new Date(), opts: BatchOptions = {}) {
  const limit = opts.limit ?? 200;
  const cutoff = new Date(now.getTime() - COD_AUTO_CANCEL_HOURS * 3600 * 1000);
  const stale = await Order.find({
    paymentMethod: COD_METHOD,
    isCancelled: { $ne: true },
    isDelivered: false,
    codConfirmedAt: null,
    createdAt: { $lt: cutoff },
  })
    .sort({ createdAt: 1 })
    .select("_id")
    .limit(limit);
  let cancelled = 0;
  let stoppedEarly = false;
  for (const o of stale) {
    if (opts.deadline !== undefined && Date.now() > opts.deadline) {
      stoppedEarly = true;
      break;
    }
    const r = await cancelOrder(String(o._id), {
      by: "system",
      reason: `Auto-cancelled: not confirmed within ${COD_AUTO_CANCEL_HOURS} hours`,
      requireUnconfirmedCod: true,
    });
    if (r.ok) cancelled++;
  }
  return {
    checked: stale.length,
    cancelled,
    more: stoppedEarly || stale.length === limit,
  };
}

/**
 * Marks a non-cancelled eligible order as delivered and records product sales once (idempotent).
 * Non-COD orders must already be paid; COD orders are counted upon delivery.
 */
export async function markOrderDelivered(orderId: string): Promise<boolean> {
  const updated = await Order.findOneAndUpdate(
    {
      _id: orderId,
      isCancelled: { $ne: true },
      isDelivered: false,
      stockIssue: { $ne: true },
      $or: [{ isPaid: true }, { paymentMethod: COD_METHOD }],
    },
    { $set: { isDelivered: true, deliveredAt: new Date() } },
    { new: true }
  );
  if (!updated) return false;
  await recordOrderSales(String(updated._id));
  return true;
}
