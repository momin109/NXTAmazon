import { NextRequest, NextResponse } from "next/server";
import type Stripe from "stripe";
import { getStripe } from "@/lib/stripe";

import { sendPurchaseReceipt } from "../../../../../emails";
import Order from "@/lib/db/models/order.model";
import { connectToDatabase } from "@/lib/db";
import { isObjectId, round2 } from "@/lib/utils";
import { amountMatchesOrder, markOrderPaid } from "@/lib/order-payment";
import { raiseAlert } from "@/lib/alerts";

async function findOrderForStripeEvent(
  orderId: string | undefined,
  paymentIntentId: string | Stripe.PaymentIntent | null | undefined
) {
  if (isObjectId(orderId)) {
    const byId = await Order.findById(orderId);
    if (byId) return byId;
  }
  const piId =
    typeof paymentIntentId === "string"
      ? paymentIntentId
      : paymentIntentId?.id;
  if (piId) {
    return Order.findOne({ stripePaymentIntentId: piId });
  }
  return null;
}

export async function POST(req: NextRequest) {
  const secret = process.env.STRIPE_WEBHOOK_SECRET;
  const signature = req.headers.get("stripe-signature");
  if (!secret || !signature) {
    return new NextResponse("Bad Request", { status: 400 });
  }

  let stripe: Stripe;
  try {
    stripe = getStripe();
  } catch {
    return new NextResponse("Stripe is not configured", { status: 503 });
  }

  let event: Stripe.Event;
  try {
    // Signature verification: rejects anything not sent by Stripe.
    event = stripe.webhooks.constructEvent(await req.text(), signature, secret);
  } catch {
    return new NextResponse("Invalid signature", { status: 400 });
  }

  await connectToDatabase();

  if (event.type === "payment_intent.payment_failed") {
    const pi = event.data.object as Stripe.PaymentIntent;
    const order = await findOrderForStripeEvent(pi.metadata?.orderId, pi.id);
    if (!order || order.isPaid) {
      return NextResponse.json({ received: true });
    }
    await Order.updateOne(
      { _id: order._id, isPaid: false, isCancelled: { $ne: true } },
      {
        $set: {
          paymentResult: {
            id: pi.id,
            status: "FAILED",
            email_address:
              pi.last_payment_error?.payment_method?.billing_details?.email ?? "",
            pricePaid: "0",
          },
        },
      }
    );
    return NextResponse.json({ message: "Recorded failed payment attempt" });
  }

  if (event.type === "charge.refunded") {
    const charge = event.data.object as Stripe.Charge;
    const order = await findOrderForStripeEvent(
      charge.metadata?.orderId,
      charge.payment_intent
    );
    if (!order || order.paymentMethod !== "Stripe") {
      return NextResponse.json({ received: true });
    }
    const amountRefundedCents =
      typeof charge.amount_refunded === "number" &&
      Number.isFinite(charge.amount_refunded)
        ? charge.amount_refunded
        : 0;
    if (amountRefundedCents <= 0) {
      return NextResponse.json({ received: true });
    }

    const orderId = String(order._id);
    const refundAmount = round2(amountRefundedCents / 100);
    const chargeAmountCents =
      typeof charge.amount === "number" && Number.isFinite(charge.amount)
        ? charge.amount
        : 0;
    const isFullRefund =
      Boolean(charge.refunded) ||
      (chargeAmountCents > 0 && amountRefundedCents >= chargeAmountCents);

    // Monotonic update: never overwrite a higher cumulative refundAmount on out-of-order/duplicate events.
    const updated = await Order.findOneAndUpdate(
      {
        _id: orderId,
        $or: [
          { refundAmount: { $exists: false } },
          { refundAmount: null },
          { refundAmount: { $lt: refundAmount } },
        ],
      },
      {
        $set: {
          isRefunded: isFullRefund,
          refundedAt: new Date(),
          refundAmount,
          "paymentResult.status": isFullRefund ? "REFUNDED" : "PARTIALLY_REFUNDED",
        },
      },
      { new: true }
    );
    if (updated) {
      const currency = (charge.currency || "usd").toUpperCase();
      await raiseAlert({
        type: "payment_refunded",
        severity: "warning",
        orderId,
        dedupeKey: `stripe_refund:${orderId}:${charge.id}:${amountRefundedCents}`,
        message: `Stripe charge ${charge.id} for order ${orderId} was ${
          isFullRefund ? "fully refunded" : "partially refunded"
        } (cumulative ${refundAmount.toFixed(2)} ${currency}).`,
      });
    }
    return NextResponse.json({ message: "Refund recorded" });
  }

  if (event.type === "charge.dispute.created") {
    const dispute = event.data.object as Stripe.Dispute;
    const order = await findOrderForStripeEvent(
      dispute.metadata?.orderId,
      dispute.payment_intent
    );
    const orderId = order ? String(order._id) : undefined;
    await raiseAlert({
      type: "payment_disputed",
      severity: "critical",
      orderId,
      dedupeKey: `stripe_dispute:${dispute.id}`,
      message: `Stripe dispute ${dispute.id} (${(dispute.amount / 100).toFixed(2)} ${dispute.currency.toUpperCase()}, reason: ${dispute.reason}) opened${orderId ? ` for order ${orderId}` : ""}.`,
    });
    return NextResponse.json({ message: "Dispute alert recorded" });
  }

  if (event.type !== "charge.succeeded") return new NextResponse();

  const charge = event.data.object as Stripe.Charge;
  const orderId = charge.metadata?.orderId;
  if (!isObjectId(orderId)) {
    return new NextResponse("Bad Request", { status: 400 });
  }

  const order = await Order.findById(orderId);
  if (order == null) {
    return new NextResponse("Bad Request", { status: 400 });
  }
  if (order.isPaid) {
    return NextResponse.json({ message: "Order already paid" });
  }

  // Money arrived for an order that was cancelled: it must be refunded by a human.
  if (order.isCancelled) {
    await raiseAlert({
      type: "payment_on_cancelled_order",
      orderId,
      dedupeKey: `cancelled_payment:${orderId}:${charge.id}`,
      message: `Stripe charge ${charge.id} (${(charge.amount / 100).toFixed(2)} ${charge.currency.toUpperCase()}) succeeded for order ${orderId}, which was CANCELLED. Refund it in the Stripe dashboard.`,
    });
    return NextResponse.json({
      message: "Order is cancelled; refund required, admin alerted",
    });
  }

  const chargePiId =
    typeof charge.payment_intent === "string"
      ? charge.payment_intent
      : charge.payment_intent?.id;
  const intentMatches =
    !order.stripePaymentIntentId ||
    !chargePiId ||
    order.stripePaymentIntentId === chargePiId;

  // Never mark an order as paid unless what was charged matches the order.
  if (
    order.paymentMethod !== "Stripe" ||
    !charge.paid ||
    charge.status !== "succeeded" ||
    !intentMatches ||
    !amountMatchesOrder(order, charge.amount / 100, charge.currency)
  ) {
    await raiseAlert({
      type: "payment_amount_mismatch",
      orderId,
      dedupeKey: `stripe_mismatch:${orderId}:${charge.id}`,
      message: `Stripe charge ${charge.id} for order ${orderId} was rejected: charged ${charge.amount} ${charge.currency}, expected ${Math.round(order.totalPrice * 100)} usd (payment method on order: ${order.paymentMethod}). The order was NOT marked paid; check Stripe and refund or fix manually.`,
    });
    return new NextResponse("Payment does not match order", { status: 400 });
  }

  const paidOrder = await markOrderPaid(orderId, {
    id: event.id,
    status: "COMPLETED",
    email_address: charge.billing_details.email ?? "",
    pricePaid: (charge.amount / 100).toFixed(2),
  });

  if (paidOrder) {
    try {
      await sendPurchaseReceipt({ order: paidOrder });
    } catch (err) {
      console.log("email error", err);
    }
  }
  return NextResponse.json({
    message: "updateOrderToPaid was successful",
  });
}
