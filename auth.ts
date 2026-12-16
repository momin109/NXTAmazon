import { MongoDBAdapter } from "@auth/mongodb-adapter";
import bcrypt from "bcryptjs";
import CredentialsProvider from "next-auth/providers/credentials";
import Google from "next-auth/providers/google";

import NextAuth, { CredentialsSignin, type DefaultSession } from "next-auth";
import authConfig from "./auth.config";
import client from "@/lib/db/client";
import { connectToDatabase } from "@/lib/db";
import User from "@/lib/db/models/user.model";
import { BCRYPT_ROUNDS } from "@/lib/constants";
import { normalizeRole, type Role } from "@/lib/rbac";
import {
  clearRateLimit,
  consumeRateLimit,
  RATE_LIMITS,
} from "@/lib/rate-limit";
import { clientIpFromHeaders, IP_UNKNOWN } from "@/lib/client-ip";
import { evaluateGoogleSignIn } from "@/lib/auth/oauth-policy";

// Surfaces as ?error=CredentialsSignin&code=rate_limited
export class RateLimitedError extends CredentialsSignin {
  code = "rate_limited";
}

declare module "next-auth" {
  interface Session {
    user: {
      role: Role;
    } & DefaultSession["user"];
  }
}

// Used to keep response time similar whether or not the email exists.
const DUMMY_HASH =
  "$2b$12$pD6WmwgycEtHNI6f78zlIezrP3CrttjAZt/ZiNBiIiYvNAmMLhreC";

// How often (ms) a session re-reads role / blocked status from the database.
const USER_REFRESH_INTERVAL = Number(process.env.SESSION_REFRESH_MS || 60 * 1000);

export const { handlers, auth, signIn, signOut } = NextAuth({
  ...authConfig,
  pages: {
    signIn: "/sign-in",
    newUser: "/sign-up",
    error: "/sign-in",
  },
  session: {
    strategy: "jwt",
    maxAge: 30 * 24 * 60 * 60,
  },
  adapter: MongoDBAdapter(client),
  providers: [
    // SECURITY: allowDangerousEmailAccountLinking was removed. Linking a Google
    // login to an existing password account by e-mail alone allows account takeover.
    Google,
    CredentialsProvider({
      credentials: {
        email: {
          type: "email",
        },
        password: { type: "password" },
      },
      async authorize(credentials, request) {
        if (credentials == null) return null;
        const email =
          typeof credentials.email === "string"
            ? credentials.email.trim().toLowerCase()
            : "";
        const password =
          typeof credentials.password === "string" ? credentials.password : "";
        if (!email || !password) return null;

        await connectToDatabase();

        // Brute-force protection: checked BEFORE the (expensive) password hash.
        const ip = clientIpFromHeaders(request.headers);
        const accountRule = RATE_LIMITS.loginAccount(email, ip);
        const checks = [
          await consumeRateLimit(accountRule),
          await consumeRateLimit(RATE_LIMITS.loginEmail(email)),
        ];
        // Without a trustworthy IP a per-IP bucket would be shared by everybody: skip that layer.
        if (ip !== IP_UNKNOWN) {
          checks.push(await consumeRateLimit(RATE_LIMITS.loginIp(ip)));
        }
        if (checks.some((c) => !c.allowed)) throw new RateLimitedError();
        const user = await User.findOne({ email }).select("+password");

        // Always run one bcrypt comparison (timing-safe against user enumeration).
        const isMatch = await bcrypt.compare(
          password,
          user?.password || DUMMY_HASH
        );
        if (!user || !user.password || !isMatch) return null;
        if (user.isBlocked) return null; // blocked users cannot sign in

        await clearRateLimit(accountRule.key); // a correct login resets this account's counter

        // Upgrade old low-cost hashes transparently.
        if (bcrypt.getRounds(user.password) < BCRYPT_ROUNDS) {
          const newHash = await bcrypt.hash(password, BCRYPT_ROUNDS);
          await User.updateOne({ _id: user._id }, { $set: { password: newHash } });
        }

        return {
          id: user._id.toString(),
          name: user.name,
          email: user.email,
          role: normalizeRole(user.role),
        };
      },
    }),
  ],
  callbacks: {
    ...authConfig.callbacks,

    async signIn({ account, profile }) {
      if (account?.provider === "google") {
        await connectToDatabase();
        const existing = profile?.email
          ? await User.findOne({ email: profile.email.toLowerCase() }).select(
              "isBlocked"
            )
          : null;
        return evaluateGoogleSignIn(profile, existing).allowed;
      }
      return true;
    },

    jwt: async ({ token, user, trigger, session }) => {
      const now = Date.now();

      if (user) {
        // Fresh sign-in: load the authoritative record.
        await connectToDatabase();
        const dbUser = await User.findById(user.id).select(
          "name email role isBlocked"
        );
        if (!dbUser || dbUser.isBlocked) return null;

        const role = normalizeRole(dbUser.role);
        const name = dbUser.name || dbUser.email.split("@")[0];
        // Users created by the Google adapter have no role / name yet.
        if (dbUser.role !== role || !dbUser.name) {
          await User.updateOne({ _id: dbUser._id }, { $set: { role, name } });
        }
        token.sub = dbUser._id.toString();
        token.name = name;
        token.role = role;
        token.checkedAt = now;
        return token;
      }

      if (session?.user?.name && trigger === "update") {
        token.name = session.user.name;
      }

      // Periodically re-validate: role changes apply and blocked/deleted users are signed out.
      const checkedAt = typeof token.checkedAt === "number" ? token.checkedAt : 0;
      if (token.sub && now - checkedAt > USER_REFRESH_INTERVAL) {
        await connectToDatabase();
        const dbUser = await User.findById(token.sub).select(
          "name role isBlocked"
        );
        if (!dbUser || dbUser.isBlocked) return null;
        token.role = normalizeRole(dbUser.role);
        token.name = dbUser.name || token.name;
        token.checkedAt = now;
      }
      return token;
    },
  },
});
