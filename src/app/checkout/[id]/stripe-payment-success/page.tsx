import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { getStripe } from "@/lib/stripe";

import { Button } from "@/components/ui/button";
import { getOrderById } from "@/lib/actions/order.actions";


export default async function SuccessPage(props: {
  params: Promise<{
    id: string;
  }>;
  searchParams: Promise<{ payment_intent: string }>;
}) {
  const params = await props.params;

  const { id } = params;

  const searchParams = await props.searchParams;
  const order = await getOrderById(id);
  if (!order) notFound();

  if (!searchParams.payment_intent) return notFound();
  const paymentIntent = await getStripe().paymentIntents.retrieve(
    searchParams.payment_intent
  );
  if (
    paymentIntent.metadata.orderId == null ||
    paymentIntent.metadata.orderId !== order._id.toString() ||
    paymentIntent.amount !== Math.round(order.totalPrice * 100) ||
    paymentIntent.currency.toLowerCase() !== "usd"
  )
    return notFound();

  const isSuccess = paymentIntent.status === "succeeded";
  if (!isSuccess) return redirect(`/checkout/${id}`);
  return (
    <div className="max-w-4xl w-full mx-auto space-y-8">
      <div className="flex flex-col gap-6 items-center ">
        <h1 className="font-bold text-2xl lg:text-3xl">
          Thanks for your purchase
        </h1>
        <div>We are now processing your order.</div>
        <Button asChild>
          <Link href={`/account/orders/${id}`}>View order</Link>
        </Button>
      </div>
    </div>
  );
}
