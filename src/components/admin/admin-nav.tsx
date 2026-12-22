"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import {
  AlertTriangle,
  LayoutDashboard,
  Package,
  ShoppingBag,
  Users,
  type LucideIcon,
} from "lucide-react";

import { cn } from "@/lib/utils";
import { hasPermission, type Permission, type Role } from "@/lib/rbac";

export const ADMIN_NAV_ITEMS: {
  title: string;
  href: string;
  permission: Permission;
  icon: LucideIcon;
}[] = [
  {
    title: "Overview",
    href: "/admin/overview",
    permission: "dashboard:view",
    icon: LayoutDashboard,
  },
  {
    title: "Products",
    href: "/admin/products",
    permission: "products:manage",
    icon: Package,
  },
  {
    title: "Orders",
    href: "/admin/orders",
    permission: "orders:manage",
    icon: ShoppingBag,
  },
  {
    title: "Customers",
    href: "/admin/customers",
    permission: "users:view",
    icon: Users,
  },
  {
    title: "Alerts",
    href: "/admin/alerts",
    permission: "alerts:view",
    icon: AlertTriangle,
  },
];

export default function AdminNav({
  role,
  collapsed = false,
  openAlertsCount = 0,
  onNavigate,
}: {
  role: Role;
  collapsed?: boolean;
  openAlertsCount?: number;
  onNavigate?: () => void;
}) {
  const pathname = usePathname();
  const visibleItems = ADMIN_NAV_ITEMS.filter((item) =>
    hasPermission(role, item.permission)
  );

  return (
    <nav aria-label="Admin navigation" className="flex flex-col gap-1 px-2">
      {visibleItems.map((item) => {
        const active =
          pathname === item.href || pathname.startsWith(`${item.href}/`);
        const Icon = item.icon;
        const showAlertBadge =
          item.href === "/admin/alerts" && openAlertsCount > 0;

        return (
          <Link
            key={item.href}
            href={item.href}
            onClick={onNavigate}
            title={collapsed ? item.title : undefined}
            aria-current={active ? "page" : undefined}
            className={cn(
              "group relative flex items-center gap-3 rounded-lg px-3 py-2.5 text-sm font-medium transition-all",
              collapsed && "justify-center px-2",
              active
                ? "bg-primary text-primary-foreground shadow-sm"
                : "text-muted-foreground hover:bg-muted hover:text-foreground"
            )}
          >
            <Icon
              className={cn(
                "h-4 w-4 shrink-0",
                active
                  ? "text-primary-foreground"
                  : "text-muted-foreground group-hover:text-foreground"
              )}
            />
            {!collapsed && <span className="flex-1 truncate">{item.title}</span>}
            {showAlertBadge && !collapsed && (
              <span
                className={cn(
                  "inline-flex min-w-5 items-center justify-center rounded-full px-1.5 py-0.5 text-[11px] font-semibold leading-none",
                  active
                    ? "bg-primary-foreground text-primary"
                    : "bg-destructive text-destructive-foreground"
                )}
              >
                {openAlertsCount > 99 ? "99+" : openAlertsCount}
              </span>
            )}
            {showAlertBadge && collapsed && (
              <span className="absolute right-1.5 top-1.5 h-2 w-2 rounded-full bg-destructive" />
            )}
          </Link>
        );
      })}
    </nav>
  );
}
