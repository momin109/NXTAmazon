/**
 * Preflight check for a real environment. Never prints secrets.
 *   npm run check:env
 * Verifies MongoDB, PayPal (token + a 1.00 USD order that is never approved), Stripe (key works,
 * test vs live) and the Google / Auth / webhook / cron settings. Run it on a machine with internet.
 */
import { cwd } from "process";
import { loadEnvConfig } from "@next/env";
import mongoose from "mongoose";
import Stripe from "stripe";
import { ipConfigWarnings, resolveIpConfig } from "../src/lib/client-ip";

loadEnvConfig(cwd());
const env = process.env;
type Level = "PASS" | "WARN" | "FAIL";
const rows: [Level, string, string][] = [];
const add = (l: Level, name: string, msg: string) => {
  rows.push([l, name, msg]);
  console.log(`  ${l.padEnd(4)}  ${name}: ${msg}`);
};
const has = (k: string) => !!env[k] && env[k]!.trim() !== "";

async function main() {
  console.log("\nCore");
  has("MONGODB_URI") ? add("PASS", "MONGODB_URI", "set") : add("FAIL", "MONGODB_URI", "missing");
  if (!has("AUTH_SECRET")) add("FAIL", "AUTH_SECRET", "missing (npx auth secret)");
  else if (env.AUTH_SECRET!.length < 32) add("WARN", "AUTH_SECRET", "shorter than 32 chars");
  else add("PASS", "AUTH_SECRET", "set");
  has("NEXT_PUBLIC_SERVER_URL") ? add("PASS", "NEXT_PUBLIC_SERVER_URL", env.NEXT_PUBLIC_SERVER_URL!) : add("FAIL", "NEXT_PUBLIC_SERVER_URL", "missing");
  if (env.NODE_ENV === "production" && !/^https:\/\//.test(env.NEXT_PUBLIC_SERVER_URL || "")) add("WARN", "NEXT_PUBLIC_SERVER_URL", "should be https in production");

  console.log("\nMongoDB");
  if (has("MONGODB_URI")) {
    try {
      await mongoose.connect(env.MONGODB_URI!, { serverSelectionTimeoutMS: 8000 });
      const hello = await mongoose.connection.db!.admin().command({ hello: 1 });
      add("PASS", "connection", "ping ok");
      add(hello.setName ? "PASS" : "WARN", "topology", hello.setName ? `replica set "${hello.setName}"` : "standalone (fine for this app; use a replica set / Atlas in production)");
      await mongoose.disconnect();
    } catch (e) {
      add("FAIL", "connection", (e as Error).message);
    }
  }

  console.log("\nPayPal");
  const ppBase = env.PAYPAL_API_URL || "https://api-m.sandbox.paypal.com";
  if (!has("PAYPAL_CLIENT_ID") || !has("PAYPAL_APP_SECRET")) add("WARN", "credentials", "not set (PayPal checkout disabled)");
  else {
    add(/sandbox/.test(ppBase) ? "PASS" : "WARN", "API url", /sandbox/.test(ppBase) ? `${ppBase} (sandbox)` : `${ppBase} (LIVE - real money)`);
    try {
      const basic = Buffer.from(`${env.PAYPAL_CLIENT_ID}:${env.PAYPAL_APP_SECRET}`).toString("base64");
      const t = await fetch(`${ppBase}/v1/oauth2/token`, { method: "POST", body: "grant_type=client_credentials", headers: { Authorization: `Basic ${basic}` } });
      if (!t.ok) throw new Error(`token request -> HTTP ${t.status} (wrong credentials, or sandbox keys with a live URL / vice versa)`);
      const { access_token } = (await t.json()) as { access_token: string };
      add("PASS", "authentication", "access token issued");
      const o = await fetch(`${ppBase}/v2/checkout/orders`, { method: "POST", headers: { "Content-Type": "application/json", Authorization: `Bearer ${access_token}` }, body: JSON.stringify({ intent: "CAPTURE", purchase_units: [{ amount: { currency_code: "USD", value: "1.00" } }] }) });
      add(o.status === 201 ? "PASS" : "FAIL", "create order", o.status === 201 ? "created a 1.00 USD order (never approved, so nothing is charged)" : `HTTP ${o.status}`);
    } catch (e) {
      add("FAIL", "PayPal request", (e as Error).message);
    }
  }

  console.log("\nStripe");
  if (!has("STRIPE_SECRET_KEY")) add("WARN", "STRIPE_SECRET_KEY", "not set (Stripe checkout disabled)");
  else {
    const key = env.STRIPE_SECRET_KEY!;
    const live = key.startsWith("sk_live_") || key.startsWith("rk_live_");
    add(live ? "WARN" : "PASS", "key mode", live ? "LIVE key - real money" : "test mode");
    const pk = env.NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY || "";
    if (!pk) add("FAIL", "NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY", "missing");
    else if (pk.startsWith("pk_live_") !== live) add("FAIL", "publishable key", "test/live mode does not match the secret key");
    else add("PASS", "publishable key", "matches secret key mode");
    try {
      await new Stripe(key).balance.retrieve();
      add("PASS", "API access", "key accepted by Stripe");
    } catch (e) {
      add("FAIL", "API access", (e as Error).message);
    }
    has("STRIPE_WEBHOOK_SECRET") && env.STRIPE_WEBHOOK_SECRET!.startsWith("whsec_") ? add("PASS", "STRIPE_WEBHOOK_SECRET", "set") : add("FAIL", "STRIPE_WEBHOOK_SECRET", "missing or not a whsec_ value (stripe listen / dashboard endpoint)");
  }

  console.log("\nGoogle sign-in");
  if (!has("AUTH_GOOGLE_ID") || !has("AUTH_GOOGLE_SECRET")) add("WARN", "credentials", "not set (Google sign-in will not work)");
  else {
    add(/\.apps\.googleusercontent\.com$/.test(env.AUTH_GOOGLE_ID!) ? "PASS" : "WARN", "AUTH_GOOGLE_ID", /\.apps\.googleusercontent\.com$/.test(env.AUTH_GOOGLE_ID!) ? "looks valid" : "unexpected format");
    add("PASS", "redirect URI to register", `${env.NEXT_PUBLIC_SERVER_URL || "<site url>"}/api/auth/callback/google`);
  }

  console.log("\nClient IP (rate limiting)");
  const ipCfg = resolveIpConfig(env);
  add(ipCfg.source === "none" || ipCfg.source === "unsafe-xff-first" ? "WARN" : "PASS", "IP_SOURCE", `${ipCfg.source}${ipCfg.hops ? ` (hops=${ipCfg.hops})` : ""}${ipCfg.source === "none" ? ": per-IP limits are OFF (safe). Set it for your host: docs/OPERATIONS.md section 5" : ""}`);
  for (const w of ipConfigWarnings(ipCfg, null, env)) add(/CRITICAL|Unknown|needs/.test(w) ? "FAIL" : "WARN", "IP config", w);
  add("PASS", "reminder", "after deploying, run the live check: docs/OPERATIONS.md section 5 (/api/health/client-ip)");

  console.log("\nE-mail / jobs");
  has("RESEND_API_KEY") ? add("PASS", "RESEND_API_KEY", "set") : add("WARN", "RESEND_API_KEY", "missing (receipts will fail; payments still succeed)");
  !has("CRON_SECRET") ? add("WARN", "CRON_SECRET", "missing: /api/cron/maintenance and /api/health/client-ip are disabled; abandoned orders would hold stock forever") : env.CRON_SECRET!.length < 32 ? add("FAIL", "CRON_SECRET", "shorter than 32 characters: both endpoints refuse every request (openssl rand -hex 32)") : add("PASS", "CRON_SECRET", "set: remember to configure the external scheduler (cron-job.org) to call GET /api/cron/maintenance every 10 min");
  has("ADMIN_ALERT_EMAILS") ? add("PASS", "ADMIN_ALERT_EMAILS", "set") : add("WARN", "ADMIN_ALERT_EMAILS", "not set: alerts go to every active Admin user");

  const fails = rows.filter((r) => r[0] === "FAIL").length;
  const warns = rows.filter((r) => r[0] === "WARN").length;
  console.log(`\n${fails} failed, ${warns} warnings`);
  process.exit(fails ? 1 : 0);
}
main().catch((e) => {
  console.error(e);
  process.exit(1);
});
