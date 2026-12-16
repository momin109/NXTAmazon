import type { NextAuthConfig } from "next-auth";
import { canAccessAdmin, normalizeRole } from "@/lib/rbac";

// Edge-safe config (used by middleware): no database access in here.
export default {
  providers: [],
  pages: { signIn: "/sign-in" },
  callbacks: {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    authorized({ request, auth }: any) {
      const { pathname } = request.nextUrl;

      // Admin area: must be signed in AND be Admin/Manager.
      // (Server actions / API routes / layouts re-check against the database.)
      if (/^\/admin(\/|$)/.test(pathname)) {
        if (!auth) return false; // -> redirected to /sign-in?callbackUrl=...
        if (!canAccessAdmin(auth.user?.role)) {
          return Response.redirect(new URL("/", request.nextUrl));
        }
        return true;
      }

      const protectedPaths = [/\/checkout(\/.*)?/, /\/account(\/.*)?/];
      if (protectedPaths.some((p) => p.test(pathname))) return !!auth;
      return true;
    },
    // Copies token data onto the session. Pure function, so it also works in middleware.
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    session({ session, token }: any) {
      session.user.id = token.sub as string;
      session.user.role = normalizeRole(token.role);
      session.user.name = token.name as string;
      return session;
    },
  },
} satisfies NextAuthConfig;
