/**
 * Phase 1B.2 tests: Saved addresses CRUD, default address invariants, 10-address cap,
 * legacy User.address sync, cross-user isolation, and checkout address usage.
 * Needs a REAL MongoDB:   npm run test:phase1b2
 */
process.env.MONGODB_URI = testMongoUri("nxtamazon_phase1b2_test");
process.env.AUTH_SECRET = "test-secret-test-secret-test-secret";
process.env.BCRYPT_ROUNDS = "4";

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
      auth: async () => currentSession,
      signIn: async () => undefined,
      signOut: async () => undefined,
    };
  }
  if (request === "next/cache") return { revalidatePath() {} };
  if (request === "next/headers") return { headers: async () => new Headers() };
  if (request === "next/navigation") return { redirect() {} };
  if (/(^|\/)emails$/.test(request)) {
    return {
      sendPurchaseReceipt: async () => undefined,
      sendAdminAlert: async () => undefined,
    };
  }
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

const makeAddr = (n: number, isDefault = false) => ({
  fullName: `User ${n}`,
  street: `${n}00 Main St`,
  city: "New York",
  province: "NY",
  postalCode: `1000${n}`,
  country: "USA",
  phone: `555-010${n}`,
  isDefault,
});

async function main() {
  const { connectToDatabase } = await import("../../src/lib/db");
  const mongoose = (await import("mongoose")).default;
  await connectToDatabase(process.env.MONGODB_URI);
  assertTestDatabase(mongoose.connection.name);
  await mongoose.connection.dropDatabase();

  const User = (await import("../../src/lib/db/models/user.model")).default;
  const Product = (await import("../../src/lib/db/models/product.model")).default;
  const userActions = await import("../../src/lib/actions/user.actions");
  const orderActions = await import("../../src/lib/actions/order.actions");

  const userA = await User.create({
    name: "User A",
    email: "usera1b2@example.com",
    role: "User",
  });
  const userB = await User.create({
    name: "User B",
    email: "userb1b2@example.com",
    role: "User",
  });
  const product = await Product.create({
    name: "Checkout Addr Product",
    slug: "checkout-addr-product",
    category: "Shoes",
    images: ["/images/p11-1.jpg"],
    brand: "Brand",
    description: "Desc",
    price: 40,
    listPrice: 50,
    countInStock: 10,
    isPublished: true,
    avgRating: 0,
    numReviews: 0,
    numSales: 0,
  });

  await test("Unauthenticated address access is rejected", async () => {
    currentSession = null;
    await assert.rejects(() => userActions.getMyAddresses(), /signed in/i);
    const addRes = await userActions.addMyAddress(makeAddr(1));
    assert.equal(addRes.success, false);
    assert.match(addRes.message, /signed in/i);
  });

  await test("Add address sets first as default and syncs legacy User.address", async () => {
    currentSession = { user: { id: String(userA._id) } };
    const res = await userActions.addMyAddress(makeAddr(1));
    assert.equal(res.success, true);
    assert.equal(res.data?.length, 1);
    assert.equal(res.data?.[0].isDefault, true);

    const dbUser = await User.findById(userA._id);
    assert.equal(dbUser?.address?.street, "100 Main St");
  });

  await test("Adding second address as default keeps exactly one default", async () => {
    currentSession = { user: { id: String(userA._id) } };
    const res = await userActions.addMyAddress(makeAddr(2, true));
    assert.equal(res.success, true);
    assert.equal(res.data?.length, 2);
    const defaults = res.data?.filter((a) => a.isDefault) ?? [];
    assert.equal(defaults.length, 1);
    assert.equal(defaults[0].street, "200 Main St");

    const dbUser = await User.findById(userA._id);
    assert.equal(dbUser?.address?.street, "200 Main St");
  });

  await test("Edit address updates fields and syncs legacy address", async () => {
    currentSession = { user: { id: String(userA._id) } };
    const list = await userActions.getMyAddresses();
    const def = list.find((a) => a.isDefault)!;
    const res = await userActions.updateMyAddress(def.id, {
      ...makeAddr(2, true),
      street: "202 Updated St",
    });
    assert.equal(res.success, true);
    const dbUser = await User.findById(userA._id);
    assert.equal(dbUser?.address?.street, "202 Updated St");
  });

  await test("Cross-user isolation: User B cannot update, delete, or set default on User A's address", async () => {
    currentSession = { user: { id: String(userA._id) } };
    const list = await userActions.getMyAddresses();
    const targetId = list[0].id;

    currentSession = { user: { id: String(userB._id) } };
    assert.equal((await userActions.updateMyAddress(targetId, makeAddr(9))).success, false);
    assert.equal((await userActions.deleteMyAddress(targetId)).success, false);
    assert.equal((await userActions.setDefaultAddress(targetId)).success, false);
  });

  await test("setDefaultAddress switches default and syncs legacy address", async () => {
    currentSession = { user: { id: String(userA._id) } };
    const list = await userActions.getMyAddresses();
    const nonDefault = list.find((a) => !a.isDefault)!;
    const res = await userActions.setDefaultAddress(nonDefault.id);
    assert.equal(res.success, true);
    assert.equal(res.data?.filter((a) => a.isDefault).length, 1);
    assert.equal(res.data?.find((a) => a.isDefault)?.id, nonDefault.id);

    const dbUser = await User.findById(userA._id);
    assert.equal(dbUser?.address?.street, nonDefault.street);
  });

  await test("Deleting default address promotes another remaining address as default", async () => {
    currentSession = { user: { id: String(userA._id) } };
    const list = await userActions.getMyAddresses();
    const def = list.find((a) => a.isDefault)!;
    const res = await userActions.deleteMyAddress(def.id);
    assert.equal(res.success, true);
    assert.equal(res.data?.length, 1);
    assert.equal(res.data?.[0].isDefault, true);

    const dbUser = await User.findById(userA._id);
    assert.equal(dbUser?.address?.street, res.data?.[0].street);
  });

  await test("Maximum 10 addresses per user is enforced", async () => {
    currentSession = { user: { id: String(userA._id) } };
    for (let i = 3; i <= 11; i++) {
      const r = await userActions.addMyAddress(makeAddr(i));
      assert.equal(r.success, true);
    }
    const count = (await userActions.getMyAddresses()).length;
    assert.equal(count, 10);

    const overflow = await userActions.addMyAddress(makeAddr(99));
    assert.equal(overflow.success, false);
    assert.match(overflow.message, /at most 10/i);
  });

  await test("Checkout order creation works with saved or custom shipping address without mutating saved addresses", async () => {
    currentSession = { user: { id: String(userA._id) } };
    const beforeCount = (await userActions.getMyAddresses()).length;
    const orderRes = await orderActions.createOrder({
      items: [
        {
          clientId: "c1",
          product: String(product._id),
          name: product.name,
          slug: product.slug,
          category: product.category,
          quantity: 1,
          countInStock: 10,
          image: product.images[0],
          price: 40,
        },
      ],
      itemsPrice: 40,
      totalPrice: 40,
      paymentMethod: "PayPal",
      shippingAddress: makeAddr(55),
    });
    assert.equal(orderRes.success, true);
    assert.equal((await userActions.getMyAddresses()).length, beforeCount);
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
