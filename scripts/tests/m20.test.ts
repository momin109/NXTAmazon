/**
 * Milestone 2.0 tests: the upgraded e-mail stack (resend, @react-email/components) against a LOCAL fake of
 * Resend's HTTP API, and the dependency audit gate. No MongoDB needed.
 *   npm run test:m20
 */
const PORT = 4020;
process.env.RESEND_API_KEY = "re_fake_key_for_tests";
process.env.RESEND_BASE_URL = `http://127.0.0.1:${PORT}`;
process.env.NEXT_PUBLIC_SERVER_URL = "http://localhost:3000";

import assert from "node:assert/strict";
import http from "node:http";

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
    console.log(`  FAIL  ${name}\n        ${msg.split("\n").slice(0, 4).join(" | ")}`);
  }
}

type Seen = { auth?: string; body: Record<string, unknown> };
const seen: Seen[] = [];
let respondWith: { status: number; json: unknown } = { status: 200, json: { id: "fake-email-id" } };
const fakeResend = http.createServer((req, res) => {
  let raw = "";
  req.on("data", (c) => (raw += c));
  req.on("end", () => {
    if (req.method === "POST" && req.url === "/emails") {
      seen.push({ auth: req.headers.authorization, body: JSON.parse(raw || "{}") });
      res.writeHead(respondWith.status, { "content-type": "application/json" });
      return res.end(JSON.stringify(respondWith.json));
    }
    res.writeHead(404).end("{}");
  });
});

