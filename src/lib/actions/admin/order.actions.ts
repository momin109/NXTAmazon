"use server";

import { revalidatePath } from "next/cache";

import { requirePermission } from "@/lib/auth/guards";
import { connectToDatabase } from "@/lib/db";
import AdminAlert from "@/lib/db/models/admin-alert.model";
import Order from "@/lib/db/models/order.model";
import User from "@/lib/db/models/user.model";
import { ensureStockForPaidOrder } from "@/lib/inventory";
import {
  cancelOrder,
  COD_METHOD,
  confirmCodOrder,
  markOrderDelivered,
} from "@/lib/order-lifecycle";
import { isAdminRole } from "@/lib/rbac";
import { formatError, isObjectId } from "@/lib/utils";
import {
  ADMIN_ORDER_PAYMENT_FILTERS,
  ADMIN_ORDER_SORTS,
  ADMIN_ORDER_STATUS_FILTERS,
  AdminCancelOrderSchema,
  AdminOrderIdSchema,
  AdminOrdersQuerySchema,
  AdminResolveStockIssueSchema,
} from "@/lib/validator";

function escapeRegex(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

export type AdminOrderListItem = {
  _id: string;
  customerName: string;
  createdAt: string;
  totalPrice: number;
  paymentMethod: string;
  isPaid: boolean;
  isDelivered: boolean;
  isCancelled: boolean;
  isRefunded: boolean;
  refundAmount?: number;
  paymentStatus?: string;
  codConfirmedAt?: string;
  stockIssue: boolean;
  itemCount: number;
};

export async function getAdminOrders(rawInput?: {
  q?: unknown;
  paymentStatus?: unknown;
  orderStatus?: unknown;
  dateFrom?: unknown;
  dateTo?: unknown;
  sort?: unknown;
  page?: unknown;
  limit?: unknown;
}): Promise<{
  orders: AdminOrderListItem[];
  totalOrders: number;
  totalPages: number;
  page: number;
  limit: number;
  q: string;
  paymentStatus: (typeof ADMIN_ORDER_PAYMENT_FILTERS)[number];
  orderStatus: (typeof ADMIN_ORDER_STATUS_FILTERS)[number];
  dateFrom?: string;
  dateTo?: string;
  sort: (typeof ADMIN_ORDER_SORTS)[number];
}> {
  await requirePermission("orders:manage");
  const parsed = AdminOrdersQuerySchema.parse(rawInput ?? {});

  await connectToDatabase();

  const andConditions: Record<string, unknown>[] = [];

  if (parsed.q) {
    const regex = { $regex: escapeRegex(parsed.q), $options: "i" };
    const matchedUsers = await User.find({
      $or: [{ name: regex }, { email: regex }],
    })
      .select("_id")
      .limit(100);
    const userIds = matchedUsers.map((u) => u._id);

    const searchOr: Record<string, unknown>[] = [];
    if (isObjectId(parsed.q)) {
      searchOr.push({ _id: parsed.q });
    }
    if (userIds.length > 0) {
      searchOr.push({ user: { $in: userIds } });
    }
    if (searchOr.length === 0) {
      return {
        orders: [],
        totalOrders: 0,
        totalPages: 1,
        page: 1,
        limit: parsed.limit,
        q: parsed.q,
        paymentStatus: parsed.paymentStatus,
        orderStatus: parsed.orderStatus,
        dateFrom: parsed.dateFrom,
        dateTo: parsed.dateTo,
        sort: parsed.sort,
      };
    }
    andConditions.push({ $or: searchOr });
  }

  switch (parsed.paymentStatus) {
    case "paid":
      andConditions.push({ isPaid: true });
      break;
    case "unpaid":
      andConditions.push({ isPaid: false });
      break;
    case "refunded":
      andConditions.push({
        $or: [
          { isRefunded: true },
          { refundAmount: { $gt: 0 } },
          { "paymentResult.status": "PARTIALLY_REFUNDED" },
        ],
      });
      break;
    case "failed":
      andConditions.push({
        isPaid: false,
        "paymentResult.status": "FAILED",
      });
      break;
    case "all":
    default:
      break;
  }

  switch (parsed.orderStatus) {
    case "processing":
      andConditions.push({
        isCancelled: { $ne: true },
        isDelivered: false,
      });
      break;
    case "cod-unconfirmed":
      andConditions.push({
        paymentMethod: COD_METHOD,
        isCancelled: { $ne: true },
        isDelivered: false,
        codConfirmedAt: null,
      });
      break;
    case "delivered":
      andConditions.push({
        isDelivered: true,
        isCancelled: { $ne: true },
      });
      break;
    case "cancelled":
      andConditions.push({ isCancelled: true });
      break;
    case "stock-issue":
      andConditions.push({ stockIssue: true });
      break;
    case "all":
    default:
      break;
  }

  if (parsed.dateFrom || parsed.dateTo) {
    const dateRange: Record<string, Date> = {};
    if (parsed.dateFrom) {
      dateRange.$gte = new Date(`${parsed.dateFrom}T00:00:00.000Z`);
    }
    if (parsed.dateTo) {
      dateRange.$lte = new Date(`${parsed.dateTo}T23:59:59.999Z`);
    }
    andConditions.push({ createdAt: dateRange });
  }

  const filter: Record<string, unknown> =
    andConditions.length > 0 ? { $and: andConditions } : {};

  const sortStage: Record<string, 1 | -1> =
    parsed.sort === "oldest"
      ? { createdAt: 1, _id: 1 }
      : parsed.sort === "total-high"
        ? { totalPrice: -1, _id: -1 }
        : parsed.sort === "total-low"
          ? { totalPrice: 1, _id: 1 }
          : { createdAt: -1, _id: -1 };

  const totalOrders = await Order.countDocuments(filter);
  const totalPages = Math.max(1, Math.ceil(totalOrders / parsed.limit));
  const safePage = Math.min(parsed.page, totalPages);

  const docs = await Order.find(filter)
    .sort(sortStage)
    .skip((safePage - 1) * parsed.limit)
    .limit(parsed.limit)
    .populate("user", "name")
    .select(
      "_id user createdAt totalPrice paymentMethod isPaid isDelivered isCancelled isRefunded refundAmount paymentResult.status codConfirmedAt stockIssue items.quantity"
    );

  const orders: AdminOrderListItem[] = docs.map((doc) => {
    const populatedUser = doc.user as unknown as { name?: string } | null;
    return {
      _id: String(doc._id),
      customerName: populatedUser?.name || "Customer",
      createdAt: doc.createdAt ? new Date(doc.createdAt).toISOString() : "",
      totalPrice: doc.totalPrice,
      paymentMethod: doc.paymentMethod,
      isPaid: Boolean(doc.isPaid),
      isDelivered: Boolean(doc.isDelivered),
      isCancelled: Boolean(doc.isCancelled),
      isRefunded: Boolean(doc.isRefunded),
      refundAmount: doc.refundAmount,
      paymentStatus: doc.paymentResult?.status,
      codConfirmedAt: doc.codConfirmedAt
        ? new Date(doc.codConfirmedAt).toISOString()
        : undefined,
      stockIssue: Boolean(doc.stockIssue),
      itemCount: (doc.items ?? []).reduce(
        (sum, item) => sum + (item.quantity || 0),
        0
      ),
    };
  });

  return {
    orders,
    totalOrders,
    totalPages,
    page: safePage,
    limit: parsed.limit,
    q: parsed.q,
    paymentStatus: parsed.paymentStatus,
    orderStatus: parsed.orderStatus,
    dateFrom: parsed.dateFrom,
    dateTo: parsed.dateTo,
    sort: parsed.sort,
  };
}

export type AdminOrderDetail = {
  _id: string;
  createdAt: string;
  expectedDeliveryDate: string;
  customer: {
    name: string;
    email: string;
  };
  shippingAddress: {
    fullName: string;
    street: string;
    city: string;
    province: string;
    postalCode: string;
    country: string;
    phone: string;
  };
  items: {
    product: string;
    name: string;
    slug: string;
    image: string;
    price: number;
    quantity: number;
    size?: string;
    color?: string;
  }[];
  itemsPrice: number;
  shippingPrice: number;
  taxPrice: number;
  totalPrice: number;
  paymentMethod: string;
  paymentStatus?: string;
  isPaid: boolean;
  paidAt?: string;
  isDelivered: boolean;
  deliveredAt?: string;
  isCancelled: boolean;
  cancelledAt?: string;
  cancelReason?: string;
  cancelledBy?: string;
  codConfirmedAt?: string;
  isRefunded: boolean;
  refundedAt?: string;
  refundAmount?: number;
  stockReserved: boolean;
  stockReleasedAt?: string;
  stockReleasePending: boolean;
  stockIssue: boolean;
};

function revalidateOrderPaths(orderId: string) {
  revalidatePath("/admin/orders");
  revalidatePath(`/admin/orders/${orderId}`);
  revalidatePath("/admin/overview");
  revalidatePath("/admin/alerts");
  revalidatePath("/account/orders");
  revalidatePath(`/account/orders/${orderId}`);
}

export async function getAdminOrderById(
  orderId: string
): Promise<AdminOrderDetail | null> {
  await requirePermission("orders:manage");
  if (!isObjectId(orderId)) return null;

  await connectToDatabase();
  const doc = await Order.findById(orderId)
    .populate("user", "name email")
    .select(
      "_id user createdAt expectedDeliveryDate shippingAddress items itemsPrice shippingPrice taxPrice totalPrice paymentMethod paymentResult.status isPaid paidAt isDelivered deliveredAt isCancelled cancelledAt cancelReason cancelledBy codConfirmedAt isRefunded refundedAt refundAmount stockReserved stockReleasedAt stockReleasePending stockIssue"
    );

  if (!doc) return null;

  const populatedUser = doc.user as unknown as {
    name?: string;
    email?: string;
  } | null;

  return {
    _id: String(doc._id),
    createdAt: doc.createdAt ? new Date(doc.createdAt).toISOString() : "",
    expectedDeliveryDate: doc.expectedDeliveryDate
      ? new Date(doc.expectedDeliveryDate).toISOString()
      : "",
    customer: {
      name: populatedUser?.name || "Customer",
      email: populatedUser?.email || "",
    },
    shippingAddress: {
      fullName: doc.shippingAddress.fullName,
      street: doc.shippingAddress.street,
      city: doc.shippingAddress.city,
      province: doc.shippingAddress.province,
      postalCode: doc.shippingAddress.postalCode,
      country: doc.shippingAddress.country,
      phone: doc.shippingAddress.phone,
    },
    items: (doc.items ?? []).map((item) => ({
      product: String(item.product),
      name: item.name,
      slug: item.slug,
      image: item.image,
      price: item.price,
      quantity: item.quantity,
      size: item.size,
      color: item.color,
    })),
    itemsPrice: doc.itemsPrice,
    shippingPrice: doc.shippingPrice,
    taxPrice: doc.taxPrice,
    totalPrice: doc.totalPrice,
    paymentMethod: doc.paymentMethod,
    paymentStatus: doc.paymentResult?.status,
    isPaid: Boolean(doc.isPaid),
    paidAt: doc.paidAt ? new Date(doc.paidAt).toISOString() : undefined,
    isDelivered: Boolean(doc.isDelivered),
    deliveredAt: doc.deliveredAt
      ? new Date(doc.deliveredAt).toISOString()
      : undefined,
    isCancelled: Boolean(doc.isCancelled),
    cancelledAt: doc.cancelledAt
      ? new Date(doc.cancelledAt).toISOString()
      : undefined,
    cancelReason: doc.cancelReason,
    cancelledBy: doc.cancelledBy,
    codConfirmedAt: doc.codConfirmedAt
      ? new Date(doc.codConfirmedAt).toISOString()
      : undefined,
    isRefunded: Boolean(doc.isRefunded),
    refundedAt: doc.refundedAt
      ? new Date(doc.refundedAt).toISOString()
      : undefined,
    refundAmount: doc.refundAmount,
    stockReserved: Boolean(doc.stockReserved),
    stockReleasedAt: doc.stockReleasedAt
      ? new Date(doc.stockReleasedAt).toISOString()
      : undefined,
    stockReleasePending: Boolean(doc.stockReleasePending),
    stockIssue: Boolean(doc.stockIssue),
  };
}

export async function confirmAdminCodOrder(orderId: string): Promise<{
  success: boolean;
  message: string;
}> {
  try {
    await requirePermission("orders:manage");
    const parsed = AdminOrderIdSchema.parse({ orderId });

    await connectToDatabase();
    const ok = await confirmCodOrder(parsed.orderId);
    if (!ok) {
      return {
        success: false,
        message:
          "Order is not eligible for COD confirmation (already confirmed, cancelled, delivered, or not COD).",
      };
    }

    revalidateOrderPaths(parsed.orderId);
    return { success: true, message: "COD order confirmed" };
  } catch (error) {
    return { success: false, message: formatError(error) };
  }
}

export async function markAdminOrderDelivered(orderId: string): Promise<{
  success: boolean;
  message: string;
}> {
  try {
    await requirePermission("orders:manage");
    const parsed = AdminOrderIdSchema.parse({ orderId });

    await connectToDatabase();
    const ok = await markOrderDelivered(parsed.orderId);
    if (!ok) {
      return {
        success: false,
        message:
          "Order cannot be marked delivered (must not be cancelled or already delivered, and non-COD orders must be paid).",
      };
    }

    revalidateOrderPaths(parsed.orderId);
    return { success: true, message: "Order marked as delivered" };
  } catch (error) {
    return { success: false, message: formatError(error) };
  }
}

export async function cancelAdminOrder(rawInput: {
  orderId: string;
  reason: string;
  confirmPaidCancel?: boolean;
}): Promise<{
  success: boolean;
  message: string;
  stockReleased?: boolean;
}> {
  try {
    const staffUser = await requirePermission("orders:manage");
    const parsed = AdminCancelOrderSchema.parse(rawInput);

    await connectToDatabase();
    const existing = await Order.findById(parsed.orderId).select(
      "isPaid isCancelled isDelivered"
    );
    if (!existing) {
      return { success: false, message: "Order not found" };
    }
    if (existing.isPaid && !isAdminRole(staffUser.role)) {
      return {
        success: false,
        message: "Only an Admin can cancel a paid order",
      };
    }
    if (existing.isPaid && parsed.confirmPaidCancel !== true) {
      return {
        success: false,
        message:
          "Cancelling a paid order requires explicit confirmation (refund must be issued separately in Stripe/PayPal).",
      };
    }

    const result = await cancelOrder(parsed.orderId, {
      by: staffUser.email || staffUser.id,
      reason: parsed.reason,
      allowPaid: existing.isPaid,
    });
    if (!result.ok) {
      return { success: false, message: result.reason };
    }

    revalidateOrderPaths(parsed.orderId);
    return {
      success: true,
      message: existing.isPaid
        ? "Paid order cancelled and stock released. Remember to issue the refund in Stripe/PayPal."
        : "Order cancelled and stock released.",
      stockReleased: result.stockReleased,
    };
  } catch (error) {
    return { success: false, message: formatError(error) };
  }
}

export async function resolveAdminOrderStockIssue(rawInput: {
  orderId: string;
  note: string;
  cancelOrder?: boolean;
}): Promise<{
  success: boolean;
  message: string;
}> {
  try {
    const adminUser = await requirePermission("alerts:manage");
    const parsed = AdminResolveStockIssueSchema.parse(rawInput);

    await connectToDatabase();
    const order = await Order.findById(parsed.orderId).select(
      "_id stockIssue stockReserved isCancelled isDelivered isPaid items"
    );
    if (!order) {
      return { success: false, message: "Order not found" };
    }
    if (!order.stockIssue) {
      return { success: false, message: "This order has no open stock issue" };
    }

    if (parsed.cancelOrder) {
      const cancelRes = await cancelOrder(parsed.orderId, {
        by: adminUser.email || adminUser.id,
        reason: `Stock issue: ${parsed.note}`,
        allowPaid: true,
      });
      if (!cancelRes.ok) {
        return { success: false, message: cancelRes.reason };
      }
    } else if (!order.isCancelled && !order.stockReserved) {
      // Verify inventory is actually available and reserve it before clearing stockIssue.
      const reserved = await ensureStockForPaidOrder(order);
      if (!reserved.ok) {
        return {
          success: false,
          message:
            "Stock is still unavailable for this order. Replenish product stock first or cancel the order.",
        };
      }
    }

    await Order.updateOne(
      { _id: parsed.orderId, stockIssue: true },
      { $set: { stockIssue: false } }
    );
    await AdminAlert.updateMany(
      { orderId: parsed.orderId, type: "stock_issue", status: "open" },
      {
        $set: {
          status: "resolved",
          resolvedAt: new Date(),
          resolvedBy: adminUser.email || adminUser.id,
          resolvedNote: parsed.note,
        },
      }
    );

    revalidateOrderPaths(parsed.orderId);
    return {
      success: true,
      message: parsed.cancelOrder
        ? "Stock issue resolved and order cancelled."
        : "Stock reserved and stock issue resolved.",
    };
  } catch (error) {
    return { success: false, message: formatError(error) };
  }
}
