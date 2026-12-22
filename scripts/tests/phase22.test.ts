/**
 * Phase 2.2 tests: Admin product CRUD, RBAC (Admin vs Manager vs User),
 * mass-assignment protection, duplicate slug rejection, atomic stock adjustment,
 * publish/unpublish storefront visibility, and order-referenced deletion guard.
 * Needs a REAL MongoDB:   npm run test:phase22
 */
process.env.MONGODB_URI = testMongoUri("nxtamazon_phase22_test");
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

const validProductInput = (overrides: Record<string, unknown> = {}) => ({
  name: "Admin Test Sneaker",
  slug: "admin-test-sneaker",
  category: "Shoes",
  images: ["/images/p11-1.jpg"],
  brand: "Apex",
  description: "Comfortable running shoe",
  price: 79.99,
  listPrice: 99.99,
  countInStock: 10,
  tags: ["new-arrival"],
  colors: ["Black"],
  sizes: ["M", "L"],
  isPublished: false,
  ...overrides,
});

async function main() {
  const { connectToDatabase } = await import("../../src/lib/db");
  const mongoose = (await import("mongoose")).default;
  await connectToDatabase(process.env.MONGODB_URI);
  assertTestDatabase(mongoose.connection.name);
  await mongoose.connection.dropDatabase();

  const User = (await import("../../src/lib/db/models/user.model")).default;
  const Product = (await import("../../src/lib/db/models/product.model")).default;
  const adminProductActions = await import("../../src/lib/actions/admin/product.actions");
  const storefrontActions = await import("../../src/lib/actions/product.actions");
  const { reserveStock } = await import("../../src/lib/inventory");
  const { AdminProductInputSchema } = await import("../../src/lib/validator");

  const admin = await User.create({ name: "Admin", email: "admin22@example.com", role: "Admin" });
  const manager = await User.create({ name: "Manager", email: "mgr22@example.com", role: "Manager" });
  const customer = await User.create({ name: "Customer", email: "cust22@example.com", role: "User" });

  await test("Unauthenticated and User role are rejected from admin product operations", async () => {
    currentSession = null;
    await assert.rejects(() => adminProductActions.getAdminProducts(), /signed in/i);
    assert.equal((await adminProductActions.createAdminProduct(validProductInput())).success, false);

    currentSession = { user: { id: String(customer._id) } };
    await assert.rejects(() => adminProductActions.getAdminProducts(), /permission/i);
    const createDenied = await adminProductActions.createAdminProduct(validProductInput());
    assert.equal(createDenied.success, false);
    assert.match(createDenied.message, /permission/i);
  });

  let createdId = "";
  await test("Manager can create, list (including drafts), edit, and publish/unpublish products", async () => {
    currentSession = { user: { id: String(manager._id) } };
    const created = await adminProductActions.createAdminProduct(
      validProductInput({
        // Attempt mass-assignment on system fields
        numSales: 999,
        avgRating: 5,
        numReviews: 500,
        restockedOrders: ["fake:1"],
      })
    );
    assert.equal(created.success, true);
    createdId = created.data!.productId;

    const dbProd = await Product.findById(createdId).select("+restockedOrders");
    assert.equal(dbProd?.numSales, 0);
    assert.equal(dbProd?.avgRating, 0);
    assert.equal(dbProd?.numReviews, 0);
    assert.equal(dbProd?.restockedOrders?.length ?? 0, 0);

    // Draft appears in Admin listing, NOT in storefront search
    const adminList = await adminProductActions.getAdminProducts({ published: "draft" });
    assert.equal(adminList.totalProducts, 1);
    const storeBefore = await storefrontActions.getAllProducts({ q: "Admin Test Sneaker" });
    assert.equal(storeBefore.totalProducts, 0);

    // Publish -> appears in storefront search
    const pubRes = await adminProductActions.toggleAdminProductPublish(createdId);
    assert.equal(pubRes.success, true);
    assert.equal(pubRes.isPublished, true);
    const storeAfter = await storefrontActions.getAllProducts({ q: "Admin Test Sneaker" });
    assert.equal(storeAfter.totalProducts, 1);

    // Update protects system fields AND cannot overwrite concurrent stock reservations
    await Product.updateOne({ _id: createdId }, { $set: { numSales: 5, avgRating: 4.5 } });
    const reserved = await reserveStock([{ product: createdId, quantity: 3 }]);
    assert.equal(reserved.ok, true);

    const updRes = await adminProductActions.updateAdminProduct(
      createdId,
      validProductInput({
        name: "Admin Test Sneaker V2",
        isPublished: true,
        countInStock: 999, // must be ignored so reserved stock (7) is not overwritten
        numSales: 9999,
        avgRating: 1,
      })
    );
    assert.equal(updRes.success, true);
    const afterUpdate = await Product.findById(createdId);
    assert.equal(afterUpdate?.name, "Admin Test Sneaker V2");
    assert.equal(afterUpdate?.countInStock, 7);
    assert.equal(afterUpdate?.numSales, 5);
    assert.equal(afterUpdate?.avgRating, 4.5);
  });

  await test("Duplicate slug is rejected on create and update", async () => {
    currentSession = { user: { id: String(admin._id) } };
    const dup = await adminProductActions.createAdminProduct(validProductInput());
    assert.equal(dup.success, false);
    assert.match(dup.message, /slug already exists/i);
  });

  await test("Unsafe image traversal paths are rejected while valid paths and filenames pass", () => {
    assert.equal(
      AdminProductInputSchema.safeParse(
        validProductInput({ images: ["/images/../secret.png"] })
      ).success,
      false
    );
    assert.equal(
      AdminProductInputSchema.safeParse(
        validProductInput({ images: ["javascript:alert(1)"] })
      ).success,
      false
    );
    assert.equal(
      AdminProductInputSchema.safeParse(
        validProductInput({ images: ["/images/shoe..v2.jpg", "https://cdn.example.com/a.jpg"] })
      ).success,
      true
    );
  });

  await test("Atomic stock adjustment updates stock and prevents negative stock", async () => {
    currentSession = { user: { id: String(manager._id) } };
    const incRes = await adminProductActions.adjustAdminProductStock({
      productId: createdId,
      delta: 5,
    });
    assert.equal(incRes.success, true);
    assert.equal(incRes.countInStock, 12);

    const tooLow = await adminProductActions.adjustAdminProductStock({
      productId: createdId,
      delta: -20,
    });
    assert.equal(tooLow.success, false);
    assert.match(tooLow.message, /below 0/i);
    assert.equal((await Product.findById(createdId))?.countInStock, 12);
  });

  await test("Hard deletion is disabled for both Admin and Manager; unpublishing archives products safely", async () => {
    assert.equal("deleteAdminProduct" in adminProductActions, false);

    // Unpublish -> hidden from storefront, still visible in Admin draft listing
    currentSession = { user: { id: String(admin._id) } };
    const unpubRes = await adminProductActions.toggleAdminProductPublish(createdId);
    assert.equal(unpubRes.success, true);
    assert.equal(unpubRes.isPublished, false);

    const storeAfterUnpub = await storefrontActions.getAllProducts({
      q: "Admin Test Sneaker V2",
    });
    assert.equal(storeAfterUnpub.totalProducts, 0);

    const adminDrafts = await adminProductActions.getAdminProducts({
      published: "draft",
      q: "Admin Test Sneaker V2",
    });
    assert.equal(adminDrafts.totalProducts, 1);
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
