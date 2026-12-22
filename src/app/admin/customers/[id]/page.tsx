import { Metadata } from "next";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";

import { ArrowLeft } from "lucide-react";

import CustomerActionsPanel from "@/components/admin/customer-actions-panel";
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
import { getAdminUserById } from "@/lib/actions/admin/user.actions";
import { AuthError, requirePermission } from "@/lib/auth/guards";
import { hasPermission } from "@/lib/rbac";
import { cn, formatCurrency, formatDateTime, formatId } from "@/lib/utils";

export const metadata: Metadata = {
  title: "Customer Details",
};

export default async function AdminCustomerDetailPage(props: {
  params: Promise<{ id: string }>;
}) {
  let staffUser;
  try {
    staffUser = await requirePermission("users:view");
  } catch (err) {
    if (err instanceof AuthError && err.status === 401) {
      redirect("/sign-in?callbackUrl=/admin/customers");
    }
    redirect("/");
  }

  const { id } = await props.params;
  const customer = await getAdminUserById(id);
  if (!customer) notFound();

  const canManageUsers = hasPermission(staffUser.role, "users:manage");

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <div className="flex flex-wrap items-center gap-2">
            <h1 className="text-2xl font-bold tracking-tight">
              {customer.name}
            </h1>
            <Badge variant={customer.role === "Admin" ? "default" : "outline"}>
              {customer.role === "User" ? "Customer" : customer.role}
            </Badge>
            <Badge variant={customer.isBlocked ? "destructive" : "secondary"}>
              {customer.isBlocked ? "Blocked" : "Active"}
            </Badge>
          </div>
          <p className="mt-1 text-sm text-muted-foreground">{customer.email}</p>
        </div>
        <Link
          href="/admin/customers"
          className={cn(
            buttonVariants({ variant: "outline", size: "sm" }),
            "gap-1.5 self-start sm:self-auto"
          )}
        >
          <ArrowLeft className="h-4 w-4" />
          <span>Back to Customers</span>
        </Link>
      </div>

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-3">
        <Card className="h-fit">
          <CardHeader className="pb-2">
            <CardTitle className="text-base">Account Summary</CardTitle>
          </CardHeader>
          <CardContent className="space-y-3 text-sm">
            <div className="flex justify-between">
              <span className="text-muted-foreground">Registered</span>
              <span>
                {customer.createdAt
                  ? formatDateTime(new Date(customer.createdAt)).dateOnly
                  : "—"}
              </span>
            </div>
            <div className="flex justify-between">
              <span className="text-muted-foreground">Saved Addresses</span>
              <span>{customer.savedAddressCount}</span>
            </div>
            <div className="flex justify-between">
              <span className="text-muted-foreground">Total Orders</span>
              <span>{customer.totalOrders}</span>
            </div>
            <div className="flex justify-between border-t pt-2 font-bold">
              <span>Verified Net Spend</span>
              <span>{formatCurrency(customer.totalSpent)} USD</span>
            </div>

            {canManageUsers && (
              <CustomerActionsPanel
                userId={customer._id}
                currentRole={customer.role}
                isBlocked={customer.isBlocked}
                isSelf={customer._id === staffUser.id}
              />
            )}
          </CardContent>
        </Card>

        <Card className="lg:col-span-2">
          <CardHeader className="pb-2">
            <CardTitle className="text-base">Recent Orders</CardTitle>
          </CardHeader>
          <CardContent>
            {customer.recentOrders.length === 0 ? (
              <p className="text-sm text-muted-foreground">
                This customer has not placed any orders yet.
              </p>
            ) : (
              <div className="overflow-x-auto">
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>Order</TableHead>
                      <TableHead>Date</TableHead>
                      <TableHead>Total</TableHead>
                      <TableHead>Payment</TableHead>
                      <TableHead>Status</TableHead>
                      <TableHead className="text-right">Action</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {customer.recentOrders.map((order) => (
                      <TableRow key={order._id}>
                        <TableCell className="font-mono text-xs">
                          {formatId(order._id)}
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
                            <Badge variant="secondary">Processing</Badge>
                          )}
                        </TableCell>
                        <TableCell className="text-right">
                          <Link
                            href={`/admin/orders/${order._id}`}
                            className={cn(
                              buttonVariants({ variant: "outline", size: "sm" })
                            )}
                          >
                            Details
                          </Link>
                        </TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </div>
            )}
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
