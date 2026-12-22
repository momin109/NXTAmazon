/**
 * Phase 2.4 tests: Admin Customer Management RBAC (Admin-only users:view and users:manage),
 * search by name/email, role & status filters, sorting, pagination bounds, safe projections,
 * block/unblock with self & last-active-Admin protection (including concurrent block attempts),
 * and role updates (User <-> Manager only, no Admin promotion, self & last-Admin protection).
 * Needs a REAL MongoDB:   npm run test:phase24
 */
process.env.MONGODB_URI = testMongoUri("nxtamazon_phase24_test");
process.env.AUTH_SECRET = "test-secret-test-secret-test-secret";

import assert from "node:assert/strict";
import Module from "node:module";
import { assertTestDatabase, printHint, testMongoUri } from "./helpers";

let currentSession: { user: { id: string } } | null = null;

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const M = Module as any;
const originalLoad = M._load;
M._load = function (request: string, ...rest: unknown[]) {
  if (/(^|\/)auth$/.test(request)) {
    return {
      auth: () => Promise.resolve(currentSession),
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
  const Product = (await import("../../src/lib/db/models/product.model")).default;
  const Order = (await import("../../src/lib/db/models/order.model")).default;
  const {
    AdminUsersQuerySchema,
    AdminUpdateUserRoleSchema,
    AdminToggleBlockUserSchema,
  } = await import("../../src/lib/validator");
  const adminUserActions = await import("../../src/lib/actions/admin/user.actions");

  const admin = await User.create({
    name: "Primary Admin",
    email: "admin24@example.com",
    role: "Admin",
    password: "$2b$10$hashedpasswordplaceholder",
  });
  const manager = await User.create({
    name: "Store Manager",
    email: "manager24@example.com",
    role: "Manager",
    password: "$2b$10$hashedpasswordplaceholder",
  });
  const alice = await User.create({
    name: "Alice Customer",
    email: "alice24@example.com",
    role: "User",
    password: "$2b$10$hashedpasswordplaceholder",
  });
  const bob = await User.create({
    name: "Bob Blocked",
    email: "bob24+vip@example.com",
    role: "User",
    isBlocked: true,
    password: "$2b$10$hashedpasswordplaceholder",
  });

  const product = await Product.create({
    name: "Customer Test Item",
    slug: "customer-test-item",
    category: "Accessories",
    images: ["/images/p11-1.jpg"],
    price: 50,
    listPrice: 60,
    brand: "TestBrand",
    description: "Test item",
    countInStock: 20,
    isPublished: true,
  });

  const shippingAddress = {
    fullName: "Alice Customer",
    street: "123 Main St",
    city: "Dhaka",
    province: "Dhaka",
    postalCode: "1200",
    country: "Bangladesh",
    phone: "01700000000",
  };

  await Order.create({
    user: alice._id,
    items: [
      {
        product: product._id,
        clientId: "c1",
        name: product.name,
        slug: product.slug,
        category: product.category,
        image: product.images[0],
        price: 50,
        quantity: 2,
        countInStock: 20,
      },
    ],
    shippingAddress,
    expectedDeliveryDate: new Date(Date.now() + 86400000),
    paymentMethod: "Stripe",
    itemsPrice: 100,
    shippingPrice: 0,
    taxPrice: 0,
    totalPrice: 100,
    isPaid: true,
    paidAt: new Date(),
  });

  await test("Validator rejects Admin role promotion and enforces pagination bounds", () => {
    const adminPromo = AdminUpdateUserRoleSchema.safeParse({
      userId: String(alice._id),
      role: "Admin",
    });
    assert.equal(adminPromo.success, false);

    const parsed = AdminUsersQuerySchema.parse({ page: "0", limit: "999" });
    assert.equal(parsed.page, 1);
    assert.equal(parsed.limit, 15);

    const parsedLower = AdminUsersQuerySchema.parse({ page: "1001", limit: "0" });
    assert.equal(parsedLower.page, 1);
    assert.equal(parsedLower.limit, 15);

    const parsedMax = AdminUsersQuerySchema.parse({ page: "2", limit: "50" });
    assert.equal(parsedMax.page, 2);
    assert.equal(parsedMax.limit, 50);

    const blockValid = AdminToggleBlockUserSchema.safeParse({
      userId: String(alice._id),
      isBlocked: true,
    });
    assert.equal(blockValid.success, true);
  });

  await test("Unauthenticated, User, and Manager are rejected from users:view and users:manage", async () => {
    currentSession = null;
    await assert.rejects(() => adminUserActions.getAdminUsers({}));

    currentSession = { user: { id: String(alice._id) } };
    await assert.rejects(() => adminUserActions.getAdminUsers({}));
    await assert.rejects(() => adminUserActions.getAdminUserById(String(bob._id)));
    const userBlockRes = await adminUserActions.setAdminUserBlocked({
      userId: String(bob._id),
      isBlocked: false,
    });
    assert.equal(userBlockRes.success, false);

    currentSession = { user: { id: String(manager._id) } };
    await assert.rejects(() => adminUserActions.getAdminUsers({}));
    await assert.rejects(() => adminUserActions.getAdminUserById(String(alice._id)));
    const mgrRoleRes = await adminUserActions.updateAdminUserRole({
      userId: String(alice._id),
      role: "Manager",
    });
    assert.equal(mgrRoleRes.success, false);
  });

  await test("Admin can list, search, filter, sort, and never receives password hashes", async () => {
    currentSession = { user: { id: String(admin._id) } };
    const all = await adminUserActions.getAdminUsers({});
    assert.equal(all.totalUsers, 4);
    for (const u of all.users) {
      assert.equal("password" in (u as unknown as Record<string, unknown>), false);
    }

    const byEmailSpecial = await adminUserActions.getAdminUsers({ q: "bob24+vip" });
    assert.equal(byEmailSpecial.totalUsers, 1);
    assert.equal(byEmailSpecial.users[0].email, "bob24+vip@example.com");

    const regexWildcard = await adminUserActions.getAdminUsers({ q: ".*" });
    assert.equal(regexWildcard.totalUsers, 0);

    const blockedOnly = await adminUserActions.getAdminUsers({ status: "blocked" });
    assert.equal(blockedOnly.totalUsers, 1);
    assert.equal(blockedOnly.users[0].email, "bob24+vip@example.com");

    const managersOnly = await adminUserActions.getAdminUsers({ role: "Manager" });
    assert.equal(managersOnly.totalUsers, 1);
    assert.equal(managersOnly.users[0].email, "manager24@example.com");

    const oldest = await adminUserActions.getAdminUsers({ sort: "oldest" });
    assert.equal(oldest.users[0].email, "admin24@example.com");
  });

  await test("Admin can view customer details with orders and without sensitive fields", async () => {
    currentSession = { user: { id: String(admin._id) } };
    const detail = await adminUserActions.getAdminUserById(String(alice._id));
    assert.ok(detail);
    assert.equal(detail.email, "alice24@example.com");
    assert.equal("password" in (detail as unknown as Record<string, unknown>), false);
    assert.equal(detail.totalOrders, 1);
    assert.equal(detail.totalSpent, 100);
    assert.equal(detail.recentOrders.length, 1);

    const invalid = await adminUserActions.getAdminUserById("not-an-objectid");
    assert.equal(invalid, null);
  });

  await test("Admin can block/unblock customer while preserving order history", async () => {
    currentSession = { user: { id: String(admin._id) } };
    const blockRes = await adminUserActions.setAdminUserBlocked({
      userId: String(alice._id),
      isBlocked: true,
    });
    assert.equal(blockRes.success, true);

    const aliceDb = await User.findById(alice._id).lean();
    assert.equal(aliceDb?.isBlocked, true);
    const aliceOrderCount = await Order.countDocuments({ user: alice._id });
    assert.equal(aliceOrderCount, 1);

    const unblockRes = await adminUserActions.setAdminUserBlocked({
      userId: String(alice._id),
      isBlocked: false,
    });
    assert.equal(unblockRes.success, true);
  });

  await test("Self-block, self-demotion (including uppercase ObjectId), and last active Admin concurrency protection", async () => {
    currentSession = { user: { id: String(admin._id) } };

    const selfBlock = await adminUserActions.setAdminUserBlocked({
      userId: String(admin._id),
      isBlocked: true,
    });
    assert.equal(selfBlock.success, false);

    const selfBlockUpper = await adminUserActions.setAdminUserBlocked({
      userId: String(admin._id).toUpperCase(),
      isBlocked: true,
    });
    assert.equal(selfBlockUpper.success, false);

    const selfDemote = await adminUserActions.updateAdminUserRole({
      userId: String(admin._id),
      role: "Manager",
    });
    assert.equal(selfDemote.success, false);

    const selfDemoteUpper = await adminUserActions.updateAdminUserRole({
      userId: String(admin._id).toUpperCase(),
      role: "Manager",
    });
    assert.equal(selfDemoteUpper.success, false);

    // Create a second active Admin so there are exactly 2 active Admins: admin and admin2
    const admin2 = await User.create({
      name: "Second Admin",
      email: "admin24_2@example.com",
      role: "Admin",
    });

    // Normal block when another active Admin remains
    const block2 = await adminUserActions.setAdminUserBlocked({
      userId: String(admin2._id),
      isBlocked: true,
    });
    assert.equal(block2.success, true);

    // Restore admin2 so both admin and admin2 are active Admins again
    const unblock2 = await adminUserActions.setAdminUserBlocked({
      userId: String(admin2._id),
      isBlocked: false,
    });
    assert.equal(unblock2.success, true);

    // Concurrent requests attempting to block the last two active Admins
    currentSession = { user: { id: String(admin._id) } };
    const pBlock2 = adminUserActions.setAdminUserBlocked({
      userId: String(admin2._id),
      isBlocked: true,
    });
    currentSession = { user: { id: String(admin2._id) } };
    const pBlock1 = adminUserActions.setAdminUserBlocked({
      userId: String(admin._id),
      isBlocked: true,
    });
    const blockResults = await Promise.all([pBlock2, pBlock1]);
    assert.equal(blockResults.filter((r) => r.success).length, 1);
    assert.equal(blockResults.filter((r) => !r.success).length, 1);
    assert.equal(
      await User.countDocuments({ role: "Admin", isBlocked: { $ne: true } }),
      1
    );

    // Restore both Admins to active
    const survivingAdmin = blockResults[0].success ? admin : admin2;
    const blockedAdmin = blockResults[0].success ? admin2 : admin;
    currentSession = { user: { id: String(survivingAdmin._id) } };
    const restoreRes = await adminUserActions.setAdminUserBlocked({
      userId: String(blockedAdmin._id),
      isBlocked: false,
    });
    assert.equal(restoreRes.success, true);

    // Concurrent requests attempting to demote the last two active Admins
    currentSession = { user: { id: String(admin._id) } };
    const pDemote2 = adminUserActions.updateAdminUserRole({
      userId: String(admin2._id),
      role: "Manager",
    });
    currentSession = { user: { id: String(admin2._id) } };
    const pDemote1 = adminUserActions.updateAdminUserRole({
      userId: String(admin._id),
      role: "Manager",
    });
    const demoteResults = await Promise.all([pDemote2, pDemote1]);
    assert.equal(demoteResults.filter((r) => r.success).length, 1);
    assert.equal(demoteResults.filter((r) => !r.success).length, 1);
    assert.equal(
      await User.countDocuments({ role: "Admin", isBlocked: { $ne: true } }),
      1
    );

    // Re-promote demoted user back to Admin directly only for test cleanup? No, leave 1 active Admin
    // and switch currentSession to the surviving Admin for subsequent tests.
    const remainingAdmin = demoteResults[0].success ? admin : admin2;
    currentSession = { user: { id: String(remainingAdmin._id) } };

    // Create a temporary 2nd Admin to test normal demotion when another active Admin remains
    const admin3 = await User.create({
      name: "Third Admin",
      email: "admin24_3@example.com",
      role: "Admin",
    });
    const normalDemote = await adminUserActions.updateAdminUserRole({
      userId: String(admin3._id),
      role: "Manager",
    });
    assert.equal(normalDemote.success, true);

    // Confirm remaining active Admin count is 1
    const activeAdmins = await User.countDocuments({
      role: "Admin",
      isBlocked: { $ne: true },
    });
    assert.equal(activeAdmins, 1);
  });

  await test("Admin can switch role between User and Manager, but never promote to Admin", async () => {
    const activeAdmin = await User.findOne({
      role: "Admin",
      isBlocked: { $ne: true },
    }).lean();
    assert.ok(activeAdmin);
    currentSession = { user: { id: String(activeAdmin._id) } };
    const toManager = await adminUserActions.updateAdminUserRole({
      userId: String(alice._id),
      role: "Manager",
    });
    assert.equal(toManager.success, true);
    let aliceDb = await User.findById(alice._id).lean();
    assert.equal(aliceDb?.role, "Manager");

    const toUser = await adminUserActions.updateAdminUserRole({
      userId: String(alice._id),
      role: "User",
    });
    assert.equal(toUser.success, true);
    aliceDb = await User.findById(alice._id).lean();
    assert.equal(aliceDb?.role, "User");

    const toAdmin = await adminUserActions.updateAdminUserRole({
      userId: String(alice._id),
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      role: "Admin" as any,
    });
    assert.equal(toAdmin.success, false);
  });

  await test("Expired or replaced Admin governance lock prevents stale mutation and cannot release new owner's lock", async () => {
    const {
      acquireAdminGovernanceLock,
      isAdminGovernanceLockOwner,
      releaseAdminGovernanceLock,
      withAdminGovernanceLock,
      ADMIN_GOVERNANCE_LOCK,
    } = await import("../../src/lib/admin-governance-lock");
    const JobLock = (await import("../../src/lib/db/models/job-lock.model")).default;

    // 1) Short lease expires -> stale owner1 is no longer valid
    const owner1 = await acquireAdminGovernanceLock(25);
    assert.ok(owner1);
    await new Promise((r) => setTimeout(r, 45));
    assert.equal(await isAdminGovernanceLockOwner(owner1), false);

    // 2) New owner2 acquires the expired lock; stale owner1 cannot release owner2's lock
    const owner2 = await acquireAdminGovernanceLock(5000);
    assert.ok(owner2);
    assert.notEqual(owner1, owner2);
    await releaseAdminGovernanceLock(owner1);
    assert.equal(await isAdminGovernanceLockOwner(owner2), true);
    await releaseAdminGovernanceLock(owner2);

    // 3) Inside withAdminGovernanceLock, if the lock expires and is replaced mid-flight,
    // assertLockOwnership() returns false so the stale caller aborts before mutating User,
    // and its finally block does not release the replacement owner's lock.
    let replacementOwner: string | null = null;
    const outcome = await withAdminGovernanceLock(async (assertLockOwnership) => {
      await JobLock.updateOne(
        { name: ADMIN_GOVERNANCE_LOCK },
        { $set: { lockedUntil: new Date(Date.now() - 1000) } }
      );
      replacementOwner = await acquireAdminGovernanceLock(5000);
      assert.ok(replacementOwner);

      if (!(await assertLockOwnership())) {
        return { success: false, message: "Lock expired before mutation" };
      }
      await User.updateOne({ _id: alice._id }, { $set: { isBlocked: true } });
      return { success: true, message: "Should not have mutated" };
    }, 5000);

    assert.equal(outcome.success, false);
    const aliceAfter = await User.findById(alice._id).lean();
    assert.equal(Boolean(aliceAfter?.isBlocked), false);
    assert.ok(replacementOwner);
    assert.equal(await isAdminGovernanceLockOwner(replacementOwner!), true);
    await releaseAdminGovernanceLock(replacementOwner!);
  });

  await mongoose.connection.dropDatabase();
  await mongoose.disconnect();

  const failed = results.filter((r) => !r.ok);
  console.log(`\n${results.length - failed.length}/${results.length} passed`);
  if (failed.length) process.exit(1);
}

main().catch((err) => {
  console.error("Test run crashed:", err);
  printHint(err);
  process.exit(1);
});
