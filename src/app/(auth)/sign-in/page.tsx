import { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";

// import { auth } from '@/auth'
import SeparatorWithOr from "@/components/shared/separator-or";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";

import CredentialsSignInForm from "./credentials-signin-form";
import { Button } from "@/components/ui/button";
import { APP_NAME } from "@/lib/constants";
import { auth } from "../../../../auth";
import { GoogleSignInForm } from "./google-signin-form";
import { safeCallbackUrl } from "@/lib/safe-redirect";

const AUTH_ERRORS: Record<string, string> = {
  OAuthAccountNotLinked:
    "This email is already registered with a password. Sign in with your email and password instead.",
  AccessDenied: "Access denied. Your account may be disabled.",
};

export const metadata: Metadata = {
  title: "Sign In",
};

export default async function SignIn(props: {
  searchParams: Promise<{
    callbackUrl: string;
    error?: string;
  }>;
}) {
  const searchParams = await props.searchParams;

  const callbackUrl = safeCallbackUrl(searchParams.callbackUrl);
  const errorMessage = searchParams.error
    ? (AUTH_ERRORS[searchParams.error] ?? "Unable to sign in. Please try again.")
    : null;

  const session = await auth();
  if (session) {
    return redirect(callbackUrl);
  }

  return (
    <div className="w-full">
      <Card>
        <CardHeader>
          <CardTitle className="text-2xl">Sign In</CardTitle>
        </CardHeader>
        <CardContent>
          {errorMessage && (
            <p
              role="alert"
              className="mb-4 rounded-md border border-destructive/30 bg-destructive/10 p-3 text-sm text-destructive"
            >
              {errorMessage}
            </p>
          )}
          <div>
            <CredentialsSignInForm />
          </div>
          <SeparatorWithOr />
          <div className="mt-4">
            <GoogleSignInForm />
          </div>
        </CardContent>
      </Card>
      <SeparatorWithOr>New to {APP_NAME}?</SeparatorWithOr>

      <Link href={`/sign-up?callbackUrl=${encodeURIComponent(callbackUrl)}`}>
        <Button className="w-full" variant="outline">
          Create your {APP_NAME} account
        </Button>
      </Link>
    </div>
  );
}
