import { createHash, timingSafeEqual } from "crypto";

/**
 * Bearer-token check for the operational endpoints (maintenance job + diagnostics).
 *
 *  - Fails CLOSED: no CRON_SECRET, or one shorter than 32 characters, means every request is refused.
 *  - Only the Authorization header is accepted. A secret in the query string would end up in access
 *    logs, browser history and the scheduler's job list, so it is deliberately NOT supported.
 *  - Comparison is constant-time and independent of the secret's length (both sides are hashed first).
 */
export const MIN_CRON_SECRET_LENGTH = 32;
let warned = false;

export function isOpsAuthorized(req: Request): boolean {
  const secret = process.env.CRON_SECRET;
  if (!secret) return false;
  if (secret.length < MIN_CRON_SECRET_LENGTH) {
    if (!warned) {
      warned = true;
      console.error(
        `[ops] CRON_SECRET is shorter than ${MIN_CRON_SECRET_LENGTH} characters: /api/cron/maintenance and /api/health/client-ip are DISABLED. Generate one with: openssl rand -hex 32`
      );
    }
    return false;
  }
  // "Bearer <token>"; the scheme name is case-insensitive per RFC 9110
  const match = /^Bearer\s+(\S+)\s*$/i.exec(req.headers.get("authorization") ?? "");
  if (!match) return false;
  const digest = (v: string) => createHash("sha256").update(v).digest();
  return timingSafeEqual(digest(match[1]), digest(secret));
}

/** 401 for scheduler / diagnostics callers. Never reveals why the request was refused. */
export function unauthorizedResponse(): Response {
  return new Response(JSON.stringify({ error: "unauthorized" }), {
    status: 401,
    headers: {
      "content-type": "application/json",
      "www-authenticate": 'Bearer realm="ops"',
      "cache-control": "no-store",
    },
  });
}
