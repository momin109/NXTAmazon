"use server";

import { revalidatePath } from "next/cache";

import { resolveAlert } from "@/lib/alerts";
import { requirePermission } from "@/lib/auth/guards";
import { connectToDatabase } from "@/lib/db";
import AdminAlert from "@/lib/db/models/admin-alert.model";
import Order from "@/lib/db/models/order.model";
import Product from "@/lib/db/models/product.model";
import User from "@/lib/db/models/user.model";
import { COD_METHOD } from "@/lib/order-lifecycle";
import { hasPermission } from "@/lib/rbac";
import { formatError, round2 } from "@/lib/utils";
import {
  ADMIN_ALERT_STATUS_FILTERS,
  AdminAlertsQuerySchema,
  ResolveAlertInputSchema,
} from "@/lib/validator";

const LOW_STOCK_THRESHOLD = 5;

export type AdminRecentOrder = {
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
  stockIssue: boolean;
};

export type AdminAlertSummary = {
  _id: string;
  type: string;
  severity: "critical" | "warning";
  status: "open" | "resolved";
  orderId?: string;
  message: string;
  createdAt: string;
  resolvedAt?: string;
  resolvedBy?: string;
  resolvedNote?: string;
};

export type AdminDashboardStats = {
  totalProducts: number;
  publishedProducts: number;
  lowStockProducts: number;
  totalCustomers: number;
  totalOrders: number;
  pendingOrders: number;
  verifiedNetRevenue: number;
  openAlertsCount: number;
  recentOrders: AdminRecentOrder[];
  recentOpenAlerts: AdminAlertSummary[];
};

export async function getAdminDashboardStats(): Promise<AdminDashboardStats> {
  const user = await requirePermission("dashboard:view");
  const canViewAlerts = hasPermission(user.role, "alerts:view");
  await connectToDatabase();

  const [
    totalProducts,
    publishedProducts,
    lowStockProducts,
    totalCustomers,
    totalOrders,
    pendingOrders,
    revenueAgg,
    recentOrderDocs,
    openAlertsCount,
    recentAlertDocs,
  ] = await Promise.all([
    Product.countDocuments({}),
    Product.countDocuments({ isPublished: true }),
    Product.countDocuments({ countInStock: { $lte: LOW_STOCK_THRESHOLD } }),
    User.countDocuments({ role: "User" }),
    Order.countDocuments({}),
    Order.countDocuments({
      isCancelled: { $ne: true },
      isDelivered: false,
    }),
    Order.aggregate<{ netRevenue: number }>([
      {
        $match: {
          isCancelled: { $ne: true },
          $or: [
            { isPaid: true },
            { paymentMethod: COD_METHOD, isDelivered: true },
          ],
        },
      },
      {
        $group: {
          _id: null,
          netRevenue: {
            $sum: {
              $max: [
                0,
                {
                  $subtract: [
                    "$totalPrice",
                    { $ifNull: ["$refundAmount", 0] },
                  ],
                },
              ],
            },
          },
        },
      },
    ]),
    Order.find({})
      .sort({ createdAt: -1 })
      .limit(10)
      .populate("user", "name")
      .select(
        "_id user createdAt totalPrice paymentMethod isPaid isDelivered isCancelled isRefunded refundAmount stockIssue"
      ),
    canViewAlerts ? AdminAlert.countDocuments({ status: "open" }) : Promise.resolve(0),
    canViewAlerts
      ? AdminAlert.find({ status: "open" })
          .sort({ createdAt: -1 })
          .limit(5)
          .select("_id type severity status orderId message createdAt")
      : Promise.resolve([]),
  ]);

  const recentOrders: AdminRecentOrder[] = recentOrderDocs.map((doc) => {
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
      stockIssue: Boolean(doc.stockIssue),
    };
  });

  const recentOpenAlerts: AdminAlertSummary[] = recentAlertDocs.map((a) => ({
    _id: String(a._id),
    type: a.type,
    severity: a.severity,
    status: a.status,
    orderId: a.orderId,
    message: a.message,
    createdAt: a.createdAt ? new Date(a.createdAt).toISOString() : "",
  }));

  return {
    totalProducts,
    publishedProducts,
    lowStockProducts,
    totalCustomers,
    totalOrders,
    pendingOrders,
    verifiedNetRevenue: round2(revenueAgg[0]?.netRevenue ?? 0),
    openAlertsCount,
    recentOrders,
    recentOpenAlerts,
  };
}

export async function getAdminAlerts(rawInput?: {
  page?: unknown;
  limit?: unknown;
  status?: unknown;
}): Promise<{
  alerts: AdminAlertSummary[];
  page: number;
  limit: number;
  totalAlerts: number;
  totalPages: number;
  status: (typeof ADMIN_ALERT_STATUS_FILTERS)[number];
}> {
  await requirePermission("alerts:view");
  const parsed = AdminAlertsQuerySchema.parse(rawInput ?? {});

  const filter: Record<string, unknown> = {};
  if (parsed.status !== "all") {
    filter.status = parsed.status;
  }

  await connectToDatabase();
  const totalAlerts = await AdminAlert.countDocuments(filter);
  const totalPages = Math.max(1, Math.ceil(totalAlerts / parsed.limit));
  const safePage = Math.min(parsed.page, totalPages);

  const docs = await AdminAlert.find(filter)
    .sort({ createdAt: -1 })
    .skip((safePage - 1) * parsed.limit)
    .limit(parsed.limit)
    .select(
      "_id type severity status orderId message createdAt resolvedAt resolvedBy resolvedNote"
    );

  const alerts: AdminAlertSummary[] = docs.map((a) => ({
    _id: String(a._id),
    type: a.type,
    severity: a.severity,
    status: a.status,
    orderId: a.orderId,
    message: a.message,
    createdAt: a.createdAt ? new Date(a.createdAt).toISOString() : "",
    resolvedAt: a.resolvedAt ? new Date(a.resolvedAt).toISOString() : undefined,
    resolvedBy: a.resolvedBy,
    resolvedNote: a.resolvedNote,
  }));

  return {
    alerts,
    page: safePage,
    limit: parsed.limit,
    totalAlerts,
    totalPages,
    status: parsed.status,
  };
}

export async function resolveAdminAlert(input: {
  alertId: string;
  note: string;
}): Promise<{ success: boolean; message: string }> {
  try {
    const adminUser = await requirePermission("alerts:manage");
    const parsed = ResolveAlertInputSchema.parse(input);
    const resolved = await resolveAlert(
      parsed.alertId,
      parsed.note,
      adminUser.email || adminUser.id
    );
    if (!resolved) {
      return {
        success: false,
        message: "Alert not found or already resolved",
      };
    }

    revalidatePath("/admin/alerts");
    revalidatePath("/admin/overview");
    return { success: true, message: "Alert resolved" };
  } catch (error) {
    return { success: false, message: formatError(error) };
  }
}
