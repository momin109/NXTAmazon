/**
 * Decides whether a Google sign-in may proceed. Pure function so it can be tested
 * without Google: the caller supplies the Google profile and the matching local user.
 */
export type OAuthDecision =
  | { allowed: true }
  | { allowed: false; reason: "email_not_verified" | "blocked" };

export function evaluateGoogleSignIn(
  profile: { email?: string | null; email_verified?: boolean | null } | null | undefined,
  existingUser: { isBlocked?: boolean } | null | undefined
): OAuthDecision {
  // Only trust e-mail addresses Google itself has verified.
  if (!profile?.email || profile.email_verified !== true) {
    return { allowed: false, reason: "email_not_verified" };
  }
  if (existingUser?.isBlocked) return { allowed: false, reason: "blocked" };
  return { allowed: true };
}
