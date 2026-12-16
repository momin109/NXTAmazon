"use client";

import { useState } from "react";
import Image from "next/image";
import Link from "next/link";
import { useRouter } from "next/navigation";

import { Badge } from "@/components/ui/badge";
import { Card, CardContent } from "@/components/ui/card";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { IOrder } from "@/lib/db/models/order.model";
import { cn, formatCurrency, formatDateTime } from "@/lib/utils";
import { Button, buttonVariants } from "@/components/ui/button";
import { cancelMyOrder } from "@/lib/actions/order.actions";
import { toast } from "@/hooks/use-toast";
import ProductPrice from "../product/product-price";

export default function OrderDetailsForm({
  order,
  isOwner = true,
}: {
  order: IOrder;
  isAdmin: boolean;
  isOwner?: boolean;
}) {
  const router = useRouter();
  const [confirmingCancel, setConfirmingCancel] = useState(false);
  const [isCancelling, setIsCancelling] = useState(false);
  const [cancelError, setCancelError] = useState<string | null>(null);
  const [cancelledLocally, setCancelledLocally] = useState(false);
  const {
    shippingAddress,
    items,
    itemsPrice,
    taxPrice,
    shippingPrice,
    totalPrice,
    paymentMethod,
    paymentResult,
    isPaid,
    paidAt,
    isDelivered,
    isCancelled: orderCancelled,
    cancelReason,
    codConfirmedAt,
    isRefunded,
    refundedAt,
    refundAmount,
    deliveredAt,
    expectedDeliveryDate,
  } = order;
  const isCancelled = orderCancelled || cancelledLocally;
  const canCustomerCancel =
    isOwner && !isPaid && !isDelivered && !isCancelled && !codConfirmedAt;
  const hasPartialRefund =
    !isRefunded &&
    (paymentResult?.status === "PARTIALLY_REFUNDED" || (refundAmount ?? 0) > 0);

  const handleConfirmCancel = async () => {
    if (isCancelling) return;
    setIsCancelling(true);
    setCancelError(null);
    try {
      const res = await cancelMyOrder(order._id);
      if (!res.success) {
        setCancelError(res.message);
        toast({ description: res.message, variant: "destructive" });
        return;
      }
      setCancelledLocally(true);
      setConfirmingCancel(false);
      toast({ description: res.message });
      router.refresh();
    } finally {
      setIsCancelling(false);
    }
  };

  return (
    <div className="grid md:grid-cols-3 md:gap-5">
      <div className="overflow-x-auto md:col-span-2 space-y-4">
        {isCancelled && (
          <div
            role="alert"
            className="rounded-md border border-destructive/30 bg-destructive/10 p-4 text-sm text-destructive"
          >
            <strong>This order was cancelled.</strong>{" "}
            {cancelReason ? `${cancelReason}.` : ""}
          </div>
        )}
        <Card>
          <CardContent className="p-4 gap-4">
            <h2 className="text-xl pb-4">Shipping Address</h2>
            <p>
              {shippingAddress.fullName} {shippingAddress.phone}
            </p>
            <p>
              {shippingAddress.street}, {shippingAddress.city},{" "}
              {shippingAddress.province}, {shippingAddress.postalCode},{" "}
              {shippingAddress.country}{" "}
            </p>

            {isDelivered ? (
              <Badge>
                Delivered at {formatDateTime(deliveredAt!).dateTime}
              </Badge>
            ) : (
              <div>
                {" "}
                <Badge variant="destructive">Not delivered</Badge>
                <div>
                  Expected delivery at{" "}
                  {formatDateTime(expectedDeliveryDate!).dateTime}
                </div>
              </div>
            )}
          </CardContent>
        </Card>
        <Card>
          <CardContent className="p-4 gap-4 space-y-2">
            <h2 className="text-xl pb-2">Payment Method</h2>
            <p>{paymentMethod}</p>
            <div className="flex flex-wrap gap-2">
              {isPaid ? (
                <Badge>Paid at {formatDateTime(paidAt!).dateTime}</Badge>
              ) : paymentResult?.status === "FAILED" && !isCancelled ? (
                <Badge variant="destructive">Payment failed</Badge>
              ) : (
                <Badge variant="destructive">Not paid</Badge>
              )}
              {isRefunded && (
                <Badge variant="secondary">
                  Refunded
                  {typeof refundAmount === "number"
                    ? ` (${formatCurrency(refundAmount)})`
                    : ""}
                </Badge>
              )}
              {hasPartialRefund && (
                <Badge variant="secondary">
                  Partially refunded
                  {typeof refundAmount === "number"
                    ? ` (${formatCurrency(refundAmount)})`
                    : ""}
                </Badge>
              )}
            </div>
            {refundedAt && (
              <p className="text-xs text-muted-foreground">
                Refund recorded at {formatDateTime(refundedAt).dateTime}
              </p>
            )}
          </CardContent>
        </Card>
        <Card>
          <CardContent className="p-4   gap-4">
            <h2 className="text-xl pb-4">Order Items</h2>
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Item</TableHead>
                  <TableHead>Quantity</TableHead>
                  <TableHead>Price</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {items.map((item) => (
                  <TableRow key={item.slug}>
                    <TableCell>
                      <Link
                        href={`/product/${item.slug}`}
                        className="flex items-center"
                      >
                        <Image
                          src={item.image}
                          alt={item.name}
                          width={50}
                          height={50}
                        ></Image>
                        <span className="px-2">{item.name}</span>
                      </Link>
                    </TableCell>
                    <TableCell>
                      <span className="px-2">{item.quantity}</span>
                    </TableCell>
                    <TableCell className="text-right">${item.price}</TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </CardContent>
        </Card>
      </div>
      <div>
        <Card>
          <CardContent className="p-4  space-y-4 gap-4">
            <h2 className="text-xl pb-4">Order Summary</h2>
            <div className="flex justify-between">
              <div>Items</div>
              <div>
                {" "}
                <ProductPrice price={itemsPrice} plain />
              </div>
            </div>
            <div className="flex justify-between">
              <div>Tax</div>
              <div>
                {" "}
                <ProductPrice price={taxPrice} plain />
              </div>
            </div>
            <div className="flex justify-between">
              <div>Shipping</div>
              <div>
                {" "}
                <ProductPrice price={shippingPrice} plain />
              </div>
            </div>
            <div className="flex justify-between">
              <div>Total</div>
              <div>
                {" "}
                <ProductPrice price={totalPrice} plain />
              </div>
            </div>

            {!isPaid && !isCancelled && ["Stripe", "PayPal"].includes(paymentMethod) && (
              <Link
                className={cn(buttonVariants(), "w-full")}
                href={`/checkout/${order._id}`}
              >
                Pay Order
              </Link>
            )}

            {canCustomerCancel && (
              <div className="space-y-2 pt-2 border-t">
                {cancelError && (
                  <p
                    role="alert"
                    className="rounded-md border border-destructive/30 bg-destructive/10 p-2 text-xs text-destructive"
                  >
                    {cancelError}
                  </p>
                )}
                {confirmingCancel ? (
                  <div
                    role="dialog"
                    aria-modal="false"
                    aria-label="Confirm order cancellation"
                    className="space-y-2 rounded-md border border-destructive/30 bg-destructive/5 p-3"
                  >
                    <p className="text-xs text-muted-foreground">
                      Are you sure you want to cancel this order? This action cannot be undone.
                    </p>
                    <div className="flex flex-col gap-2 sm:flex-row">
                      <Button
                        type="button"
                        variant="destructive"
                        size="sm"
                        disabled={isCancelling}
                        onClick={handleConfirmCancel}
                        className="w-full sm:w-auto"
                      >
                        {isCancelling ? "Cancelling..." : "Confirm cancellation"}
                      </Button>
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        disabled={isCancelling}
                        onClick={() => {
                          setConfirmingCancel(false);
                          setCancelError(null);
                        }}
                        className="w-full sm:w-auto"
                      >
                        Keep order
                      </Button>
                    </div>
                  </div>
                ) : (
                  <Button
                    type="button"
                    variant="outline"
                    className="w-full text-destructive hover:text-destructive"
                    onClick={() => setConfirmingCancel(true)}
                  >
                    Cancel Order
                  </Button>
                )}
              </div>
            )}
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
