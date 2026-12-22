"use client";

import { useEffect, useState } from "react";
import Image from "next/image";
import Link from "next/link";
import { usePathname } from "next/navigation";
import {
  Bell,
  ChevronRight,
  ExternalLink,
  Menu,
  PanelLeftClose,
  PanelLeftOpen,
  X,
} from "lucide-react";

import AdminNav from "@/components/admin/admin-nav";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { hasPermission, type Role } from "@/lib/rbac";
import { cn } from "@/lib/utils";

type AdminShellProps = {
  appName: string;
  user: {
    name: string;
    role: Role;
  };
  openAlertsCount: number;
  children: React.ReactNode;
};

type Breadcrumb = {
  label: string;
  href?: string;
};

function getPageMeta(pathname: string): {
  title: string;
  breadcrumbs: Breadcrumb[];
} {
  const segments = pathname.split("/").filter(Boolean);
  const section = segments[1] || "overview";
  const sub = segments[2];

  const sectionLabels: Record<string, string> = {
    overview: "Dashboard Overview",
    products: "Products",
    orders: "Orders",
    customers: "Customers",
    alerts: "Alerts",
  };

  const sectionLabel = sectionLabels[section] ?? "Admin";
  const breadcrumbs: Breadcrumb[] = [{ label: "Admin", href: "/admin/overview" }];

  if (!sub) {
    breadcrumbs.push({ label: sectionLabel });
    return { title: sectionLabel, breadcrumbs };
  }

  breadcrumbs.push({ label: sectionLabel, href: `/admin/${section}` });

  if (section === "products" && sub === "create") {
    breadcrumbs.push({ label: "Create Product" });
    return { title: "Create Product", breadcrumbs };
  }
  if (section === "products") {
    breadcrumbs.push({ label: "Edit Product" });
    return { title: "Edit Product", breadcrumbs };
  }
  if (section === "orders") {
    breadcrumbs.push({ label: `Order #${sub.slice(-6).toUpperCase()}` });
    return { title: "Order Details", breadcrumbs };
  }
  if (section === "customers") {
    breadcrumbs.push({ label: `Account #${sub.slice(-6).toUpperCase()}` });
    return { title: "Customer Details", breadcrumbs };
  }

  breadcrumbs.push({ label: sub });
  return { title: sectionLabel, breadcrumbs };
}

function getInitials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return "A";
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return `${parts[0][0]}${parts[parts.length - 1][0]}`.toUpperCase();
}

