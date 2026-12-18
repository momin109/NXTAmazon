"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { cn } from "@/lib/utils";
import { hasPermission, type Permission, type Role } from "@/lib/rbac";

const NAV_ITEMS: {
  title: string;
  href: string;
  permission: Permission;
}[] = [
  { title: "Overview", href: "/admin/overview", permission: "dashboard:view" },
  { title: "Products", href: "/admin/products", permission: "products:manage" },
  { title: "Orders", href: "/admin/orders", permission: "orders:manage" },
  { title: "Customers", href: "/admin/customers", permission: "users:view" },
  { title: "Alerts", href: "/admin/alerts", permission: "alerts:view" },
];

export default function AdminNav({ role }: { role: Role }) {
  const pathname = usePathname();
  const visibleItems = NAV_ITEMS.filter((item) =>
    hasPermission(role, item.permission)
  );

  return (
    <nav
      aria-label="Admin navigation"
      className="flex flex-wrap items-center gap-2"
    >
      {visibleItems.map((item) => {
        const active = pathname === item.href || pathname.startsWith(`${item.href}/`);
        return (
          <Link
            key={item.href}
            href={item.href}
            className={cn(
              "rounded-md px-3 py-1.5 text-sm font-medium transition-colors",
              active
                ? "bg-primary text-primary-foreground"
                : "text-muted-foreground hover:bg-muted hover:text-foreground"
            )}
          >
            {item.title}
          </Link>
        );
      })}
    </nav>
  );
}
