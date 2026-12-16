import { notFound, redirect } from "next/navigation";
import React from "react";

import { auth } from "../../../../auth";
import { getOrderById } from "@/lib/actions/order.actions";
import PaymentForm from "./payment-form";
import { getOrCreateStripePaymentIntent } from "@/lib/order-payment";
import { hasPermission } from "@/lib/rbac";

export const metadata = {
  title: "Payment",
};

const CheckoutPaymentPage = async (props: {
  params: Promise<{
    id: string;
  }>;
}) => {
  const params = await props.params;

  const { id } = params;

  const order = await getOrderById(id);
  if (!order) notFound();
  if (order.isCancelled) redirect(`/account/orders/${order._id}`);

  const session = await auth();

  let client_secret = null;
  // Only the order's owner gets a payment intent (staff may view the order, not pay it).
  if (session?.user?.id) {
    const intent = await getOrCreateStripePaymentIntent(order, session.user.id);
    client_secret = intent?.clientSecret ?? null;
  }

  return (
    <PaymentForm
      order={order}
      paypalClientId={process.env.PAYPAL_CLIENT_ID || "sb"}
      clientSecret={client_secret}
      isAdmin={hasPermission(session?.user?.role, "orders:manage")}
    />
  );
};

export default CheckoutPaymentPage;
