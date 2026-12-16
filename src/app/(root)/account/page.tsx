import { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { MapPin, PackageCheck, UserCog } from "lucide-react";

import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { getCurrentUser } from "@/lib/auth/guards";

export const metadata: Metadata = {
  title: "Your Account",
};

export default async function AccountPage() {
  const user = await getCurrentUser();
  if (!user) {
    redirect("/sign-in?callbackUrl=/account");
  }

  return (
    <div className="space-y-6">
      <div className="space-y-1">
        <h1 className="text-2xl font-bold tracking-tight">Your Account</h1>
        <p className="text-sm text-muted-foreground">
          Signed in as <span className="font-medium text-foreground">{user.name}</span> ({user.email})
        </p>
      </div>

      <div className="grid grid-cols-1 gap-4 md:grid-cols-3">
        <Link href="/account/profile" className="block group">
          <Card className="h-full transition-colors group-hover:border-primary">
            <CardHeader className="flex flex-row items-center gap-3 pb-2">
              <UserCog className="h-6 w-6 text-primary" />
              <CardTitle className="text-lg">Profile &amp; Security</CardTitle>
            </CardHeader>
            <CardContent>
              <p className="text-sm text-muted-foreground">
                View your account details, update your name, and change your password.
              </p>
            </CardContent>
          </Card>
        </Link>

        <Card className="h-full opacity-80">
          <CardHeader className="flex flex-row items-center justify-between gap-2 pb-2">
            <div className="flex items-center gap-3">
              <MapPin className="h-6 w-6 text-muted-foreground" />
              <CardTitle className="text-lg">Saved Addresses</CardTitle>
            </div>
            <Badge variant="secondary">Coming Soon</Badge>
          </CardHeader>
          <CardContent>
            <p className="text-sm text-muted-foreground">
              Manage your shipping addresses and set a default delivery location.
            </p>
          </CardContent>
        </Card>

        <Card className="h-full opacity-80">
          <CardHeader className="flex flex-row items-center justify-between gap-2 pb-2">
            <div className="flex items-center gap-3">
              <PackageCheck className="h-6 w-6 text-muted-foreground" />
              <CardTitle className="text-lg">Your Orders</CardTitle>
            </div>
            <Badge variant="secondary">Coming Soon</Badge>
          </CardHeader>
          <CardContent>
            <p className="text-sm text-muted-foreground">
              Track, filter, and manage your recent purchases and deliveries.
            </p>
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
