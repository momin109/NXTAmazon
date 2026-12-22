/**
 * Phase 1 integration tests. Needs a reachable MongoDB server (TEST_MONGODB_URI, default mongodb://127.0.0.1:27017) - it uses its own
 * database name (nxtamazon_phase1_test) and drops it at the end.
 *   npm run test:phase1
 */
process.env.MONGODB_URI = testMongoUri("nxtamazon_phase1_test");
process.env.RESEND_API_KEY = process.env.RESEND_API_KEY || "re_test_dummy";
process.env.AUTH_SECRET = process.env.AUTH_SECRET || "test-secret-test-secret-test-secret";

import assert from "node:assert/strict";
import { assertTestDatabase, printHint, testMongoUri } from "./helpers";
import Module from "node:module";

// auth.ts pulls in an ESM-only package that tsx (CJS) cannot load. The functions tested here never
// use the session, so stub that one module. Real login/role behaviour is covered by the HTTP tests.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const M = Module as any;
const originalLoad = M._load;
M._load = function (request: string, ...rest: unknown[]) {
  if (/(^|\/)auth$/.test(request)) return { auth: async () => null };
  return originalLoad.call(this, request, ...rest);
};
import { execFileSync } from "node:child_process";
import bcrypt from "bcryptjs";

type Result = { name: string; ok: boolean; error?: string; skipped?: string };
const results: Result[] = [];
async function test(name: string, fn: () => Promise<void> | void) {
  try {
    await fn();
    results.push({ name, ok: true });
    console.log(`  PASS  ${name}`);
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    results.push({ name, ok: false, error: msg });
    console.log(`  FAIL  ${name}\n        ${msg.split("\n")[0]}`);
  }
}
function skip(name: string, reason: string) {
  results.push({ name, ok: true, skipped: reason } as Result);
  console.log(`  SKIP  ${name}\n        ${reason}`);
}
const rejects = async (p: Promise<unknown>, re?: RegExp) => {
  try {
    await p;
  } catch (e) {
    const m = e instanceof Error ? e.message : String(e);
    if (re) assert.match(m, re);
    return;
  }
  assert.fail("expected promise to reject");
};

