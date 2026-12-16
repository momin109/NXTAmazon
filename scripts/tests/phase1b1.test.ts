/**
 * Phase 1B.1 tests: Customer profile read/update, mass-assignment protection,
 * password change for credentials vs OAuth-only accounts, and rate limiting.
 * Needs a REAL MongoDB:   npm run test:phase1b1
 */
process.env.MONGODB_URI = testMongoUri("nxtamazon_phase1b1_test");
process.env.AUTH_SECRET = "test-secret-test-secret-test-secret";
process.env.BCRYPT_ROUNDS = "4";

import assert from "node:assert/strict";
import Module from "node:module";
import bcrypt from "bcryptjs";
import { assertTestDatabase, printHint, testMongoUri } from "./helpers";

let currentSession: { user: { id: string } } | null = null;

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const M = Module as any;
const originalLoad = M._load;
M._load = function (request: string, ...rest: unknown[]) {
  if (/(^|\/)auth$/.test(request)) {
    return {
      auth: async () => currentSession,
      signIn: async () => undefined,
      signOut: async () => undefined,
    };
  }
  if (request === "next/cache") return { revalidatePath() {} };
  if (request === "next/headers") return { headers: async () => new Headers() };
  if (request === "next/navigation") return { redirect() {} };
  return originalLoad.call(this, request, ...rest);
};

type Result = { name: string; ok: boolean; error?: string };
const results: Result[] = [];
async function test(name: string, fn: () => Promise<void> | void) {
  try {
    await fn();
    results.push({ name, ok: true });
    console.log(`  PASS  ${name}`);
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    results.push({ name, ok: false, error: msg });
    console.log(`  FAIL  ${name}\n        ${msg.split("\n").slice(0, 3).join(" | ")}`);
  }
}

async function main() {
  const { connectToDatabase } = await import("../../src/lib/db");
  const mongoose = (await import("mongoose")).default;
  await connectToDatabase(process.env.MONGODB_URI);
  assertTestDatabase(mongoose.connection.name);
  await mongoose.connection.dropDatabase();

  const User = (await import("../../src/lib/db/models/user.model")).default;
  const userActions = await import("../../src/lib/actions/user.actions");

  const credHash = await bcrypt.hash("OldPass123", 4);
  const credUser = await User.create({
    name: "Alice Cred",
    email: "alice1b1@example.com",
    role: "User",
    isBlocked: false,
    password: credHash,
  });

  const oauthUser = await User.create({
    name: "Bob OAuth",
    email: "bob1b1@example.com",
    role: "User",
    isBlocked: false,
  });

  await test("Profile read requires authentication", async () => {
    currentSession = null;
    await assert.rejects(() => userActions.getMyProfile(), /signed in/i);
  });

  await test("Unauthenticated profile update is rejected", async () => {
    currentSession = null;
    const res = await userActions.updateMyProfile({ name: "Hacker" });
    assert.equal(res.success, false);
    assert.match(res.message, /signed in/i);
  });

  await test("Profile read returns safe profile without password hash", async () => {
    currentSession = { user: { id: String(credUser._id) } };
    const profile = await userActions.getMyProfile();
    assert.equal(profile.name, "Alice Cred");
    assert.equal(profile.email, "alice1b1@example.com");
    assert.equal(profile.hasPassword, true);
    assert.equal("password" in profile, false);
  });

  await test("Profile update changes only name and ignores role/email/isBlocked", async () => {
    currentSession = { user: { id: String(credUser._id) } };
    const maliciousInput = {
      name: "Alice Updated",
      email: "hacked@example.com",
      role: "Admin",
      isBlocked: true,
    } as unknown as { name: string };

    const res = await userActions.updateMyProfile(maliciousInput);
    assert.equal(res.success, true);
    assert.equal(res.data?.name, "Alice Updated");
    assert.equal("password" in (res.data ?? {}), false);

    const dbUser = await User.findById(credUser._id);
    assert.equal(dbUser?.name, "Alice Updated");
    assert.equal(dbUser?.email, "alice1b1@example.com");
    assert.equal(dbUser?.role, "User");
    assert.equal(dbUser?.isBlocked, false);
  });

  await test("Password change rejects incorrect current password", async () => {
    currentSession = { user: { id: String(credUser._id) } };
    const res = await userActions.changeMyPassword({
      currentPassword: "WrongPassword1",
      newPassword: "NewPass123",
      confirmNewPassword: "NewPass123",
    });
    assert.equal(res.success, false);
    assert.match(res.message, /incorrect/i);
  });

  await test("Password change succeeds with correct current password", async () => {
    currentSession = { user: { id: String(credUser._id) } };
    const res = await userActions.changeMyPassword({
      currentPassword: "OldPass123",
      newPassword: "NewPass123",
      confirmNewPassword: "NewPass123",
    });
    assert.equal(res.success, true);

    const dbUser = await User.findById(credUser._id).select("+password");
    assert.ok(dbUser?.password);
    assert.equal(await bcrypt.compare("NewPass123", dbUser.password), true);
  });

  await test("OAuth-only account password change is rejected cleanly", async () => {
    currentSession = { user: { id: String(oauthUser._id) } };
    const profile = await userActions.getMyProfile();
    assert.equal(profile.hasPassword, false);

    const res = await userActions.changeMyPassword({
      currentPassword: "AnyPassword1",
      newPassword: "NewPass123",
      confirmNewPassword: "NewPass123",
    });
    assert.equal(res.success, false);
    assert.match(res.message, /Google sign-in/i);
  });

  await test("Password change enforces rate limiting", async () => {
    currentSession = { user: { id: String(credUser._id) } };
    let rateLimited = false;
    for (let i = 0; i < 6; i++) {
      const res = await userActions.changeMyPassword({
        currentPassword: "WrongPassword1",
        newPassword: "NewPass123",
        confirmNewPassword: "NewPass123",
      });
      if (/too many requests/i.test(res.message)) {
        rateLimited = true;
        break;
      }
    }
    assert.equal(rateLimited, true);
  });

  await mongoose.connection.dropDatabase();
  await mongoose.disconnect();

  const failed = results.filter((r) => !r.ok);
  console.log(`\n${results.length - failed.length}/${results.length} passed`);
  if (failed.length) process.exit(1);
}

main().catch((e) => {
  printHint(e);
  console.error("Test run crashed:", e);
  process.exit(1);
});
