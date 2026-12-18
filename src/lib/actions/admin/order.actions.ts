"use server";

import { requirePermission } from "@/lib/auth/guards";
import { connectToDatabase } from "@/lib/db";
import Order from "@/lib/db/models/order.model";
import User from "@/lib/db/models/user.model";
import { COD_METHOD } from "@/lib/order-lifecycle";
import { isObjectId } from "@/lib/utils";
import {
  ADMIN_ORDER_PAYMENT_FILTERS,
  ADMIN_ORDER_SORTS,
  ADMIN_ORDER_STATUS_FILTERS,
  AdminOrdersQuerySchema,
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
