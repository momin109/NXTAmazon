/**
 * Dependency audit gate. Fails (exit 1) when `npm audit` finds
 *   - ANY production-dependency advisory of severity moderate or higher, or
 *   - ANY advisory (including dev tooling) of severity high or critical,
 * unless it is listed in docs/audit-allowlist.json with a written reason and an expiry date.
 * Run it before every release and at the end of every milestone:   npm run audit:gate
 * (needs internet access: npm audit queries the npm registry)
 */
import { spawnSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";

export type Severity = "low" | "moderate" | "high" | "critical";
const RANK: Record<string, number> = { info: 0, low: 1, moderate: 2, high: 3, critical: 4 };

export type AllowEntry = { advisory: string; package: string; reason: string; expires: string };
type AuditJson = { vulnerabilities?: Record<string, { via: unknown[] }> };

export type Finding = { advisory: string; package: string; severity: string; title: string; scope: "production" | "development" };

function advisories(json: AuditJson) {
  const out = new Map<string, { package: string; severity: string; title: string }>();
  for (const v of Object.values(json.vulnerabilities ?? {})) {
    for (const via of v.via) {
      if (via && typeof via === "object") {
        const e = via as { url?: string; name?: string; severity?: string; title?: string };
        if (e.url) out.set(e.url.split("/").pop()!, { package: e.name ?? "?", severity: e.severity ?? "low", title: e.title ?? "" });
      }
    }
  }
  return out;
}

export function validateAllowlist(list: AllowEntry[]): string[] {
  const problems: string[] = [];
  for (const e of list) {
    if (!e.advisory || !e.package) problems.push(`allowlist entry needs "advisory" and "package": ${JSON.stringify(e)}`);
    if (!e.reason || e.reason.trim().length < 20) problems.push(`allowlist entry ${e.advisory}: a real "reason" (20+ characters) is required`);
    if (!e.expires || Number.isNaN(Date.parse(e.expires))) problems.push(`allowlist entry ${e.advisory}: "expires" must be a date (YYYY-MM-DD)`);
  }
  return problems;
}

export function evaluateAudit(prod: AuditJson, all: AuditJson, allowlist: AllowEntry[], now = new Date()) {
  const failures: Finding[] = [];
  const warnings: Finding[] = [];
  const suppressed: Finding[] = [];
  const problems = validateAllowlist(allowlist);
  const allowed = (id: string) => allowlist.some((e) => e.advisory === id && Date.parse(e.expires) >= now.getTime());
  const prodAdv = advisories(prod);
  for (const [id, a] of advisories(all)) {
    const scope = prodAdv.has(id) ? "production" : "development";
    const f: Finding = { advisory: id, ...a, scope };
    const rank = RANK[a.severity] ?? 1;
    const blocking = scope === "production" ? rank >= RANK.moderate : rank >= RANK.high;
    if (!blocking) warnings.push(f);
    else if (allowed(id)) suppressed.push(f);
    else failures.push(f);
  }
  return { failures, warnings, suppressed, problems, ok: failures.length === 0 && problems.length === 0 };
}

function runAudit(omitDev: boolean): AuditJson {
  const r = spawnSync("npm", ["audit", ...(omitDev ? ["--omit=dev"] : []), "--json"], { encoding: "utf8", shell: true, maxBuffer: 64 * 1024 * 1024 });
  try {
    return JSON.parse(r.stdout);
  } catch {
    throw new Error(`could not read npm audit output (is the network available?)\n${r.stderr?.slice(0, 300)}`);
  }
}

if (require.main === module) {
  const file = path.join(process.cwd(), "docs", "audit-allowlist.json");
  const allowlist: AllowEntry[] = existsSync(file) ? JSON.parse(readFileSync(file, "utf8")) : [];
  const res = evaluateAudit(runAudit(true), runAudit(false), allowlist);
  const line = (f: Finding) => `  ${f.severity.padEnd(8)} ${f.package.padEnd(22)} ${f.advisory}  [${f.scope}] ${f.title.slice(0, 70)}`;
  if (res.suppressed.length) console.log(`Allow-listed (reviewed, with expiry):\n${res.suppressed.map(line).join("\n")}\n`);
  if (res.warnings.length) console.log(`Warnings (not blocking):\n${res.warnings.map(line).join("\n")}\n`);
  for (const p of res.problems) console.error(`ALLOWLIST PROBLEM: ${p}`);
  if (res.failures.length) console.error(`BLOCKING advisories:\n${res.failures.map(line).join("\n")}\n`);
  console.log(res.ok ? "Audit gate: PASS" : "Audit gate: FAIL");
  process.exit(res.ok ? 0 : 1);
}
