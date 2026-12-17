import { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";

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
import { cn, formatCurrency, formatDateTime, formatId, formatNumber } from "@/lib/utils";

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

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
        <h1 className="text-2xl font-bold tracking-tight">Dashboard Overview</h1>
        {canViewAlerts && (
          <Link
            href="/admin/alerts"
            className={cn(
              buttonVariants({
                variant: stats.openAlertsCount > 0 ? "destructive" : "outline",
                size: "sm",
              })
            )}
          >
            Open Alerts: {stats.openAlertsCount}
          </Link>
        )}
      </div>

      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <Card>
          <CardHeader className="pb-2">
            <CardTitle className="text-sm font-medium text-muted-foreground">
              Verified Net Revenue
            </CardTitle>
          </CardHeader>
          <CardContent>
            <div className="text-2xl font-bold">
              {formatCurrency(stats.verifiedNetRevenue)}
            </div>
            <p className="text-xs text-muted-foreground">
              Paid online + delivered COD, net of refunds
            </p>
          </CardContent>
        </Card>

        <Card>
          <CardHeader className="pb-2">
            <CardTitle className="text-sm font-medium text-muted-foreground">
              Orders
            </CardTitle>
          </CardHeader>
          <CardContent>
            <div className="text-2xl font-bold">
              {formatNumber(stats.totalOrders)}
            </div>
            <p className="text-xs text-muted-foreground">
              {formatNumber(stats.pendingOrders)} pending delivery
            </p>
          </CardContent>
        </Card>

        <Card>
          <CardHeader className="pb-2">
            <CardTitle className="text-sm font-medium text-muted-foreground">
              Products
            </CardTitle>
          </CardHeader>
          <CardContent>
            <div className="text-2xl font-bold">
              {formatNumber(stats.totalProducts)}
            </div>
            <p className="text-xs text-muted-foreground">
              {formatNumber(stats.publishedProducts)} published ·{" "}
              {formatNumber(stats.lowStockProducts)} low stock
            </p>
          </CardContent>
        </Card>

        <Card>
          <CardHeader className="pb-2">
            <CardTitle className="text-sm font-medium text-muted-foreground">
              Customers
            </CardTitle>
          </CardHeader>
          <CardContent>
            <div className="text-2xl font-bold">
              {formatNumber(stats.totalCustomers)}
            </div>
            <p className="text-xs text-muted-foreground">
              Registered customer accounts
            </p>
          </CardContent>
        </Card>
      </div>

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-3">
        <Card className="lg:col-span-2">
          <CardHeader>
            <CardTitle className="text-lg">Recent Orders</CardTitle>
          </CardHeader>
          <CardContent>
            {stats.recentOrders.length === 0 ? (
              <p className="text-sm text-muted-foreground">No orders yet.</p>
            ) : (
              <div className="overflow-x-auto">
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>Order</TableHead>
                      <TableHead>Customer</TableHead>
                      <TableHead>Date</TableHead>
                      <TableHead>Total</TableHead>
                      <TableHead>Payment</TableHead>
                      <TableHead>Status</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {stats.recentOrders.map((order) => (
                      <TableRow key={order._id}>
                        <TableCell className="font-mono text-xs">
                          <Link
                            href={`/account/orders/${order._id}`}
                            className="hover:underline"
                          >
                            {formatId(order._id)}
                          </Link>
                        </TableCell>
                        <TableCell className="text-sm">
                          {order.customerName}
                        </TableCell>
                        <TableCell className="whitespace-nowrap text-xs text-muted-foreground">
                          {formatDateTime(new Date(order.createdAt)).dateOnly}
                        </TableCell>
                        <TableCell className="font-medium">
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
                        <TableCell>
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

        <Card>
          <CardHeader className="flex flex-row items-center justify-between gap-2">
            <CardTitle className="text-lg">Open Admin Alerts</CardTitle>
            {canViewAlerts && (
              <Link
                href="/admin/alerts"
                className="text-xs text-primary hover:underline"
              >
                View all
              </Link>
            )}
          </CardHeader>
          <CardContent className="space-y-3">
            {stats.recentOpenAlerts.length === 0 ? (
              <p className="text-sm text-muted-foreground">
                No open alerts. Everything looks healthy.
              </p>
            ) : (
              stats.recentOpenAlerts.map((alert) => (
                <div
                  key={alert._id}
                  className="space-y-1 rounded-md border p-3 text-xs"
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
                    <span className="font-mono text-muted-foreground">
                      {alert.type}
                    </span>
                  </div>
                  <p className="text-foreground line-clamp-3">{alert.message}</p>
                </div>
              ))
            )}
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
