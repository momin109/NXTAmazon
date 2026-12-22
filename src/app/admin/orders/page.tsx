import { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { ShoppingBag } from "lucide-react";

import { Badge } from "@/components/ui/badge";
import { Button, buttonVariants } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import {
  getAdminOrders,
  type AdminOrderListItem,
} from "@/lib/actions/admin/order.actions";
import { AuthError, requirePermission } from "@/lib/auth/guards";
import { COD_METHOD } from "@/lib/order-lifecycle";
import {
  cn,
  formatCurrency,
  formatDateTime,
  formatError,
  formatId,
} from "@/lib/utils";
import {
  ADMIN_ORDER_PAYMENT_FILTERS,
  ADMIN_ORDER_SORTS,
  ADMIN_ORDER_STATUS_FILTERS,
} from "@/lib/validator";

export const metadata: Metadata = {
  title: "Admin Orders",
};

const PAYMENT_LABELS: Record<
  (typeof ADMIN_ORDER_PAYMENT_FILTERS)[number],
  string
> = {
  all: "All Payments",
  paid: "Paid",
  unpaid: "Unpaid",
  refunded: "Refunded",
  failed: "Failed",
};

const ORDER_STATUS_LABELS: Record<
  (typeof ADMIN_ORDER_STATUS_FILTERS)[number],
  string
> = {
  all: "All Order Statuses",
  processing: "Processing",
  "cod-unconfirmed": "COD Unconfirmed",
  delivered: "Delivered",
  cancelled: "Cancelled",
  "stock-issue": "Stock Issue",
};

const SORT_LABELS: Record<(typeof ADMIN_ORDER_SORTS)[number], string> = {
  newest: "Newest",
  oldest: "Oldest",
  "total-high": "Total: High to Low",
  "total-low": "Total: Low to High",
};

function buildOrdersHref(params: {
  q?: string;
  paymentStatus?: string;
  orderStatus?: string;
  dateFrom?: string;
  dateTo?: string;
  sort?: string;
  page?: number;
}) {
  const qs = new URLSearchParams();
  if (params.q) qs.set("q", params.q);
  if (params.paymentStatus && params.paymentStatus !== "all") {
    qs.set("paymentStatus", params.paymentStatus);
  }
  if (params.orderStatus && params.orderStatus !== "all") {
    qs.set("orderStatus", params.orderStatus);
  }
  if (params.dateFrom) qs.set("dateFrom", params.dateFrom);
  if (params.dateTo) qs.set("dateTo", params.dateTo);
  if (params.sort && params.sort !== "newest") qs.set("sort", params.sort);
  if (params.page && params.page > 1) qs.set("page", String(params.page));
  const query = qs.toString();
  return query ? `/admin/orders?${query}` : "/admin/orders";
}

function getPaymentBadge(order: AdminOrderListItem) {
  const isPartialRefund =
    !order.isRefunded &&
    (order.paymentStatus === "PARTIALLY_REFUNDED" ||
      (order.refundAmount ?? 0) > 0);
  if (order.isRefunded) return <Badge variant="secondary">Refunded</Badge>;
  if (isPartialRefund) {
    return <Badge variant="secondary">Partially Refunded</Badge>;
  }
  if (order.isPaid) return <Badge>Paid</Badge>;
  if (order.paymentStatus === "FAILED") {
    return <Badge variant="destructive">Failed</Badge>;
  }
  return <Badge variant="outline">Unpaid</Badge>;
}

function getOrderStatusBadge(order: AdminOrderListItem) {
  if (order.isCancelled) return <Badge variant="destructive">Cancelled</Badge>;
  if (order.isDelivered) return <Badge>Delivered</Badge>;
  if (order.stockIssue) return <Badge variant="destructive">Stock Issue</Badge>;
  if (order.paymentMethod === COD_METHOD && !order.codConfirmedAt) {
    return <Badge variant="secondary">COD Unconfirmed</Badge>;
  }
  if (order.isPaid) return <Badge variant="secondary">Processing</Badge>;
  if (order.paymentMethod !== COD_METHOD) {
    return <Badge variant="outline">Awaiting Payment</Badge>;
  }
  return <Badge variant="secondary">Processing</Badge>;
}

export default async function AdminOrdersPage(props: {
  searchParams: Promise<{
    q?: string;
    paymentStatus?: string;
    orderStatus?: string;
    dateFrom?: string;
    dateTo?: string;
    sort?: string;
    page?: string;
  }>;
}) {
  try {
    await requirePermission("orders:manage");
  } catch (err) {
    if (err instanceof AuthError && err.status === 401) {
      redirect("/sign-in?callbackUrl=/admin/orders");
    }
    redirect("/");
  }

  const searchParams = await props.searchParams;
  let data: Awaited<ReturnType<typeof getAdminOrders>> | null = null;
  let filterError: string | null = null;

  try {
    data = await getAdminOrders({
      q: searchParams.q,
      paymentStatus: searchParams.paymentStatus,
      orderStatus: searchParams.orderStatus,
      dateFrom: searchParams.dateFrom,
      dateTo: searchParams.dateTo,
      sort: searchParams.sort,
      page: searchParams.page,
    });
  } catch (error) {
    filterError = formatError(error);
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="text-2xl font-bold tracking-tight">Orders</h1>
          <p className="text-sm text-muted-foreground">
            {data
              ? `${data.totalOrders} ${data.totalOrders === 1 ? "order" : "orders"} found`
              : "Invalid filter parameters"}
          </p>
        </div>
        {(searchParams.q ||
          searchParams.paymentStatus ||
          searchParams.orderStatus ||
          searchParams.dateFrom ||
          searchParams.dateTo ||
          searchParams.sort) && (
          <Link
            href="/admin/orders"
            className={cn(
              buttonVariants({ variant: "outline", size: "sm" }),
              "self-start sm:self-auto"
            )}
          >
            Clear filters
          </Link>
        )}
      </div>

      <Card className="rounded-xl shadow-xs">
        <CardContent className="p-4">
          <form
            action="/admin/orders"
            method="GET"
            className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-6"
          >
            <Input
              name="q"
              defaultValue={searchParams.q ?? ""}
              placeholder="Order ID, customer name or email..."
              className="lg:col-span-2"
            />
            <select
              name="paymentStatus"
              defaultValue={data?.paymentStatus ?? "all"}
              aria-label="Filter by payment status"
              className="h-9 rounded-md border border-input bg-background px-3 text-sm"
            >
              {ADMIN_ORDER_PAYMENT_FILTERS.map((p) => (
                <option key={p} value={p}>
                  {PAYMENT_LABELS[p]}
                </option>
              ))}
            </select>
            <select
              name="orderStatus"
              defaultValue={data?.orderStatus ?? "all"}
              aria-label="Filter by order status"
              className="h-9 rounded-md border border-input bg-background px-3 text-sm"
            >
              {ADMIN_ORDER_STATUS_FILTERS.map((s) => (
                <option key={s} value={s}>
                  {ORDER_STATUS_LABELS[s]}
                </option>
              ))}
            </select>
            <Input
              type="date"
              name="dateFrom"
              defaultValue={searchParams.dateFrom ?? ""}
              aria-label="From date"
            />
            <Input
              type="date"
              name="dateTo"
              defaultValue={searchParams.dateTo ?? ""}
              aria-label="To date"
            />
            <div className="flex gap-2 sm:col-span-2 lg:col-span-6 lg:justify-end">
              <select
                name="sort"
                defaultValue={data?.sort ?? "newest"}
                aria-label="Sort orders"
                className="h-9 rounded-md border border-input bg-background px-3 text-sm"
              >
                {ADMIN_ORDER_SORTS.map((s) => (
                  <option key={s} value={s}>
                    {SORT_LABELS[s]}
                  </option>
                ))}
              </select>
              <Button type="submit" size="sm" className="h-9 px-4">
                Apply
              </Button>
            </div>
          </form>
        </CardContent>
      </Card>

      {filterError ? (
        <Card className="rounded-xl shadow-xs">
          <CardContent className="space-y-3 py-10 text-center">
            <p role="alert" className="text-sm text-destructive">
              {filterError}
            </p>
            <Link
              href="/admin/orders"
              className={cn(buttonVariants({ variant: "outline", size: "sm" }))}
            >
              Reset filters
            </Link>
          </CardContent>
        </Card>
      ) : !data || data.orders.length === 0 ? (
        <Card className="rounded-xl shadow-xs">
          <CardContent className="flex flex-col items-center gap-3 py-12 text-center">
            <ShoppingBag className="h-8 w-8 text-muted-foreground" />
            <p className="text-sm text-muted-foreground">
              No orders match the current filters.
            </p>
            <Link
              href="/admin/orders"
              className={cn(buttonVariants({ variant: "outline", size: "sm" }))}
            >
              Clear filters
            </Link>
          </CardContent>
        </Card>
      ) : (
        <>
          <Card className="overflow-hidden rounded-xl shadow-xs">
            <div className="overflow-x-auto">
              <Table>
                <TableHeader>
                  <TableRow className="bg-muted/40 hover:bg-muted/40">
                    <TableHead className="pl-6">Order</TableHead>
                    <TableHead>Customer</TableHead>
                    <TableHead>Date</TableHead>
                    <TableHead>Total</TableHead>
                    <TableHead>Method</TableHead>
                    <TableHead>Payment</TableHead>
                    <TableHead>Status</TableHead>
                    <TableHead className="pr-6 text-right">Action</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {data.orders.map((order) => (
                    <TableRow key={order._id} className="hover:bg-muted/30">
                      <TableCell className="pl-6 font-mono text-xs font-medium">
                        <Link
                          href={`/admin/orders/${order._id}`}
                          className="hover:underline"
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
                      <TableCell className="whitespace-nowrap font-semibold tabular-nums">
                        {formatCurrency(order.totalPrice)} USD
                      </TableCell>
                      <TableCell className="whitespace-nowrap text-xs text-muted-foreground">
                        {order.paymentMethod}
                      </TableCell>
                      <TableCell>{getPaymentBadge(order)}</TableCell>
                      <TableCell>{getOrderStatusBadge(order)}</TableCell>
                      <TableCell className="pr-6 text-right">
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
          </Card>

          {data.totalPages > 1 && (
            <div className="flex items-center justify-between rounded-xl border bg-card px-4 py-3 shadow-xs">
              <p className="text-sm text-muted-foreground">
                Page{" "}
                <span className="font-medium text-foreground">{data.page}</span>{" "}
                of{" "}
                <span className="font-medium text-foreground">
                  {data.totalPages}
                </span>
              </p>
              <div className="flex gap-2">
                {data.page > 1 ? (
                  <Link
                    href={buildOrdersHref({
                      q: data.q,
                      paymentStatus: data.paymentStatus,
                      orderStatus: data.orderStatus,
                      dateFrom: data.dateFrom,
                      dateTo: data.dateTo,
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
                      q: data.q,
                      paymentStatus: data.paymentStatus,
                      orderStatus: data.orderStatus,
                      dateFrom: data.dateFrom,
                      dateTo: data.dateTo,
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
