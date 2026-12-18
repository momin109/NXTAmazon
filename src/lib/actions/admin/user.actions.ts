"use server";

import { revalidatePath } from "next/cache";
import mongoose from "mongoose";

import { requirePermission } from "@/lib/auth/guards";
import { connectToDatabase } from "@/lib/db";
import Order from "@/lib/db/models/order.model";
import User from "@/lib/db/models/user.model";
import { withJobLock } from "@/lib/job-lock";
import { COD_METHOD } from "@/lib/order-lifecycle";
import { normalizeRole, type Role } from "@/lib/rbac";
import { formatError, isObjectId, round2 } from "@/lib/utils";
import {
  ADMIN_USER_ROLE_FILTERS,
  ADMIN_USER_SORTS,
  ADMIN_USER_STATUS_FILTERS,
  AdminToggleBlockUserSchema,
  AdminUpdateUserRoleSchema,
  AdminUsersQuerySchema,
} from "@/lib/validator";

function escapeRegex(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

const ADMIN_GOVERNANCE_LOCK = "admin-user-governance";
const ADMIN_GOVERNANCE_LEASE_MS = 10_000;
const ADMIN_GOVERNANCE_MAX_WAIT_ATTEMPTS = 25;

async function withAdminGovernanceLock(
  fn: () => Promise<{ success: boolean; message: string }>
): Promise<{ success: boolean; message: string }> {
  for (let attempt = 0; attempt < ADMIN_GOVERNANCE_MAX_WAIT_ATTEMPTS; attempt++) {
    const locked = await withJobLock(
      ADMIN_GOVERNANCE_LOCK,
      ADMIN_GOVERNANCE_LEASE_MS,
      fn
    );
    if (locked.acquired) return locked.result;
    await new Promise((resolve) =>
      setTimeout(resolve, 20 + Math.floor(Math.random() * 25))
    );
  }
  return {
    success: false,
    message: "Another admin account update is in progress. Please try again.",
  };
}

export type AdminCustomerListItem = {
  _id: string;
  name: string;
  email: string;
  role: Role;
  isBlocked: boolean;
  createdAt: string;
  orderCount: number;
};

export type AdminCustomerRecentOrder = {
  _id: string;
  createdAt: string;
  totalPrice: number;
  isPaid: boolean;
  isDelivered: boolean;
  isCancelled: boolean;
  isRefunded: boolean;
};

export type AdminCustomerDetail = {
  _id: string;
  name: string;
  email: string;
  role: Role;
  isBlocked: boolean;
  createdAt: string;
  savedAddressCount: number;
  totalOrders: number;
  totalSpent: number;
  recentOrders: AdminCustomerRecentOrder[];
};

export async function getAdminUsers(rawInput?: {
  q?: unknown;
  role?: unknown;
  status?: unknown;
  sort?: unknown;
  page?: unknown;
  limit?: unknown;
}): Promise<{
  users: AdminCustomerListItem[];
  totalUsers: number;
  totalPages: number;
  page: number;
  limit: number;
  q: string;
  role: (typeof ADMIN_USER_ROLE_FILTERS)[number];
  status: (typeof ADMIN_USER_STATUS_FILTERS)[number];
  sort: (typeof ADMIN_USER_SORTS)[number];
}> {
  await requirePermission("users:view");
  const parsed = AdminUsersQuerySchema.parse(rawInput ?? {});

  const filter: Record<string, unknown> = {};
  if (parsed.q) {
    const regex = { $regex: escapeRegex(parsed.q), $options: "i" };
    filter.$or = [{ name: regex }, { email: regex }];
  }
  if (parsed.role !== "all") {
    filter.role = parsed.role;
  }
  if (parsed.status === "active") {
    filter.isBlocked = { $ne: true };
  } else if (parsed.status === "blocked") {
    filter.isBlocked = true;
  }

  const sortStage: Record<string, 1 | -1> =
    parsed.sort === "oldest"
      ? { createdAt: 1, _id: 1 }
      : { createdAt: -1, _id: -1 };

  await connectToDatabase();
  const totalUsers = await User.countDocuments(filter);
  const totalPages = Math.max(1, Math.ceil(totalUsers / parsed.limit));
  const safePage = Math.min(parsed.page, totalPages);

  const docs = await User.find(filter)
    .sort(sortStage)
    .skip((safePage - 1) * parsed.limit)
    .limit(parsed.limit)
    .select("_id name email role isBlocked createdAt");

  const userIds = docs.map((d) => new mongoose.Types.ObjectId(String(d._id)));
  const counts =
    userIds.length > 0
      ? await Order.aggregate<{ _id: mongoose.Types.ObjectId; count: number }>([
          { $match: { user: { $in: userIds } } },
          { $group: { _id: "$user", count: { $sum: 1 } } },
        ])
      : [];

  const countByUser = new Map(counts.map((c) => [String(c._id), c.count]));

  const users: AdminCustomerListItem[] = docs.map((u) => ({
    _id: String(u._id),
    name: u.name,
    email: u.email,
    role: normalizeRole(u.role),
    isBlocked: Boolean(u.isBlocked),
    createdAt: u.createdAt ? new Date(u.createdAt).toISOString() : "",
    orderCount: countByUser.get(String(u._id)) ?? 0,
  }));

  return {
    users,
    totalUsers,
    totalPages,
    page: safePage,
    limit: parsed.limit,
    q: parsed.q,
    role: parsed.role,
    status: parsed.status,
    sort: parsed.sort,
  };
}

export async function getAdminUserById(
  userId: string
): Promise<AdminCustomerDetail | null> {
  await requirePermission("users:view");
  if (!isObjectId(userId)) return null;

  await connectToDatabase();
  const doc = await User.findById(userId).select(
    "_id name email role isBlocked createdAt addresses"
  );
  if (!doc) return null;

  const userObjectId = new mongoose.Types.ObjectId(userId);
  const [totalOrders, spendAgg, recentOrderDocs] = await Promise.all([
    Order.countDocuments({ user: userObjectId }),
    Order.aggregate<{ totalSpent: number }>([
      {
        $match: {
          user: userObjectId,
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
          totalSpent: {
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
    Order.find({ user: userObjectId })
      .sort({ createdAt: -1, _id: -1 })
      .limit(10)
      .select("_id createdAt totalPrice isPaid isDelivered isCancelled isRefunded"),
  ]);

  return {
    _id: String(doc._id),
    name: doc.name,
    email: doc.email,
    role: normalizeRole(doc.role),
    isBlocked: Boolean(doc.isBlocked),
    createdAt: doc.createdAt ? new Date(doc.createdAt).toISOString() : "",
    savedAddressCount: Array.isArray(doc.addresses) ? doc.addresses.length : 0,
    totalOrders,
    totalSpent: round2(spendAgg[0]?.totalSpent ?? 0),
    recentOrders: recentOrderDocs.map((o) => ({
      _id: String(o._id),
      createdAt: o.createdAt ? new Date(o.createdAt).toISOString() : "",
      totalPrice: o.totalPrice,
      isPaid: Boolean(o.isPaid),
      isDelivered: Boolean(o.isDelivered),
      isCancelled: Boolean(o.isCancelled),
      isRefunded: Boolean(o.isRefunded),
    })),
  };
}

export async function setAdminUserBlocked(rawInput: {
  userId: string;
  isBlocked: boolean;
}): Promise<{ success: boolean; message: string }> {
  try {
    const adminUser = await requirePermission("users:manage");
    const parsed = AdminToggleBlockUserSchema.parse(rawInput);

    const normalizedTargetId = parsed.userId.trim().toLowerCase();
    const normalizedAdminId = adminUser.id.trim().toLowerCase();
    if (normalizedTargetId === normalizedAdminId) {
      return {
        success: false,
        message: "You cannot block or unblock your own account",
      };
    }

    await connectToDatabase();

    const outcome = await withAdminGovernanceLock(async () => {
      const target = await User.findById(normalizedTargetId).select(
        "role isBlocked"
      );
      if (!target) {
        return { success: false, message: "User not found" };
      }

      const targetRole = normalizeRole(target.role);
      if (parsed.isBlocked && targetRole === "Admin") {
        const otherActiveAdmins = await User.countDocuments({
          _id: { $ne: normalizedTargetId },
          role: "Admin",
          isBlocked: { $ne: true },
        });
        if (otherActiveAdmins < 1) {
          return {
            success: false,
            message: "Cannot block the last active Admin",
          };
        }
      }

      const updated = await User.findOneAndUpdate(
        { _id: normalizedTargetId, isBlocked: { $ne: parsed.isBlocked } },
        { $set: { isBlocked: parsed.isBlocked } },
        { new: true }
      ).select("role isBlocked");

      if (!updated) {
        return {
          success: false,
          message: parsed.isBlocked
            ? "Account is already blocked"
            : "Account is already active",
        };
      }

      return {
        success: true,
        message: parsed.isBlocked
          ? "Account has been blocked"
          : "Account has been unblocked",
      };
    });

    if (outcome.success) {
      revalidatePath("/admin/customers");
      revalidatePath(`/admin/customers/${normalizedTargetId}`);
      revalidatePath("/admin/overview");
    }

    return outcome;
  } catch (error) {
    return { success: false, message: formatError(error) };
  }
}

export async function updateAdminUserRole(rawInput: {
  userId: string;
  role: "User" | "Manager";
}): Promise<{ success: boolean; message: string }> {
  try {
    const adminUser = await requirePermission("users:manage");
    const parsed = AdminUpdateUserRoleSchema.parse(rawInput);

    const normalizedTargetId = parsed.userId.trim().toLowerCase();
    const normalizedAdminId = adminUser.id.trim().toLowerCase();
    if (normalizedTargetId === normalizedAdminId) {
      return {
        success: false,
        message: "You cannot change your own role",
      };
    }

    await connectToDatabase();

    const outcome = await withAdminGovernanceLock(async () => {
      const target = await User.findById(normalizedTargetId).select(
        "role isBlocked"
      );
      if (!target) {
        return { success: false, message: "User not found" };
      }

      const previousRole = normalizeRole(target.role);
      if (previousRole === parsed.role) {
        return {
          success: false,
          message: `User already has the ${parsed.role} role`,
        };
      }

      if (previousRole === "Admin") {
        const otherActiveAdmins = await User.countDocuments({
          _id: { $ne: normalizedTargetId },
          role: "Admin",
          isBlocked: { $ne: true },
        });
        if (otherActiveAdmins < 1) {
          return {
            success: false,
            message: "Cannot demote the last active Admin",
          };
        }
      }

      const updated = await User.findOneAndUpdate(
        { _id: normalizedTargetId, role: target.role },
        { $set: { role: parsed.role } },
        { new: true }
      ).select("role");

      if (!updated) {
        return {
          success: false,
          message: "User role changed concurrently. Please refresh and try again.",
        };
      }

      return {
        success: true,
        message: `Role updated to ${parsed.role === "User" ? "Customer" : "Manager"}`,
      };
    });

    if (outcome.success) {
      revalidatePath("/admin/customers");
      revalidatePath(`/admin/customers/${normalizedTargetId}`);
      revalidatePath("/admin/overview");
    }

    return outcome;
  } catch (error) {
    return { success: false, message: formatError(error) };
  }
}
