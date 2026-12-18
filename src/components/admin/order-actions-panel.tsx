"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { toast } from "@/hooks/use-toast";
import {
  cancelAdminOrder,
  confirmAdminCodOrder,
  markAdminOrderDelivered,
  resolveAdminOrderStockIssue,
  type AdminOrderDetail,
} from "@/lib/actions/admin/order.actions";
import { COD_METHOD } from "@/lib/order-lifecycle";

export default function OrderActionsPanel({
  order,
  isAdmin,
}: {
  order: AdminOrderDetail;
  isAdmin: boolean;
}) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);

  const [showCancelBox, setShowCancelBox] = useState(false);
  const [cancelReason, setCancelReason] = useState("");
  const [confirmPaidCancel, setConfirmPaidCancel] = useState(false);

  const [showStockIssueBox, setShowStockIssueBox] = useState(false);
  const [stockNote, setStockNote] = useState("");
  const [stockCancelOrder, setStockCancelOrder] = useState(false);

  const canConfirmCod =
    order.paymentMethod === COD_METHOD &&
    !order.isCancelled &&
    !order.isDelivered &&
    !order.codConfirmedAt;

  const canMarkDelivered =
    !order.isCancelled &&
    !order.isDelivered &&
    !order.stockIssue &&
    (order.isPaid || order.paymentMethod === COD_METHOD);

  const canCancel =
    !order.isCancelled &&
    !order.isDelivered &&
    (!order.isPaid || isAdmin);

  const canResolveStockIssue = order.stockIssue && isAdmin;

  const runAction = async (
    fn: () => Promise<{ success: boolean; message: string }>
  ) => {
    if (busy) return;
    setBusy(true);
    setErrorMessage(null);
    setStatusMessage(null);
    try {
      const res = await fn();
      if (!res.success) {
        setErrorMessage(res.message);
        toast({ description: res.message, variant: "destructive" });
        return false;
      }
      setStatusMessage(res.message);
      toast({ description: res.message });
      router.refresh();
      return true;
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-3 border-t pt-4">
      <h3 className="text-sm font-semibold">Staff Actions</h3>

      {errorMessage && (
        <p
          role="alert"
          className="rounded-md border border-destructive/30 bg-destructive/10 p-2.5 text-xs text-destructive"
        >
          {errorMessage}
        </p>
      )}
      {statusMessage && (
        <p
          role="status"
          className="rounded-md border border-green-600/30 bg-green-600/10 p-2.5 text-xs text-green-700"
        >
          {statusMessage}
        </p>
      )}

      {canConfirmCod && (
        <Button
          type="button"
          variant="outline"
          className="w-full"
          disabled={busy}
          onClick={() => runAction(() => confirmAdminCodOrder(order._id))}
        >
          {busy ? "Processing..." : "Confirm COD Order"}
        </Button>
      )}

      {canMarkDelivered && (
        <Button
          type="button"
          className="w-full"
          disabled={busy}
          onClick={() => runAction(() => markAdminOrderDelivered(order._id))}
        >
          {busy ? "Processing..." : "Mark as Delivered"}
        </Button>
      )}

      {canCancel && (
        <div className="space-y-2">
          {showCancelBox ? (
            <div className="space-y-2 rounded-md border border-destructive/30 bg-destructive/5 p-3">
              {order.isPaid && (
                <p className="text-xs font-medium text-destructive">
                  Warning: This order is PAID. Cancelling releases stock only — it does NOT issue a Stripe or PayPal refund automatically.
                </p>
              )}
              <Input
                value={cancelReason}
                onChange={(e) => setCancelReason(e.target.value)}
                placeholder="Cancellation reason (required)"
                aria-label="Cancellation reason"
                disabled={busy}
              />
              {order.isPaid && (
                <label className="flex items-center gap-2 text-xs cursor-pointer">
                  <input
                    type="checkbox"
                    checked={confirmPaidCancel}
                    onChange={(e) => setConfirmPaidCancel(e.target.checked)}
                    disabled={busy}
                  />
                  <span>I understand I must refund the customer in Stripe/PayPal</span>
                </label>
              )}
              <div className="flex flex-wrap gap-2">
                <Button
                  type="button"
                  size="sm"
                  variant="destructive"
                  disabled={
                    busy ||
                    cancelReason.trim().length < 3 ||
                    (order.isPaid && !confirmPaidCancel)
                  }
                  onClick={async () => {
                    const ok = await runAction(() =>
                      cancelAdminOrder({
                        orderId: order._id,
                        reason: cancelReason,
                        confirmPaidCancel: order.isPaid ? confirmPaidCancel : undefined,
                      })
                    );
                    if (ok) {
                      setShowCancelBox(false);
                      setCancelReason("");
                      setConfirmPaidCancel(false);
                    }
                  }}
                >
                  {busy ? "Cancelling..." : "Confirm Cancel"}
                </Button>
                <Button
                  type="button"
                  size="sm"
                  variant="ghost"
                  disabled={busy}
                  onClick={() => {
                    setShowCancelBox(false);
                    setErrorMessage(null);
                  }}
                >
                  Keep Order
                </Button>
              </div>
            </div>
          ) : (
            <Button
              type="button"
              variant="outline"
              className="w-full text-destructive hover:text-destructive"
              disabled={busy}
              onClick={() => setShowCancelBox(true)}
            >
              {order.isPaid ? "Cancel Paid Order (Admin)" : "Cancel Order"}
            </Button>
          )}
        </div>
      )}

      {canResolveStockIssue && (
        <div className="space-y-2">
          {showStockIssueBox ? (
            <div className="space-y-2 rounded-md border p-3">
              <p className="text-xs text-muted-foreground">
                Resolving verifies stock availability (or cancels the order) and closes open stock-issue alerts.
              </p>
              <Input
                value={stockNote}
                onChange={(e) => setStockNote(e.target.value)}
                placeholder="Resolution note (e.g., restocked 2 units)"
                aria-label="Stock issue resolution note"
                disabled={busy}
              />
              <label className="flex items-center gap-2 text-xs cursor-pointer">
                <input
                  type="checkbox"
                  checked={stockCancelOrder}
                  onChange={(e) => setStockCancelOrder(e.target.checked)}
                  disabled={busy}
                />
                <span>Cancel order instead of reserving stock</span>
              </label>
              <div className="flex flex-wrap gap-2">
                <Button
                  type="button"
                  size="sm"
                  disabled={busy || stockNote.trim().length < 2}
                  onClick={async () => {
                    const ok = await runAction(() =>
                      resolveAdminOrderStockIssue({
                        orderId: order._id,
                        note: stockNote,
                        cancelOrder: stockCancelOrder,
                      })
                    );
                    if (ok) {
                      setShowStockIssueBox(false);
                      setStockNote("");
                      setStockCancelOrder(false);
                    }
                  }}
                >
                  {busy ? "Resolving..." : "Confirm Resolve"}
                </Button>
                <Button
                  type="button"
                  size="sm"
                  variant="ghost"
                  disabled={busy}
                  onClick={() => setShowStockIssueBox(false)}
                >
                  Cancel
                </Button>
              </div>
            </div>
          ) : (
            <Button
              type="button"
              variant="destructive"
              className="w-full"
              disabled={busy}
              onClick={() => setShowStockIssueBox(true)}
            >
              Resolve Stock Issue
            </Button>
          )}
        </div>
      )}

      {!canConfirmCod &&
        !canMarkDelivered &&
        !canCancel &&
        !canResolveStockIssue && (
          <p className="text-xs text-muted-foreground">
            No further actions available for this order.
          </p>
        )}
    </div>
  );
}
