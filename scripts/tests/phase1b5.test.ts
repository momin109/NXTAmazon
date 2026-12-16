/**
 * Phase 1B.5 tests: Storefront product search, category/tag filtering, sorting,
 * pagination bounds, published-only visibility, and regex escaping safety.
 * Needs a REAL MongoDB:   npm run test:phase1b5
 */
process.env.MONGODB_URI = testMongoUri("nxtamazon_phase1b5_test");

import assert from "node:assert/strict";
import { assertTestDatabase, printHint, testMongoUri } from "./helpers";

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

  const Product = (await import("../../src/lib/db/models/product.model")).default;
  const { getAllProducts } = await import("../../src/lib/actions/product.actions");

  const now = Date.now();
  await Product.insertMany([
    {
      name: "Classic Running Shoe",
      slug: "classic-running-shoe",
      category: "Shoes",
      images: ["/images/p11-1.jpg"],
      brand: "Apex",
      description: "Lightweight runner",
      price: 50,
      listPrice: 60,
      countInStock: 10,
      tags: ["best-seller"],
      isPublished: true,
      createdAt: new Date(now - 3000),
    },
    {
      name: "Pro Trail Shoe [2026]",
      slug: "pro-trail-shoe-2026",
      category: "Shoes",
      images: ["/images/p11-2.jpg"],
      brand: "Apex",
      description: "All-terrain grip (waterproof)",
      price: 120,
      listPrice: 140,
      countInStock: 5,
      tags: ["featured"],
      isPublished: true,
      createdAt: new Date(now - 2000),
    },
    {
      name: "Cotton Graphic Tee",
      slug: "cotton-graphic-tee",
      category: "T-Shirts",
      images: ["/images/p21-1.jpg"],
      brand: "Loom",
      description: "Soft cotton shirt",
      price: 20,
      listPrice: 25,
      countInStock: 15,
      tags: ["new-arrival"],
      isPublished: true,
      createdAt: new Date(now - 1000),
    },
    {
      name: "Secret Draft Shoe",
      slug: "secret-draft-shoe",
      category: "Shoes",
      images: ["/images/p11-1.jpg"],
      brand: "Hidden",
      description: "Unpublished item",
      price: 10,
      listPrice: 10,
      countInStock: 1,
      tags: ["best-seller"],
      isPublished: false,
      createdAt: new Date(now),
    },
  ]);

  await test("Published products appear and unpublished products are excluded", async () => {
    const res = await getAllProducts();
    assert.equal(res.totalProducts, 3);
    assert.equal(res.products.some((p) => p.slug === "secret-draft-shoe"), false);
  });

  await test("Keyword search matches name/brand/description and excludes unpublished", async () => {
    const res = await getAllProducts({ q: "Shoe" });
    assert.equal(res.totalProducts, 2);
    assert.equal(res.products.every((p) => p.isPublished), true);
  });

  await test("Category and tag filtering work", async () => {
    const byCat = await getAllProducts({ category: "T-Shirts" });
    assert.equal(byCat.totalProducts, 1);
    assert.equal(byCat.products[0].slug, "cotton-graphic-tee");

    const byTag = await getAllProducts({ tag: "featured" });
    assert.equal(byTag.totalProducts, 1);
    assert.equal(byTag.products[0].slug, "pro-trail-shoe-2026");
  });

  await test("Sorting works for newest, price-low-to-high, and price-high-to-low", async () => {
    const newest = await getAllProducts({ sort: "newest" });
    assert.deepEqual(
      newest.products.map((p) => p.slug),
      ["cotton-graphic-tee", "pro-trail-shoe-2026", "classic-running-shoe"]
    );

    const lowHigh = await getAllProducts({ sort: "price-low-to-high" });
    assert.deepEqual(
      lowHigh.products.map((p) => p.price),
      [20, 50, 120]
    );

    const highLow = await getAllProducts({ sort: "price-high-to-low" });
    assert.deepEqual(
      highLow.products.map((p) => p.price),
      [120, 50, 20]
    );
  });

  await test("Pagination works and clamps out-of-range or excessive limits", async () => {
    const page1 = await getAllProducts({ page: 1, limit: 2, sort: "price-low-to-high" });
    assert.equal(page1.products.length, 2);
    assert.equal(page1.totalPages, 2);
    assert.equal(page1.page, 1);

    const page2 = await getAllProducts({ page: 99, limit: 2, sort: "price-low-to-high" });
    assert.equal(page2.page, 2);
    assert.equal(page2.products.length, 1);
    assert.equal(page2.products[0].price, 120);

    const invalid = await getAllProducts({ page: "abc", limit: 9999, sort: "bad" });
    assert.equal(invalid.page, 1);
    assert.equal(invalid.limit, 9);
    assert.equal(invalid.sort, "newest");
  });

  await test("Regex special characters in q are escaped safely", async () => {
    const bracketMatch = await getAllProducts({ q: "[2026]" });
    assert.equal(bracketMatch.totalProducts, 1);
    assert.equal(bracketMatch.products[0].slug, "pro-trail-shoe-2026");

    const wildcardInput = await getAllProducts({ q: ".*" });
    assert.equal(wildcardInput.totalProducts, 0);
  });

  await test("Empty search results are handled cleanly", async () => {
    const empty = await getAllProducts({ q: "nonexistent-xyz-item" });
    assert.equal(empty.totalProducts, 0);
    assert.equal(empty.totalPages, 1);
    assert.equal(empty.products.length, 0);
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
