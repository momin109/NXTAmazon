import { Metadata } from "next";
import { redirect } from "next/navigation";
import { auth } from "../../../auth";
import CheckoutForm from "./checkout-form";
import { getMyAddresses, type SavedAddress } from "@/lib/actions/user.actions";

export const metadata: Metadata = {
  title: "Checkout",
};

export default async function CheckoutPage() {
  const session = await auth();
  if (!session?.user) {
    redirect("/sign-in?callbackUrl=/checkout");
  }
  let savedAddresses: SavedAddress[] = [];
  try {
    savedAddresses = await getMyAddresses();
  } catch {
    savedAddresses = [];
  }
  return <CheckoutForm savedAddresses={savedAddresses} />;
}
