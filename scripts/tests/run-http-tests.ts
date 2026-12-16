/**
 * Runs the Phase 1 HTTP tests end to end, on any OS:
 *   1. checks MongoDB is reachable (TEST_MONGODB_URI, default mongodb://127.0.0.1:27017),
 *   2. starts the app (`next dev`) on HTTP_TEST_PORT (default 3100) against the database "nxtamazon_http_test",
 *      with throw-away test secrets (your real .env.local values for Stripe / PayPal / Resend / Google are
 *      overridden, so no real payment or e-mail is ever attempted),
 *   3. runs scripts/tests/phase1.http.test.ts against it,
 *   4. stops the app and exits with the tests' exit code.
 *   npm run test:phase1:http
 */
import { spawn, spawnSync, ChildProcess } from "node:child_process";
import { randomBytes } from "node:crypto";
import { closeSync, openSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import mongoose from "mongoose";
import { DEFAULT_TEST_SERVER, testMongoUri } from "./helpers";

const PORT = Number(process.env.HTTP_TEST_PORT || 3100);
const BASE = `http://localhost:${PORT}`;
const DB_URI = testMongoUri("nxtamazon_http_test");
const CRON_SECRET = randomBytes(24).toString("hex"); // 48 chars, new for every run
const LOG = path.join(tmpdir(), "nxtamazon-http-test-app.log");

const appEnv: NodeJS.ProcessEnv = {
  ...process.env,
  MONGODB_URI: DB_URI,
  AUTH_SECRET: randomBytes(32).toString("base64"),
  AUTH_TRUST_HOST: "true",
  SESSION_REFRESH_MS: "500",
  STRIPE_SECRET_KEY: "sk_test_dummy_not_real",
  STRIPE_WEBHOOK_SECRET: "whsec_test",
  RESEND_API_KEY: "re_dummy_not_real",
  PAYPAL_CLIENT_ID: "",
  PAYPAL_APP_SECRET: "",
  ADMIN_ALERT_EMAILS: "",
  NEXT_PUBLIC_SERVER_URL: BASE,
  NEXT_TELEMETRY_DISABLED: "1",
  CRON_SECRET,
  IP_SOURCE: "unsafe-xff-first", // tests choose client IPs through x-forwarded-for. NEVER use in production.
  TRUSTED_PROXY_HOPS: "",
  PORT: String(PORT),
};

let app: ChildProcess | undefined;
function stopApp() {
  if (!app || app.pid === undefined || app.killed) return;
  try {
    if (process.platform === "win32") spawnSync("taskkill", ["/pid", String(app.pid), "/T", "/F"]);
    else process.kill(-app.pid, "SIGTERM"); // the app runs in its own process group
  } catch {
    /* already gone */
  }
}
for (const sig of ["SIGINT", "SIGTERM"] as const) process.on(sig, () => { stopApp(); process.exit(130); });

async function reachable(url: string) {
  try {
    return (await fetch(url, { signal: AbortSignal.timeout(3000) })).ok;
  } catch {
    return false;
  }
}

async function main() {
  // 1. MongoDB
  try {
    await mongoose.connect(DB_URI, { serverSelectionTimeoutMS: 6000 });
    await mongoose.disconnect();
  } catch {
    console.error(
      `Could not reach MongoDB at ${process.env.TEST_MONGODB_URI || DEFAULT_TEST_SERVER}.\n` +
        "Start a MongoDB server (README section 3) or set TEST_MONGODB_URI."
    );
    return 1;
  }
  // 2. app
  if (await reachable(`${BASE}/api/auth/csrf`)) {
    console.error(`Something is already listening on port ${PORT}. Stop it or set HTTP_TEST_PORT to a free port.`);
    return 1;
  }
  console.log(`Starting the app on ${BASE} against ${DB_URI.replace(/\/\/[^@/]*@/, "//***@")} ...`);
  const nextBin = path.join(process.cwd(), "node_modules", "next", "dist", "bin", "next");
  // The app writes straight into the log FILE (never through a pipe): the tests below run with spawnSync,
  // which blocks this process, and an undrained pipe would fill up (~64 KB) and freeze the app mid-run.
  const logFd = openSync(LOG, "w");
  app = spawn(process.execPath, [nextBin, "dev", "-p", String(PORT)], {
    env: appEnv,
    detached: process.platform !== "win32",
    stdio: ["ignore", logFd, logFd],
  });
  closeSync(logFd); // the child keeps its own copy of the descriptor
  let exited = false;
  app.on("exit", () => (exited = true));

  const deadline = Date.now() + 120_000;
  while (Date.now() < deadline && !exited && !(await reachable(`${BASE}/api/auth/csrf`))) {
    await new Promise((r) => setTimeout(r, 1500));
  }
  if (exited || !(await reachable(`${BASE}/api/auth/csrf`))) {
    console.error(`The app did not start. Its log is at ${LOG}:\n` + tail());
    return 1;
  }
  console.log("App is up. Running the HTTP tests (first requests compile pages and are slow) ...\n");

  // 3. tests
  const result = spawnSync("npx", ["tsx", "./scripts/tests/phase1.http.test.ts"], {
    stdio: "inherit",
    shell: true, // needed for npx on Windows
    env: { ...process.env, MONGODB_URI: DB_URI, BASE_URL: BASE, CRON_SECRET, STRIPE_WEBHOOK_SECRET: "whsec_test" },
  });
  if (result.status !== 0) console.error(`\nApp log (for debugging): ${LOG}`);
  return result.status ?? 1;
}

function tail() {
  try {
    return readFileSync(LOG, "utf8").split("\n").slice(-25).join("\n");
  } catch {
    return "(no log)";
  }
}

main()
  .then((code) => { stopApp(); process.exit(code); })
  .catch((e) => { console.error(e); stopApp(); process.exit(1); });
