import { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";

import { Badge } from "@/components/ui/badge";
import { buttonVariants } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { getMyOrders } from "@/lib/actions/order.actions";
import { getCurrentUser } from "@/lib/auth/guards";
import { cn, formatCurrency, formatDateTime, formatId } from "@/lib/utils";
import {
  ORDER_HISTORY_SORTS,
  ORDER_HISTORY_STATUSES,
} from "@/lib/validator";

export const metadata: Metadata = {
  title: "Your Orders",
};

const STATUS_LABELS: Record<(typeof ORDER_HISTORY_STATUSES)[number], string> = {
  all: "All",
  paid: "Paid",
  unpaid: "Unpaid",
  processing: "Processing",
  delivered: "Delivered",
  cancelled: "Cancelled",
};

function buildOrdersHref(params: {
  page?: number;
  status?: string;
  sort?: string;
}) {
  const qs = new URLSearchParams();
  if (params.status && params.status !== "all") qs.set("status", params.status);
  if (params.sort && params.sort !== "newest") qs.set("sort", params.sort);
  if (params.page && params.page > 1) qs.set("page", String(params.page));
  const query = qs.toString();
  return query ? `/account/orders?${query}` : "/account/orders";
}

export default async function AccountOrdersPage(props: {
  searchParams: Promise<{
    page?: string;
    status?: string;
    sort?: string;
  }>;
}) {
  const user = await getCurrentUser();
  if (!user) {
    redirect("/sign-in?callbackUrl=/account/orders");
  }

  const searchParams = await props.searchParams;
  const data = await getMyOrders({
    page: searchParams.page,
    status: searchParams.status,
    sort: searchParams.sort,
  });

  return (
    <div className="space-y-6">
      <nav
        aria-label="Breadcrumb"
        className="flex items-center gap-2 text-sm text-muted-foreground"
      >
        <Link href="/account" className="hover:underline">
          Your Account
        </Link>
        <span>›</span>
        <span className="font-medium text-foreground">Your Orders</span>
      </nav>

      <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
        <h1 className="text-2xl font-bold tracking-tight">Your Orders</h1>
        <p className="text-sm text-muted-foreground">
          {data.totalOrders} {data.totalOrders === 1 ? "order" : "orders"} found
        </p>
      </div>

      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex flex-wrap gap-2" role="navigation" aria-label="Order status filter">
          {ORDER_HISTORY_STATUSES.map((statusOption) => (
            <Link
              key={statusOption}
              href={buildOrdersHref({
                status: statusOption,
                sort: data.sort,
                page: 1,
              })}
              className={cn(
                buttonVariants({
                  variant: data.status === statusOption ? "default" : "outline",
                  size: "sm",
                })
              )}
            >
              {STATUS_LABELS[statusOption]}
            </Link>
          ))}
        </div>

        <div className="flex items-center gap-2" role="navigation" aria-label="Order sort">
          <span className="text-xs text-muted-foreground">Sort:</span>
          {ORDER_HISTORY_SORTS.map((sortOption) => (
            <Link
              key={sortOption}
              href={buildOrdersHref({
                status: data.status,
                sort: sortOption,
                page: 1,
              })}
              className={cn(
                buttonVariants({
                  variant: data.sort === sortOption ? "secondary" : "ghost",
                  size: "sm",
                })
              )}
            >
              {sortOption === "newest" ? "Newest" : "Oldest"}
            </Link>
          ))}
        </div>
      </div>

      {data.orders.length === 0 ? (
        <Card>
          <CardContent className="py-10 text-center space-y-3">
            <p className="text-sm text-muted-foreground">
              No orders match your current filter.
            </p>
            <Link href="/" className={cn(buttonVariants({ variant: "outline" }))}>
              Continue shopping
            </Link>
          </CardContent>
        </Card>
      ) : (
        <>
          <div className="overflow-x-auto rounded-md border">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Order</TableHead>
                  <TableHead>Date</TableHead>
                  <TableHead>Items</TableHead>
                  <TableHead>Total</TableHead>
                  <TableHead>Payment</TableHead>
                  <TableHead>Status</TableHead>
                  <TableHead className="text-right">Action</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {data.orders.map((order) => {
                  const isPartialRefund =
                    !order.isRefunded &&
                    (order.paymentStatus === "PARTIALLY_REFUNDED" ||
                      (order.refundAmount ?? 0) > 0);
                  return (
                    <TableRow key={order._id}>
                      <TableCell className="font-mono text-xs">
                        {formatId(order._id)}
                      </TableCell>
                      <TableCell className="whitespace-nowrap text-sm">
                        {formatDateTime(new Date(order.createdAt)).dateOnly}
                      </TableCell>
                      <TableCell>{order.itemCount}</TableCell>
                      <TableCell className="font-medium">
                        {formatCurrency(order.totalPrice)}
                      </TableCell>
                      <TableCell>
                        {order.isRefunded ? (
                          <Badge variant="secondary">Refunded</Badge>
                        ) : isPartialRefund ? (
                          <Badge variant="secondary">Partially Refunded</Badge>
                        ) : order.isPaid ? (
                          <Badge>Paid</Badge>
                        ) : order.paymentStatus === "FAILED" ? (
                          <Badge variant="destructive">Failed</Badge>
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
                          href={`/account/orders/${order._id}`}
                          className={cn(
                            buttonVariants({ variant: "outline", size: "sm" })
                          )}
                        >
                          Details
                        </Link>
                      </TableCell>
                    </TableRow>
                  );
                })}
              </TableBody>
            </Table>
          </div>

          {data.totalPages > 1 && (
            <div className="flex items-center justify-between pt-2">
              <p className="text-sm text-muted-foreground">
                Page {data.page} of {data.totalPages}
              </p>
              <div className="flex gap-2">
                {data.page > 1 ? (
                  <Link
                    href={buildOrdersHref({
                      status: data.status,
                      sort: data.sort,
                      page: data.page - 1,
                    })}
                    className={cn(
                      buttonVariants({ variant: "outline", size: "sm" })
                    )}
                  >
                    Previous
                  </Link>
                ) : (
                  <span
                    className={cn(
                      buttonVariants({ variant: "outline", size: "sm" }),
                      "pointer-events-none opacity-50"
                    )}
                  >
                    Previous
                  </span>
                )}
                {data.page < data.totalPages ? (
                  <Link
                    href={buildOrdersHref({
                      status: data.status,
                      sort: data.sort,
                      page: data.page + 1,
                    })}
                    className={cn(
                      buttonVariants({ variant: "outline", size: "sm" })
                    )}
                  >
                    Next
                  </Link>
                ) : (
                  <span
                    className={cn(
                      buttonVariants({ variant: "outline", size: "sm" }),
                      "pointer-events-none opacity-50"
                    )}
                  >
                    Next
                  </span>
                )}
              </div>
            </div>
          )}
        </>
      )}
    </div>
  );
}