async function main() {
  const { connectToDatabase } = await import("../../src/lib/db");
  const mongoose = (await import("mongoose")).default;
  await connectToDatabase(process.env.MONGODB_URI);
  assertTestDatabase(mongoose.connection.name);
  await mongoose.connection.dropDatabase();

  const { normalizeRole, hasPermission, canAccessAdmin, ROLES } = await import("../../src/lib/rbac");
  const { computePricing } = await import("../../src/lib/order-pricing");
  const { NewPassword, CreateOrderInputSchema, UserSignUpSchema, UserSignInSchema } = await import("../../src/lib/validator");
  const { canAccessOrder } = await import("../../src/lib/auth/guards");
  const { amountMatchesOrder, markOrderPaid } = await import("../../src/lib/order-payment");
  const { safeCallbackUrl } = await import("../../src/lib/safe-redirect");
  const { isObjectId } = await import("../../src/lib/utils");
  const User = (await import("../../src/lib/db/models/user.model")).default;
  const Product = (await import("../../src/lib/db/models/product.model")).default;
  const Order = (await import("../../src/lib/db/models/order.model")).default;
  const { createOrderFromCart } = await import("../../src/lib/actions/order.actions");

  console.log("\n[RBAC]");
  await test("roles are exactly Admin/Manager/User", () => assert.deepEqual([...ROLES], ["Admin", "Manager", "User"]));
  await test("normalizeRole maps legacy/garbage values safely", () => {
    assert.equal(normalizeRole("admin"), "Admin");
    assert.equal(normalizeRole(" MANAGER "), "Manager");
    assert.equal(normalizeRole("user"), "User");
    assert.equal(normalizeRole(undefined), "User");
    assert.equal(normalizeRole("superuser"), "User");
    assert.equal(normalizeRole({ role: "Admin" }), "User");
  });
  await test("Admin has every permission", () => {
    for (const p of ["admin:access", "users:manage", "settings:manage", "products:manage", "orders:manage", "reports:view"] as const)
      assert.ok(hasPermission("Admin", p), p);
  });
  await test("Manager: products+orders yes; users/settings/reports no", () => {
    assert.ok(hasPermission("Manager", "admin:access"));
    assert.ok(hasPermission("Manager", "products:manage"));
    assert.ok(hasPermission("Manager", "orders:manage"));
    assert.ok(!hasPermission("Manager", "users:manage"));
    assert.ok(!hasPermission("Manager", "users:view"));
    assert.ok(!hasPermission("Manager", "settings:manage"));
    assert.ok(!hasPermission("Manager", "categories:manage"));
  });
  await test("User and unknown roles cannot access admin", () => {
    assert.ok(!canAccessAdmin("User"));
    assert.ok(!canAccessAdmin(undefined));
    assert.ok(!canAccessAdmin("superuser"));
    assert.ok(!canAccessAdmin({ role: "Admin" }));
  });
  await test("canAccessOrder: owner yes, other user no, staff yes", () => {
    const order = { user: "665f0f0f0f0f0f0f0f0f0f01" };
    assert.ok(canAccessOrder(order, { id: "665f0f0f0f0f0f0f0f0f0f01", role: "User" }));
    assert.ok(!canAccessOrder(order, { id: "665f0f0f0f0f0f0f0f0f0f02", role: "User" }));
    assert.ok(canAccessOrder(order, { id: "665f0f0f0f0f0f0f0f0f0f02", role: "Manager" }));
    assert.ok(canAccessOrder(order, { id: "665f0f0f0f0f0f0f0f0f0f02", role: "Admin" }));
    assert.ok(canAccessOrder({ user: { _id: "665f0f0f0f0f0f0f0f0f0f01" } }, { id: "665f0f0f0f0f0f0f0f0f0f01", role: "User" }));
  });

  console.log("\n[Validation / helpers]");
  await test("NewPassword rejects weak passwords", () => {
    for (const bad of ["123456", "short1A", "alllowercase1", "ALLUPPERCASE1", "NoNumbersHere", "a".repeat(73) + "A1"])
      assert.ok(!NewPassword.safeParse(bad).success, bad);
    assert.ok(NewPassword.safeParse("Str0ngPassw0rd").success);
  });
  await test("sign-up enforces strong password; sign-in still accepts legacy passwords", () => {
    assert.ok(!UserSignUpSchema.safeParse({ name: "Jo", email: "a@b.co", password: "123456", confirmPassword: "123456" }).success);
    assert.ok(UserSignUpSchema.safeParse({ name: "Jo", email: "a@b.co", password: "Str0ngPassw0rd", confirmPassword: "Str0ngPassw0rd" }).success);
    assert.ok(UserSignInSchema.safeParse({ email: "a@b.co", password: "123456" }).success);
  });
  await test("safeCallbackUrl blocks open redirects", () => {
    assert.equal(safeCallbackUrl("/checkout"), "/checkout");
    for (const bad of ["https://evil.com", "//evil.com", "/\\evil.com", "javascript:alert(1)", ""])
      assert.equal(safeCallbackUrl(bad), "/", bad);
  });
  await test("isObjectId is strict", () => {
    assert.ok(isObjectId("665f0f0f0f0f0f0f0f0f0f01"));
    assert.ok(!isObjectId("123456789012")); // 12 chars: mongoose.isValidObjectId would accept
    assert.ok(!isObjectId({ $ne: null }));
  });
  await test("CreateOrderInputSchema strips client prices/totals and rejects bad input", () => {
    const base = {
      items: [{ product: "665f0f0f0f0f0f0f0f0f0f01", clientId: "c1", quantity: 2, price: 0.01, name: "hacked" }],
      shippingAddress: { fullName: "A", street: "s", city: "c", postalCode: "1", province: "p", phone: "1", country: "US" },
      paymentMethod: "PayPal", totalPrice: 0.01, itemsPrice: 0.01,
    };
    const parsed = CreateOrderInputSchema.parse(base);
    assert.equal((parsed.items[0] as Record<string, unknown>).price, undefined);
    assert.equal((parsed as Record<string, unknown>).totalPrice, undefined);
    assert.ok(!CreateOrderInputSchema.safeParse({ ...base, items: [{ ...base.items[0], quantity: 0 }] }).success);
    assert.ok(!CreateOrderInputSchema.safeParse({ ...base, items: [{ ...base.items[0], product: "not-an-id" }] }).success);
    assert.ok(!CreateOrderInputSchema.safeParse({ ...base, items: [] }).success);
  });

  console.log("\n[Pricing]");
  await test("computePricing: items/shipping/tax/total", () => {
    const p = computePricing({ items: [{ price: 10, quantity: 2 }], hasShippingAddress: true, deliveryDateIndex: 1 });
    assert.equal(p.itemsPrice, 20);
    assert.equal(p.shippingPrice, 6.9);
    assert.equal(p.taxPrice, 3);
    assert.equal(p.totalPrice, 29.9);
  });
  await test("computePricing: free shipping over threshold on 5-day option", () => {
    const p = computePricing({ items: [{ price: 40, quantity: 1 }], hasShippingAddress: true });
    assert.equal(p.shippingPrice, 0);
    assert.equal(p.totalPrice, 46);
  });
  await test("computePricing: no address -> shipping/tax undefined", () => {
    const p = computePricing({ items: [{ price: 10, quantity: 1 }], hasShippingAddress: false });
    assert.equal(p.shippingPrice, undefined);
    assert.equal(p.taxPrice, undefined);
    assert.equal(p.totalPrice, 10);
  });

  console.log("\n[Database: user model + migration]");
  await test("password hidden by default and absent from JSON", async () => {
    const hash = await bcrypt.hash("Str0ngPassw0rd", 4);
    const u = await User.create({ name: "Hidden", email: "Hidden@Example.com", password: hash });
    assert.equal(u.email, "hidden@example.com"); // lowercased
    assert.equal(u.role, "User");
    assert.equal(u.isBlocked, false);
    assert.equal((JSON.parse(JSON.stringify(u)) as Record<string, unknown>).password, undefined);
    const plain = await User.findOne({ email: "hidden@example.com" });
    assert.equal(plain?.password, undefined);
    const withPw = await User.findOne({ email: "hidden@example.com" }).select("+password");
    assert.ok(withPw?.password && (await bcrypt.compare("Str0ngPassw0rd", withPw.password)));
  });
  await test("role enum rejects invalid values", async () => {
    await rejects(User.create({ name: "X", email: "x1@example.com", role: "superadmin" } as never), /not a valid enum|`superadmin`/i);
    await rejects(User.create({ name: "X", email: "x2@example.com", role: "admin" } as never), /valid enum|`admin`/i);
  });
  await test("migrate-roles normalizes legacy roles (run as the real script)", async () => {
    const col = User.collection;
    await col.insertMany([
      { name: "L1", email: "l1@example.com", role: "admin" },
      { name: "L2", email: "l2@example.com", role: "USER" },
      { name: "L3", email: "l3@example.com" },
      { name: "L4", email: "l4@example.com", role: "Manager", isBlocked: true },
    ]);
    const tsxCli = require.resolve("tsx/cli");
    const out = execFileSync(process.execPath, [tsxCli, "scripts/migrate-roles.ts"], { env: process.env, encoding: "utf8" });
    assert.match(out, /Roles normalized: 3/);
    const byEmail = async (e: string) => col.findOne({ email: e });
    assert.equal((await byEmail("l1@example.com"))?.role, "Admin");
    assert.equal((await byEmail("l2@example.com"))?.role, "User");
    assert.equal((await byEmail("l3@example.com"))?.role, "User");
    assert.equal((await byEmail("l4@example.com"))?.role, "Manager");
    assert.equal((await byEmail("l4@example.com"))?.isBlocked, true); // untouched
    assert.equal((await byEmail("l1@example.com"))?.isBlocked, false);
    // idempotent
    const again = execFileSync(process.execPath, [tsxCli, "scripts/migrate-roles.ts"], { env: process.env, encoding: "utf8" });
    assert.match(again, /Roles normalized: 0\. isBlocked added: 0/);
  });

  console.log("\n[Server-side order creation]");
  const owner = await User.create({ name: "Owner", email: "owner@example.com", password: "x" });
  const mk = (over: Record<string, unknown> = {}) =>
    Product.create({
      name: "Test Shirt", slug: `test-shirt-${Math.random().toString(36).slice(2)}`, category: "T-Shirts",
      images: ["/images/p11-1.jpg"], brand: "Nike", description: "d", price: 10, listPrice: 12, countInStock: 3,
      sizes: ["S", "M"], colors: ["Red"], isPublished: true, ...over,
    });
  const address = { fullName: "A B", street: "1 Main", city: "NYC", postalCode: "10001", province: "NY", phone: "123", country: "US" };
  const cartOf = (product: { _id: unknown }, over: Record<string, unknown> = {}, itemOver: Record<string, unknown> = {}) =>
    ({
      items: [{ clientId: "c1", product: String(product._id), name: "HACKED", slug: "hacked", category: "X", image: "/x.jpg", price: 0.01, countInStock: 999, quantity: 2, size: "M", color: "Red", ...itemOver }],
      itemsPrice: 0.02, taxPrice: 0, shippingPrice: 0, totalPrice: 0.02, paymentMethod: "PayPal",
      shippingAddress: address, deliveryDateIndex: 1, expectedDeliveryDate: new Date("2001-01-01"), ...over,
    }) as never;

  const p1 = await mk();
  await test("client price/total/name/date are ignored; DB values used", async () => {
    const before = Date.now();
    const o = await createOrderFromCart(cartOf(p1), String(owner._id));
    assert.equal(o.items[0].price, 10);
    assert.equal(o.items[0].name, "Test Shirt");
    assert.equal(o.items[0].slug, p1.slug);
    assert.equal(o.itemsPrice, 20);
    assert.equal(o.shippingPrice, 6.9);
    assert.equal(o.taxPrice, 3);
    assert.equal(o.totalPrice, 29.9);
    assert.ok(o.expectedDeliveryDate.getTime() > before + 2 * 86400000); // 3 days out, not 2001
    assert.equal(String(o.user), String(owner._id));
    assert.equal(o.isPaid, false);
  });
  await test("rejects quantity above stock (and sums lines of the same product)", async () => {
    await rejects(createOrderFromCart(cartOf(p1, {}, { quantity: 4 }), String(owner._id)), /Only 1 of "Test Shirt"/);
    const two = cartOf(p1) as unknown as { items: unknown[] };
    two.items.push({ ...(two.items[0] as object), clientId: "c2", size: "S", quantity: 2 });
    await rejects(createOrderFromCart(two as never, String(owner._id)), /Only 1 of/);
  });
  await test("rejects out-of-stock, unpublished and missing products", async () => {
    const oos = await mk({ countInStock: 0 });
    await rejects(createOrderFromCart(cartOf(oos), String(owner._id)), /out of stock/);
    const hidden = await mk({ isPublished: false });
    await rejects(createOrderFromCart(cartOf(hidden), String(owner._id)), /no longer available/);
    await rejects(createOrderFromCart(cartOf({ _id: "665f0f0f0f0f0f0f0f0f0f99" }), String(owner._id)), /no longer available/);
  });
  await test("rejects invalid size/colour, payment method, delivery option, quantity 0, bad ids", async () => {
    await rejects(createOrderFromCart(cartOf(p1, {}, { size: "XXL" }), String(owner._id)), /Size "XXL"/);
    await rejects(createOrderFromCart(cartOf(p1, {}, { color: "Pink" }), String(owner._id)), /Color "Pink"/);
    await rejects(createOrderFromCart(cartOf(p1, { paymentMethod: "Bitcoin" }), String(owner._id)), /Invalid payment method/);
    await rejects(createOrderFromCart(cartOf(p1, { deliveryDateIndex: 9 }), String(owner._id)), /Invalid delivery option/);
    await rejects(createOrderFromCart(cartOf(p1, {}, { quantity: 0 }), String(owner._id)), /at least 1/);
    await rejects(createOrderFromCart(cartOf(p1, {}, { product: "{$ne:null}" }), String(owner._id)), /Invalid MongoDB ID/);
    await rejects(createOrderFromCart(cartOf(p1, { shippingAddress: undefined }), String(owner._id)));
  });
  await test("stock IS reserved at order creation (3 in stock - 2 ordered = 1; failed attempts took nothing)", async () => {
    assert.equal((await Product.findById(p1._id))?.countInStock, 1);
  });

  console.log("\n[Payment verification]");
  await test("amountMatchesOrder: exact cents, USD only", () => {
    const o = { totalPrice: 29.9 };
    assert.ok(amountMatchesOrder(o, "29.90", "USD"));
    assert.ok(amountMatchesOrder(o, 29.9, "usd"));
    assert.ok(!amountMatchesOrder(o, "0.01", "USD"));
    assert.ok(!amountMatchesOrder(o, "29.89", "USD"));
    assert.ok(!amountMatchesOrder(o, "29.90", "EUR"));
    assert.ok(!amountMatchesOrder(o, "abc", "USD"));
    assert.ok(!amountMatchesOrder(o, undefined, "USD"));
    assert.ok(!amountMatchesOrder(o, "29.90", undefined));
  });
  // FerretDB (a MongoDB look-alike used when no real MongoDB is available) does NOT guarantee
  // single-document atomicity for conditional updates, so this property can only be verified on MongoDB.
  const atomicName = "markOrderPaid is atomic/idempotent (10 concurrent calls -> exactly one winner)";
  const atomicBody = async () => {
    const o = await createOrderFromCart(cartOf(p1, {}, { quantity: 1 }), String(owner._id));
    const pr = { id: "pi_1", status: "COMPLETED", email_address: "o@example.com", pricePaid: "x" };
    const res = await Promise.all(Array.from({ length: 10 }, () => markOrderPaid(String(o._id), pr)));
    assert.equal(res.filter(Boolean).length, 1);
    const saved = await Order.findById(o._id);
    assert.equal(saved?.isPaid, true);
    assert.equal(saved?.paymentResult?.pricePaid, "x"); // pricePaid is now actually stored
    assert.ok(saved?.paidAt);
    assert.equal(await markOrderPaid(String(o._id), pr), null);
  };
  if (process.env.DB_IS_FERRETDB === "1") {
    skip(atomicName, "needs real MongoDB: FerretDB does not guarantee atomic conditional updates (reproduced with the raw driver)");
  } else {
    await test(atomicName, atomicBody);
  }

  assertTestDatabase(mongoose.connection.name);
  await mongoose.connection.dropDatabase();
  await mongoose.disconnect();

  const failed = results.filter((r) => !r.ok);
  const skipped = results.filter((r) => r.skipped).length;
  console.log(`\n${results.length - failed.length - skipped} passed, ${failed.length} failed, ${skipped} skipped (of ${results.length})`);
  if (failed.length) {
    console.log("FAILED:\n" + failed.map((f) => ` - ${f.name}: ${f.error}`).join("\n"));
    process.exit(1);
  }
  process.exit(0);
}
main().catch((e) => {
  console.error("Test run crashed:", e);
  printHint(e);
  process.exit(1);
});