async function main() {
  await new Promise<void>((r) => fakeResend.listen(PORT, "127.0.0.1", r));
  const emails = await import("../../emails/index");
  const Receipt = (await import("../../emails/purchase-receipt")).default as unknown as {
    PreviewProps: { order: Record<string, unknown> };
  };
  const order = { ...Receipt.PreviewProps.order, _id: "665f0f0f0f0f0f0f0f0f0f01" } as never;

  console.log("\n[Resend SDK v6 + @react-email/components v1 vs a local fake of the Resend API]");
  await test("sendAdminAlert: sends from/to/subject/text with the Bearer API key", async () => {
    seen.length = 0; respondWith = { status: 200, json: { id: "a1" } };
    await emails.sendAdminAlert({ to: ["ops@example.com", "oncall@example.com"], subject: "[CRITICAL] x", text: "line 1\nline 2" });
    assert.equal(seen.length, 1);
    assert.equal(seen[0].auth, "Bearer re_fake_key_for_tests");
    assert.deepEqual(seen[0].body.to, ["ops@example.com", "oncall@example.com"]);
    assert.equal(seen[0].body.subject, "[CRITICAL] x");
    assert.equal(seen[0].body.text, "line 1\nline 2");
    assert.match(String(seen[0].body.from), /<.+@.+>/);
  });
  await test("sendAdminAlert: an API error is thrown (so the alert is retried later)", async () => {
    respondWith = { status: 422, json: { name: "validation_error", statusCode: 422, message: "The `to` field is invalid." } };
    await assert.rejects(emails.sendAdminAlert({ to: ["bad"], subject: "s", text: "t" }), /invalid/i);
  });
  await test("sendPurchaseReceipt: renders the React template to HTML with real order data", async () => {
    seen.length = 0; respondWith = { status: 200, json: { id: "r1" } };
    await emails.sendPurchaseReceipt({ order: { ...(order as object), user: { email: "buyer@example.com" } } as never });
    assert.equal(seen.length, 1);
    const b = seen[0].body as { html?: string; to?: string | string[]; subject?: string };
    assert.deepEqual([b.to].flat(), ["buyer@example.com"]);
    assert.match(String(b.subject), /Order\s+Confirmation/);
    const html = String(b.html);
    assert.ok(html.length > 1000, "html should be a full document");
    // The template shows order id, date, amounts and the item lines (it has never shown the address / method).
    for (const must of ["Purchase Receipt", "Order ID", "665f0f0f0f0f0f0f0f0f0f01", "Product 1", "$100.00", "Tax", "Shipping", "Total"]) assert.ok(html.includes(must), `missing "${must}"`);
    assert.ok(!/undefined|\[object Object\]|NaN/.test(html.replace(/<style[\s\S]*?<\/style>/g, "")), "template leaked a bad value");
  });
  await test("sendPurchaseReceipt: an API error is now thrown instead of silently ignored", async () => {
    respondWith = { status: 403, json: { name: "restricted_api_key", statusCode: 403, message: "This API key is restricted." } };
    await assert.rejects(emails.sendPurchaseReceipt({ order: { ...(order as object), user: { email: "buyer@example.com" } } as never }), /restricted/i);
  });
  await test("a missing API key fails the send, not the import (lazy client)", async () => {
    const saved = process.env.RESEND_API_KEY;
    delete process.env.RESEND_API_KEY;
    try { await assert.rejects(emails.sendAdminAlert({ to: ["a@b.co"], subject: "s", text: "t" })); }
    finally { process.env.RESEND_API_KEY = saved; }
  });

  console.log("\n[zod 4: validation behaviour the app depends on]");
  const { z } = await import("zod");
  const { formatError } = await import("../../src/lib/utils");
  const v = await import("../../src/lib/validator");
  const msg = (schema: { safeParse: (x: unknown) => { success: boolean; error?: unknown } }, input: unknown) => {
    const r = schema.safeParse(input);
    assert.equal(r.success, false);
    return formatError(r.error);
  };
  await test("formatError turns a zod error into 'field: message' text instead of throwing", () => {
    const text = msg(z.object({ name: z.string().min(3, "Name too short"), n: z.number() }), { name: "a", n: "x" });
    assert.match(text, /name: Name too short/);
    assert.match(text, /n: /);
  });
  await test("nested paths are readable (items.0.quantity)", () => {
    const text = msg(v.CreateOrderInputSchema, { items: [{ product: "665f0f0f0f0f0f0f0f0f0f01", clientId: "c", quantity: 0 }], shippingAddress: {}, paymentMethod: "PayPal" });
    assert.match(text, /items\.0\.quantity: Quantity must be at least 1/);
  });
  await test("sign-up errors the user sees: weak password, mismatch, bad e-mail", () => {
    const weak = msg(v.UserSignUpSchema, { name: "Jo", email: "a@b.co", password: "123456", confirmPassword: "123456" });
    assert.match(weak, /Password must be at least 8 characters/);
    assert.match(weak, /uppercase letter/);
    assert.match(msg(v.UserSignUpSchema, { name: "Jo", email: "not-an-email", password: "Str0ngPassw0rd", confirmPassword: "Str0ngPassw0rd" }), /email/i);
    assert.match(msg(v.UserSignUpSchema, { name: "Jo", email: "a@b.co", password: "Str0ngPassw0rd", confirmPassword: "Different1" }), /Passwords don't match/);
  });
  await test("unknown keys are stripped (mass-assignment protection still works)", () => {
    const r = v.CreateOrderInputSchema.safeParse({
      items: [{ product: "665f0f0f0f0f0f0f0f0f0f01", clientId: "c", quantity: 1, price: 0.01, role: "Admin" }],
      shippingAddress: { fullName: "A", street: "s", city: "c", postalCode: "1", province: "p", phone: "1", country: "US" },
      paymentMethod: "PayPal", totalPrice: 1, isPaid: true,
    });
    assert.equal(r.success, true);
    assert.deepEqual(Object.keys((r as { data: object }).data).sort(), ["items", "paymentMethod", "shippingAddress"]);
    assert.deepEqual(Object.keys((r as { data: { items: object[] } }).data.items[0]).sort(), ["clientId", "product", "quantity"]);
  });
  await test("ADVISORY GHSA-mrhx-c7xc-m3w5: an oversized array against .max() is rejected fast with ONE issue, not validated item by item", () => {
    const big = Array.from({ length: 300_000 }, () => ({}));
    const t0 = process.hrtime.bigint();
    const r = v.CreateOrderInputSchema.safeParse({ items: big, shippingAddress: {}, paymentMethod: "PayPal" });
    const ms = Number(process.hrtime.bigint() - t0) / 1e6;
    assert.equal(r.success, false);
    const itemIssues = (r as { error: { issues: { path: unknown[] }[] } }).error.issues.filter((i) => i.path[0] === "items" && i.path.length > 1);
    console.log(`        (300000 items rejected in ${ms.toFixed(0)} ms; per-item issues: ${itemIssues.length})`);
    assert.equal(itemIssues.length, 0, "no per-item validation should happen for an array already over the limit");
    assert.ok(ms < 1000, `took ${ms} ms`);
  });

  console.log("\n[Dependency audit gate]");
  const { evaluateAudit, validateAllowlist } = await import("../audit-gate");
  const adv = (id: string, pkg: string, severity: string) => ({ via: [{ url: `https://github.com/advisories/${id}`, name: pkg, severity, title: `${pkg} issue` }] });
  const report = (vulns: Record<string, unknown>) => ({ vulnerabilities: vulns }) as never;
  const clean = report({});
  await test("a clean audit passes", () => assert.equal(evaluateAudit(clean, clean, []).ok, true));
  await test("a CRITICAL production advisory fails", () => {
    const r = report({ next: adv("GHSA-aaaa-aaaa-aaaa", "next", "critical") });
    const res = evaluateAudit(r, r, []);
    assert.equal(res.ok, false);
    assert.equal(res.failures[0].scope, "production");
  });
  await test("even a MODERATE production advisory fails", () => {
    const r = report({ glob: adv("GHSA-bbbb-bbbb-bbbb", "glob", "moderate") });
    assert.equal(evaluateAudit(r, r, []).ok, false);
  });
  await test("a HIGH dev-tooling advisory fails; a moderate one is only a warning", () => {
    const high = report({ brace: adv("GHSA-cccc-cccc-cccc", "brace-expansion", "high") });
    assert.equal(evaluateAudit(clean, high, []).ok, false);
    assert.equal(evaluateAudit(clean, high, [])!.failures[0].scope, "development");
    const mod = report({ sucrase: adv("GHSA-dddd-dddd-dddd", "sucrase", "moderate") });
    const res = evaluateAudit(clean, mod, []);
    assert.equal(res.ok, true);
    assert.equal(res.warnings.length, 1);
  });
  await test("an allow-list entry (reason + future expiry) suppresses a finding; an expired one does not", () => {
    const r = report({ glob: adv("GHSA-eeee-eeee-eeee", "glob", "high") });
    const entry = { advisory: "GHSA-eeee-eeee-eeee", package: "glob", reason: "build-time only, never reachable from a request; fix needs a major", expires: "2026-12-31" };
    const ok = evaluateAudit(r, r, [entry], new Date("2026-11-20"));
    assert.equal(ok.ok, true);
    assert.equal(ok.suppressed.length, 1);
    assert.equal(evaluateAudit(r, r, [entry], new Date("2027-01-15")).ok, false);
  });
  await test("an allow-list entry without a real reason or a valid date is itself a failure", () => {
    assert.equal(validateAllowlist([{ advisory: "X", package: "p", reason: "ok", expires: "2026-12-31" }]).length, 1);
    assert.equal(validateAllowlist([{ advisory: "X", package: "p", reason: "a sufficiently long written reason", expires: "soon" }]).length, 1);
    assert.equal(validateAllowlist([{ advisory: "X", package: "p", reason: "a sufficiently long written reason", expires: "2026-12-31" }]).length, 0);
    const r = report({ glob: adv("GHSA-ffff-ffff-ffff", "glob", "high") });
    assert.equal(evaluateAudit(r, r, [{ advisory: "GHSA-ffff-ffff-ffff", package: "glob", reason: "nope", expires: "2099-01-01" }]).ok, false);
  });
  await test("the real audit data of the ORIGINAL Phase 1 dependency set would have FAILED this gate (5 critical production advisories)", async () => {
    const fs = await import("node:fs");
    const f = "scripts/tests/fixtures/audit-phase1-original.json";
    const data = JSON.parse(fs.readFileSync(f, "utf8"));
    const res = evaluateAudit(data.production, data.all, []);
    assert.equal(res.ok, false);
    assert.ok(res.failures.filter((x) => x.severity === "critical" && x.scope === "production").length >= 5, "expected the original critical production advisories");
  });

  fakeResend.close();
  const failed = results.filter((r) => !r.ok);
  console.log(`\n${results.length - failed.length}/${results.length} passed`);
  if (failed.length) {
    console.log("FAILED:\n" + failed.map((f) => ` - ${f.name}: ${f.error}`).join("\n"));
    process.exit(1);
  }
  process.exit(0);
}
main().catch((e) => { console.error("Test run crashed:", e); process.exit(1); });
