import { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import {
  AlertTriangle,
  ArrowRight,
  CheckCircle2,
  DollarSign,
  Package,
  ShoppingBag,
  Users,
} from "lucide-react";

import { Badge } from "@/components/ui/badge";
import { buttonVariants } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { getAdminDashboardStats } from "@/lib/actions/admin/dashboard.actions";
import { AuthError, requirePermission } from "@/lib/auth/guards";
import { hasPermission } from "@/lib/rbac";
import {
  cn,
  formatCurrency,
  formatDateTime,
  formatId,
  formatNumber,
} from "@/lib/utils";

export const metadata: Metadata = {
  title: "Admin Overview",
};

export default async function AdminOverviewPage() {
  let user;
  try {
    user = await requirePermission("dashboard:view");
  } catch (err) {
    if (err instanceof AuthError && err.status === 401) {
      redirect("/sign-in?callbackUrl=/admin/overview");
    }
    redirect("/");
  }

  const stats = await getAdminDashboardStats();
  const canViewAlerts = hasPermission(user.role, "alerts:view");
  const canManageOrders = hasPermission(user.role, "orders:manage");

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="text-2xl font-bold tracking-tight">
            Dashboard Overview
          </h1>
          <p className="text-sm text-muted-foreground">
            Store performance, fulfillment queue, and operational alerts.
          </p>
        </div>
        {canViewAlerts && (
          <Link
            href="/admin/alerts"
            className={cn(
              buttonVariants({
                variant: stats.openAlertsCount > 0 ? "destructive" : "outline",
                size: "sm",
              }),
              "gap-2 self-start sm:self-auto"
            )}
          >
            <AlertTriangle className="h-4 w-4" />
            <span>Open Alerts ({stats.openAlertsCount})</span>
          </Link>
        )}
      </div>

      {/* KPI Cards */}
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <Card className="rounded-xl shadow-xs">
          <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2">
            <CardTitle className="text-sm font-medium text-muted-foreground">
              Verified Net Revenue
            </CardTitle>
            <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-emerald-500/10 text-emerald-600">
              <DollarSign className="h-4 w-4" />
            </div>
          </CardHeader>
          <CardContent>
            <div className="text-2xl font-bold tabular-nums">
              {formatCurrency(stats.verifiedNetRevenue)}
            </div>
            <p className="mt-1 text-xs text-muted-foreground">
              Paid online + delivered COD, net of refunds
            </p>
          </CardContent>
        </Card>

        <Card className="rounded-xl shadow-xs">
          <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2">
            <CardTitle className="text-sm font-medium text-muted-foreground">
              Total Orders
            </CardTitle>
            <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-blue-500/10 text-blue-600">
              <ShoppingBag className="h-4 w-4" />
            </div>
          </CardHeader>
          <CardContent>
            <div className="text-2xl font-bold tabular-nums">
              {formatNumber(stats.totalOrders)}
            </div>
            <p className="mt-1 text-xs text-muted-foreground">
              <span className="font-medium text-foreground">
                {formatNumber(stats.pendingOrders)}
              </span>{" "}
              pending delivery
            </p>
          </CardContent>
        </Card>

        <Card className="rounded-xl shadow-xs">
          <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2">
            <CardTitle className="text-sm font-medium text-muted-foreground">
              Catalog Products
            </CardTitle>
            <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-amber-500/15 text-amber-700">
              <Package className="h-4 w-4" />
            </div>
          </CardHeader>
          <CardContent>
            <div className="text-2xl font-bold tabular-nums">
              {formatNumber(stats.totalProducts)}
            </div>
            <p className="mt-1 text-xs text-muted-foreground">
              {formatNumber(stats.publishedProducts)} published ·{" "}
              <span
                className={cn(
                  stats.lowStockProducts > 0 && "font-medium text-amber-700"
                )}
              >
                {formatNumber(stats.lowStockProducts)} low stock
              </span>
            </p>
          </CardContent>
        </Card>

        <Card className="rounded-xl shadow-xs">
          <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2">
            <CardTitle className="text-sm font-medium text-muted-foreground">
              Customers
            </CardTitle>
            <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-violet-500/10 text-violet-600">
              <Users className="h-4 w-4" />
            </div>
          </CardHeader>
          <CardContent>
            <div className="text-2xl font-bold tabular-nums">
              {formatNumber(stats.totalCustomers)}
            </div>
            <p className="mt-1 text-xs text-muted-foreground">
              Registered customer accounts
            </p>
          </CardContent>
        </Card>
      </div>

      {/* Recent Orders + Open Alerts */}
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-3">
        <Card className="rounded-xl shadow-xs lg:col-span-2">
          <CardHeader className="flex flex-row items-center justify-between gap-2 border-b pb-4">
            <div>
              <CardTitle className="text-base font-semibold">
                Recent Orders
              </CardTitle>
              <p className="text-xs text-muted-foreground">
                Latest customer transactions across the store
              </p>
            </div>
            {canManageOrders && (
              <Link
                href="/admin/orders"
                className="inline-flex items-center gap-1 text-xs font-medium text-primary hover:underline"
              >
                <span>View all</span>
                <ArrowRight className="h-3.5 w-3.5" />
              </Link>
            )}
          </CardHeader>
          <CardContent className="p-0">
            {stats.recentOrders.length === 0 ? (
              <div className="py-12 text-center text-sm text-muted-foreground">
                No orders yet.
              </div>
            ) : (
              <div className="overflow-x-auto">
                <Table>
                  <TableHeader>
                    <TableRow className="bg-muted/40 hover:bg-muted/40">
                      <TableHead className="pl-6">Order</TableHead>
                      <TableHead>Customer</TableHead>
                      <TableHead>Date</TableHead>
                      <TableHead>Total</TableHead>
                      <TableHead>Payment</TableHead>
                      <TableHead className="pr-6">Status</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {stats.recentOrders.map((order) => (
                      <TableRow key={order._id} className="hover:bg-muted/30">
                        <TableCell className="pl-6 font-mono text-xs font-medium">
                          <Link
                            href={`/admin/orders/${order._id}`}
                            className="text-foreground hover:underline"
                          >
                            {formatId(order._id)}
                          </Link>
                        </TableCell>
                        <TableCell className="text-sm font-medium">
                          {order.customerName}
                        </TableCell>
                        <TableCell className="whitespace-nowrap text-xs text-muted-foreground">
                          {formatDateTime(new Date(order.createdAt)).dateOnly}
                        </TableCell>
                        <TableCell className="font-semibold tabular-nums">
                          {formatCurrency(order.totalPrice)}
                        </TableCell>
                        <TableCell>
                          {order.isRefunded ? (
                            <Badge variant="secondary">Refunded</Badge>
                          ) : order.isPaid ? (
                            <Badge>Paid</Badge>
                          ) : (
                            <Badge variant="outline">Unpaid</Badge>
                          )}
                        </TableCell>
                        <TableCell className="pr-6">
                          {order.isCancelled ? (
                            <Badge variant="destructive">Cancelled</Badge>
                          ) : order.isDelivered ? (
                            <Badge>Delivered</Badge>
                          ) : (
                            <Badge variant="secondary">Pending</Badge>
                          )}
                        </TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </div>
            )}
          </CardContent>
        </Card>

        <Card className="rounded-xl shadow-xs">
          <CardHeader className="flex flex-row items-center justify-between gap-2 border-b pb-4">
            <div>
              <CardTitle className="text-base font-semibold">
                Open Admin Alerts
              </CardTitle>
              <p className="text-xs text-muted-foreground">
                Requires operational review
              </p>
            </div>
            {canViewAlerts && (
              <Link
                href="/admin/alerts"
                className="inline-flex items-center gap-1 text-xs font-medium text-primary hover:underline"
              >
                <span>View all</span>
                <ArrowRight className="h-3.5 w-3.5" />
              </Link>
            )}
          </CardHeader>
          <CardContent className="space-y-3 pt-4">
            {stats.recentOpenAlerts.length === 0 ? (
              <div className="flex flex-col items-center gap-2 py-8 text-center">
                <CheckCircle2 className="h-8 w-8 text-emerald-600" />
                <p className="text-sm font-medium">All clear</p>
                <p className="text-xs text-muted-foreground">
                  No open alerts. Everything looks healthy.
                </p>
              </div>
            ) : (
              stats.recentOpenAlerts.map((alert) => (
                <div
                  key={alert._id}
                  className="space-y-1.5 rounded-lg border bg-muted/20 p-3 text-xs"
                >
                  <div className="flex items-center justify-between gap-2">
                    <Badge
                      variant={
                        alert.severity === "critical"
                          ? "destructive"
                          : "secondary"
                      }
                    >
                      {alert.severity}
                    </Badge>
                    <span className="font-mono text-[11px] text-muted-foreground">
                      {alert.type}
                    </span>
                  </div>
                  <p className="line-clamp-3 leading-relaxed text-foreground">
                    {alert.message}
                  </p>
                </div>
              ))
            )}
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
