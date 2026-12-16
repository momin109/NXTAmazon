import { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";

import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import ProfileForm from "@/components/shared/account/profile-form";
import ChangePasswordForm from "@/components/shared/account/change-password-form";
import { getCurrentUser } from "@/lib/auth/guards";
import { getMyProfile } from "@/lib/actions/user.actions";

export const metadata: Metadata = {
  title: "Profile & Security",
};

export default async function AccountProfilePage() {
  const user = await getCurrentUser();
  if (!user) {
    redirect("/sign-in?callbackUrl=/account/profile");
  }

  const profile = await getMyProfile();

  return (
    <div className="space-y-6">
      <nav aria-label="Breadcrumb" className="flex items-center gap-2 text-sm text-muted-foreground">
        <Link href="/account" className="hover:underline">
          Your Account
        </Link>
        <span>›</span>
        <span className="text-foreground font-medium">Profile &amp; Security</span>
      </nav>

      <div className="flex flex-col gap-1 sm:flex-row sm:items-center sm:justify-between">
        <h1 className="text-2xl font-bold tracking-tight">Profile &amp; Security</h1>
        <Badge variant="outline" className="w-fit">
          Role: {profile.role}
        </Badge>
      </div>

      <div className="grid grid-cols-1 gap-6 md:grid-cols-2">
        <Card>
          <CardHeader>
            <CardTitle>Account Details</CardTitle>
          </CardHeader>
          <CardContent>
            <ProfileForm initialName={profile.name} email={profile.email} />
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>Change Password</CardTitle>
          </CardHeader>
          <CardContent>
            {profile.hasPassword ? (
              <ChangePasswordForm />
            ) : (
              <p className="text-sm text-muted-foreground">
                You signed in with Google. Password management is handled by your Google account.
              </p>
            )}
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
