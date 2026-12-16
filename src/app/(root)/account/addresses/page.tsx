import { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";

import AddressesManager from "@/components/shared/account/addresses-manager";
import { getCurrentUser } from "@/lib/auth/guards";
import { getMyAddresses } from "@/lib/actions/user.actions";

export const metadata: Metadata = {
  title: "Saved Addresses",
};

export default async function AccountAddressesPage() {
  const user = await getCurrentUser();
  if (!user) {
    redirect("/sign-in?callbackUrl=/account/addresses");
  }

  const addresses = await getMyAddresses();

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
        <span className="font-medium text-foreground">Saved Addresses</span>
      </nav>

      <h1 className="text-2xl font-bold tracking-tight">Saved Addresses</h1>

      <AddressesManager initialAddresses={addresses} />
    </div>
  );
}