export default function AdminShell({
  appName,
  user,
  openAlertsCount,
  children,
}: AdminShellProps) {
  const pathname = usePathname();
  const [collapsed, setCollapsed] = useState(false);
  const [mobileOpen, setMobileOpen] = useState(false);

  const { title, breadcrumbs } = getPageMeta(pathname);
  const canViewAlerts = hasPermission(user.role, "alerts:view");

  useEffect(() => {
    setMobileOpen(false);
  }, [pathname]);

  useEffect(() => {
    if (!mobileOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") setMobileOpen(false);
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [mobileOpen]);

  return (
    <div className="flex min-h-screen bg-muted/30 text-foreground">
      {/* Desktop Permanent Left Sidebar */}
      <aside
        className={cn(
          "hidden lg:flex lg:flex-col lg:shrink-0 border-r bg-card transition-all duration-200",
          collapsed ? "w-[72px]" : "w-64"
        )}
      >
        <div
          className={cn(
            "flex h-16 items-center border-b px-3",
            collapsed ? "justify-center" : "justify-between"
          )}
        >
          {!collapsed && (
            <Link
              href="/admin/overview"
              className="flex items-center gap-2.5 overflow-hidden"
            >
              <Image
                src="/icons/logo.svg"
                width={28}
                height={28}
                alt={`${appName} logo`}
                className="shrink-0"
              />
              <div className="flex flex-col leading-none">
                <span className="truncate text-sm font-bold tracking-tight">
                  {appName}
                </span>
                <span className="text-[11px] font-medium text-muted-foreground">
                  Admin Console
                </span>
              </div>
            </Link>
          )}
          <Button
            type="button"
            variant="ghost"
            size="icon"
            onClick={() => setCollapsed((prev) => !prev)}
            aria-label={collapsed ? "Expand sidebar" : "Collapse sidebar"}
            title={collapsed ? "Expand sidebar" : "Collapse sidebar"}
            className="h-8 w-8 shrink-0 text-muted-foreground hover:text-foreground"
          >
            {collapsed ? (
              <PanelLeftOpen className="h-4 w-4" />
            ) : (
              <PanelLeftClose className="h-4 w-4" />
            )}
          </Button>
        </div>

        <div className="flex-1 overflow-y-auto py-4">
          {!collapsed && (
            <p className="mb-2 px-5 text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
              Management
            </p>
          )}
          <AdminNav
            role={user.role}
            collapsed={collapsed}
            openAlertsCount={openAlertsCount}
          />
        </div>

        <div className="border-t p-3">
          <Link
            href="/"
            title={collapsed ? "View Storefront" : undefined}
            className={cn(
              "flex items-center gap-2.5 rounded-lg px-3 py-2 text-xs font-medium text-muted-foreground transition-colors hover:bg-muted hover:text-foreground",
              collapsed && "justify-center px-2"
            )}
          >
            <ExternalLink className="h-4 w-4 shrink-0" />
            {!collapsed && <span>View Storefront</span>}
          </Link>
        </div>
      </aside>

      {/* Mobile Slide-in Drawer */}
      {mobileOpen && (
        <div
          className="fixed inset-0 z-50 flex lg:hidden"
          role="dialog"
          aria-modal="true"
          aria-label="Admin navigation menu"
        >
          <div
            className="fixed inset-0 bg-black/50 backdrop-blur-xs transition-opacity"
            onClick={() => setMobileOpen(false)}
          />
          <aside className="relative z-10 flex w-72 max-w-[85vw] flex-col border-r bg-card shadow-xl">
            <div className="flex h-16 items-center justify-between border-b px-4">
              <Link
                href="/admin/overview"
                onClick={() => setMobileOpen(false)}
                className="flex items-center gap-2.5"
              >
                <Image
                  src="/icons/logo.svg"
                  width={28}
                  height={28}
                  alt={`${appName} logo`}
                />
                <div className="flex flex-col leading-none">
                  <span className="text-sm font-bold tracking-tight">
                    {appName}
                  </span>
                  <span className="text-[11px] font-medium text-muted-foreground">
                    Admin Console
                  </span>
                </div>
              </Link>
              <Button
                type="button"
                variant="ghost"
                size="icon"
                onClick={() => setMobileOpen(false)}
                aria-label="Close navigation menu"
              >
                <X className="h-5 w-5" />
              </Button>
            </div>
            <div className="flex-1 overflow-y-auto py-4">
              <p className="mb-2 px-5 text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
                Management
              </p>
              <AdminNav
                role={user.role}
                openAlertsCount={openAlertsCount}
                onNavigate={() => setMobileOpen(false)}
              />
            </div>
            <div className="border-t p-3">
              <Link
                href="/"
                onClick={() => setMobileOpen(false)}
                className="flex items-center gap-2.5 rounded-lg px-3 py-2 text-xs font-medium text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
              >
                <ExternalLink className="h-4 w-4 shrink-0" />
                <span>View Storefront</span>
              </Link>
            </div>
          </aside>
        </div>
      )}

      {/* Right Column: Sticky Top Header + Main Content */}
      <div className="flex min-w-0 flex-1 flex-col">
        <header className="sticky top-0 z-30 flex h-16 items-center justify-between gap-4 border-b bg-background/95 px-4 backdrop-blur supports-[backdrop-filter]:bg-background/80 sm:px-6">
          <div className="flex min-w-0 items-center gap-3">
            <Button
              type="button"
              variant="outline"
              size="icon"
              className="h-9 w-9 shrink-0 lg:hidden"
              onClick={() => setMobileOpen(true)}
              aria-label="Open admin menu"
            >
              <Menu className="h-4 w-4" />
            </Button>

            <div className="min-w-0">
              <nav
                aria-label="Breadcrumb"
                className="hidden items-center gap-1 text-xs text-muted-foreground sm:flex"
              >
                {breadcrumbs.map((crumb, index) => (
                  <span key={`${crumb.label}-${index}`} className="flex items-center gap-1">
                    {index > 0 && <ChevronRight className="h-3 w-3 shrink-0" />}
                    {crumb.href ? (
                      <Link
                        href={crumb.href}
                        className="hover:text-foreground transition-colors"
                      >
                        {crumb.label}
                      </Link>
                    ) : (
                      <span className="font-medium text-foreground">
                        {crumb.label}
                      </span>
                    )}
                  </span>
                ))}
              </nav>
              <h2 className="truncate text-sm font-semibold tracking-tight sm:text-base">
                {title}
              </h2>
            </div>
          </div>

          <div className="flex shrink-0 items-center gap-2 sm:gap-3">
            {canViewAlerts && (
              <Link
                href="/admin/alerts"
                aria-label={`Admin alerts (${openAlertsCount} open)`}
                className="relative inline-flex h-9 w-9 items-center justify-center rounded-lg border bg-card text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
              >
                <Bell className="h-4 w-4" />
                {openAlertsCount > 0 && (
                  <span className="absolute -right-1 -top-1 inline-flex min-w-4 items-center justify-center rounded-full bg-destructive px-1 py-0.5 text-[10px] font-bold leading-none text-destructive-foreground">
                    {openAlertsCount > 99 ? "99+" : openAlertsCount}
                  </span>
                )}
              </Link>
            )}

            <div className="flex items-center gap-2.5 rounded-lg border bg-card px-2.5 py-1.5 shadow-xs">
              <div className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-primary/20 text-xs font-bold text-primary-foreground">
                {getInitials(user.name)}
              </div>
              <div className="hidden flex-col leading-tight sm:flex">
                <span className="max-w-[140px] truncate text-xs font-semibold">
                  {user.name}
                </span>
                <span className="text-[11px] text-muted-foreground">
                  {user.role}
                </span>
              </div>
              <Badge variant="outline" className="text-[10px] sm:hidden">
                {user.role}
              </Badge>
            </div>
          </div>
        </header>

        <main className="mx-auto w-full max-w-7xl flex-1 p-4 sm:p-6 lg:p-8">
          {children}
        </main>
      </div>
    </div>
  );
}
