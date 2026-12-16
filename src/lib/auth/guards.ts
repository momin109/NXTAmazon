import { auth } from "../../../auth";
import { connectToDatabase } from "@/lib/db";
import User from "@/lib/db/models/user.model";
import { hasPermission, normalizeRole, type Permission, type Role } from "@/lib/rbac";

export class AuthError extends Error {
  status: 401 | 403;
  constructor(message: string, status: 401 | 403) {
    super(message);
    this.name = "AuthError";
    this.status = status;
  }
}

export type AuthUser = {
  id: string;
  name: string;
  email: string;
  role: Role;
};

/**
 * Returns the signed-in user using the DATABASE as the source of truth
 * (role / blocked status are never taken from the JWT alone), or null.
 */
export async function getCurrentUser(): Promise<AuthUser | null> {
  const session = await auth();
  const id = session?.user?.id;
  if (!id) return null;

  await connectToDatabase();
  const user = await User.findById(id).select("name email role isBlocked");
  if (!user || user.isBlocked) return null;

  return {
    id: user._id.toString(),
    name: user.name,
    email: user.email,
    role: normalizeRole(user.role),
  };
}

/** Throws AuthError(401) when nobody (or a blocked user) is signed in. */
export async function requireUser(): Promise<AuthUser> {
  const user = await getCurrentUser();
  if (!user) throw new AuthError("You must be signed in", 401);
  return user;
}

/** Throws AuthError(401/403) unless the user holds the permission. */
export async function requirePermission(
  permission: Permission
): Promise<AuthUser> {
  const user = await requireUser();
  if (!hasPermission(user.role, permission)) {
    throw new AuthError("You do not have permission to do this", 403);
  }
  return user;
}

/** Can this user see/act on an order? Owners always; Admin/Manager for any order. */
export function canAccessOrder(
  order: { user: unknown },
  user: Pick<AuthUser, "id" | "role">
): boolean {
  if (hasPermission(user.role, "orders:manage")) return true;
  const owner = order.user as { _id?: unknown } | string | null | undefined;
  const ownerId =
    owner && typeof owner === "object" && "_id" in owner
      ? String(owner._id)
      : String(owner);
  return ownerId === user.id;
}
