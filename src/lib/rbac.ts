// Role-based access control definitions.
// This file must stay free of server-only imports (DB, next/headers, ...)
// because it is also used by the edge middleware.

export const ROLES = ["Admin", "Manager", "User"] as const;
export type Role = (typeof ROLES)[number];
export const DEFAULT_ROLE: Role = "User";

/** Maps any legacy / malformed role string ("admin", "user", undefined...) to a valid Role. */
export function normalizeRole(role: unknown): Role {
  if (typeof role !== "string") return DEFAULT_ROLE;
  const match = ROLES.find((r) => r.toLowerCase() === role.trim().toLowerCase());
  return match ?? DEFAULT_ROLE;
}

/**
 * Permission map. Server actions / API routes must check these on the server;
 * UI hiding is only a convenience.
 */
export const PERMISSIONS = {
  "admin:access": ["Admin", "Manager"],
  "dashboard:view": ["Admin", "Manager"],
  "products:manage": ["Admin", "Manager"],
  "orders:manage": ["Admin", "Manager"],
  "alerts:view": ["Admin", "Manager"],
  "alerts:manage": ["Admin"],
  "categories:view": ["Admin", "Manager"],
  "categories:manage": ["Admin"],
  "reports:view": ["Admin"],
  "users:view": ["Admin"],
  "users:manage": ["Admin"],
  "settings:manage": ["Admin"],
} as const satisfies Record<string, readonly Role[]>;

export type Permission = keyof typeof PERMISSIONS;

export function hasPermission(role: unknown, permission: Permission): boolean {
  const allowed: readonly Role[] = PERMISSIONS[permission];
  return allowed.includes(normalizeRole(role));
}

export const canAccessAdmin = (role: unknown) =>
  hasPermission(role, "admin:access");
export const isAdminRole = (role: unknown) => normalizeRole(role) === "Admin";
