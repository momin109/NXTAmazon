import { Metadata } from "next";
import Image from "next/image";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";

import { ArrowLeft } from "lucide-react";

import OrderActionsPanel from "@/components/admin/order-actions-panel";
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
import { getAdminOrderById } from "@/lib/actions/admin/order.actions";
import { AuthError, requirePermission } from "@/lib/auth/guards";
import { COD_METHOD } from "@/lib/order-lifecycle";
import { isAdminRole } from "@/lib/rbac";
import { cn, formatCurrency, formatDateTime, formatId } from "@/lib/utils";

export const metadata: Metadata = {
  title: "Admin Order Details",
};

export default async function AdminOrderDetailPage(props: {
  params: Promise<{ id: string }>;
}) {
  let staffUser;
  try {
    staffUser = await requirePermission("orders:manage");
  } catch (err) {
    if (err instanceof AuthError && err.status === 401) {
      redirect("/sign-in?callbackUrl=/admin/orders");
    }
    redirect("/");
  }

  const { id } = await props.params;
  const order = await getAdminOrderById(id);
  if (!order) notFound();

  const hasPartialRefund =
    !order.isRefunded &&
    (order.paymentStatus === "PARTIALLY_REFUNDED" ||
      (order.refundAmount ?? 0) > 0);

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <div className="flex flex-wrap items-center gap-2">
            <h1 className="text-2xl font-bold tracking-tight">
              Order {formatId(order._id)}
            </h1>
            {order.isCancelled ? (
              <Badge variant="destructive">Cancelled</Badge>
            ) : order.isDelivered ? (
              <Badge>Delivered</Badge>
            ) : (
              <Badge variant="secondary">Pending Delivery</Badge>
            )}
            {order.stockIssue && <Badge variant="destructive">Stock Issue</Badge>}
          </div>
          <p className="mt-1 text-xs text-muted-foreground">
            Placed on {formatDateTime(new Date(order.createdAt)).dateTime}
          </p>
        </div>
        <Link
          href="/admin/orders"
          className={cn(
            buttonVariants({ variant: "outline", size: "sm" }),
            "gap-1.5 self-start sm:self-auto"
          )}
        >
          <ArrowLeft className="h-4 w-4" />
          <span>Back to Orders</span>
        </Link>
      </div>

      {order.isCancelled && (
        <div
          role="alert"
          className="rounded-md border border-destructive/30 bg-destructive/10 p-4 text-sm text-destructive"
        >
          <strong>Order cancelled</strong>
          {order.cancelledAt
            ? ` on ${formatDateTime(new Date(order.cancelledAt)).dateTime}`
            : ""}
          {order.cancelledBy ? ` by ${order.cancelledBy}` : ""}.{" "}
          {order.cancelReason ? `Reason: ${order.cancelReason}` : ""}
        </div>
      )}

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-3">
        <div className="space-y-6 lg:col-span-2">
          <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
            <Card>
              <CardHeader className="pb-2">
                <CardTitle className="text-base">Customer &amp; Shipping</CardTitle>
              </CardHeader>
              <CardContent className="space-y-1 text-sm">
                <p className="font-medium">{order.customer.name}</p>
                <p className="text-muted-foreground">{order.customer.email}</p>
                <div className="pt-2 text-muted-foreground">
                  <p>{order.shippingAddress.fullName}</p>
                  <p>{order.shippingAddress.street}</p>
                  <p>
                    {order.shippingAddress.city}, {order.shippingAddress.province}{" "}
                    {order.shippingAddress.postalCode}
                  </p>
                  <p>{order.shippingAddress.country}</p>
                  <p>Phone: {order.shippingAddress.phone}</p>
                </div>
              </CardContent>
            </Card>

            <Card>
              <CardHeader className="pb-2">
                <CardTitle className="text-base">Payment &amp; Inventory</CardTitle>
              </CardHeader>
              <CardContent className="space-y-2 text-sm">
                <div>
                  <span className="text-muted-foreground">Method: </span>
                  <span className="font-medium">{order.paymentMethod}</span>
                </div>
                <div className="flex flex-wrap gap-2">
                  {order.isPaid ? (
                    <Badge>
                      Paid {formatDateTime(new Date(order.paidAt!)).dateOnly}
                    </Badge>
                  ) : order.paymentStatus === "FAILED" ? (
                    <Badge variant="destructive">Payment Failed</Badge>
                  ) : (
                    <Badge variant="outline">Unpaid</Badge>
                  )}
                  {order.isRefunded && (
                    <Badge variant="secondary">
                      Refunded ({formatCurrency(order.refundAmount ?? 0)})
                    </Badge>
                  )}
                  {hasPartialRefund && (
                    <Badge variant="secondary">
                      Partially Refunded ({formatCurrency(order.refundAmount ?? 0)})
                    </Badge>
                  )}
                </div>
                {order.refundedAt && (
                  <p className="text-xs text-muted-foreground">
                    Refund recorded:{" "}
                    {formatDateTime(new Date(order.refundedAt)).dateTime}
                  </p>
                )}
                {order.paymentMethod === COD_METHOD && (
                  <p className="text-xs text-muted-foreground">
                    COD status:{" "}
                    {order.codConfirmedAt
                      ? `Confirmed at ${formatDateTime(new Date(order.codConfirmedAt)).dateTime}`
                      : "Unconfirmed"}
                  </p>
                )}
                <p className="text-xs text-muted-foreground">
                  Delivery:{" "}
                  {order.isDelivered && order.deliveredAt
                    ? `Delivered at ${formatDateTime(new Date(order.deliveredAt)).dateTime}`
                    : `Expected ${formatDateTime(new Date(order.expectedDeliveryDate)).dateOnly}`}
                </p>
                <p className="text-xs text-muted-foreground">
                  Stock:{" "}
                  {order.stockIssue
                    ? "Stock issue (requires attention)"
                    : order.stockReserved
                      ? "Reserved"
                      : order.stockReleasePending
                        ? "Release pending"
                        : order.stockReleasedAt
                          ? `Released at ${formatDateTime(new Date(order.stockReleasedAt)).dateTime}`
                          : "Not reserved"}
                </p>
              </CardContent>
            </Card>
          </div>

          <Card>
            <CardHeader className="pb-2">
              <CardTitle className="text-base">Order Items</CardTitle>
            </CardHeader>
            <CardContent className="overflow-x-auto">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Product</TableHead>
                    <TableHead>Variant</TableHead>
                    <TableHead>Qty</TableHead>
                    <TableHead className="text-right">Price</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {order.items.map((item, idx) => (
                    <TableRow key={`${item.product}-${idx}`}>
                      <TableCell>
                        <Link
                          href={`/product/${item.slug}`}
                          className="flex items-center gap-2 hover:underline"
                        >
                          <Image
                            src={item.image}
                            alt={item.name}
                            width={40}
                            height={40}
                            className="h-10 w-10 rounded object-contain border"
                          />
                          <span>{item.name}</span>
                        </Link>
                      </TableCell>
                      <TableCell className="text-xs text-muted-foreground">
                        {[item.color, item.size].filter(Boolean).join(" / ") || "—"}
                      </TableCell>
                      <TableCell>{item.quantity}</TableCell>
                      <TableCell className="text-right">
                        {formatCurrency(item.price)}
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </CardContent>
          </Card>
        </div>

        <Card className="h-fit">
          <CardHeader className="pb-2">
            <CardTitle className="text-base">Order Summary</CardTitle>
          </CardHeader>
          <CardContent className="space-y-3 text-sm">
            <div className="flex justify-between">
              <span className="text-muted-foreground">Items</span>
              <span>{formatCurrency(order.itemsPrice)}</span>
            </div>
            <div className="flex justify-between">
              <span className="text-muted-foreground">Shipping</span>
              <span>{formatCurrency(order.shippingPrice)}</span>
            </div>
            <div className="flex justify-between">
              <span className="text-muted-foreground">Tax</span>
              <span>{formatCurrency(order.taxPrice)}</span>
            </div>
            <div className="flex justify-between border-t pt-2 font-bold text-base">
              <span>Total</span>
              <span>{formatCurrency(order.totalPrice)} USD</span>
            </div>

            <OrderActionsPanel
              order={order}
              isAdmin={isAdminRole(staffUser.role)}
            />
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
