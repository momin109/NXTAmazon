import { NextRequest, NextResponse } from "next/server";
import { isOpsAuthorized, unauthorizedResponse } from "@/lib/cron-auth";
import { clientIpFromHeaders, ipConfigWarnings, resolveIpConfig } from "@/lib/client-ip";

export const dynamic = "force-dynamic";

// Deployment self-check for client-IP trust. See docs/OPERATIONS.md ("Verifying client IP handling").
//   curl -H "Authorization: Bearer $CRON_SECRET" https://your-site/api/health/client-ip
// Only forwarding-related headers are echoed (never cookies or auth headers).
export async function GET(req: NextRequest) {
  if (!isOpsAuthorized(req)) return unauthorizedResponse();
  const config = resolveIpConfig();
  const echo = (n: string) => req.headers.get(n);
  return NextResponse.json({
    ipSource: config.source,
    trustedProxyHops: config.hops || null,
    detectedIp: clientIpFromHeaders(req.headers, config),
    perIpRateLimiting: clientIpFromHeaders(req.headers, config) !== "unknown",
    warnings: ipConfigWarnings(config, req.headers),
    seenHeaders: {
      "x-forwarded-for": echo("x-forwarded-for"),
      "x-real-ip": echo("x-real-ip"),
      "x-vercel-forwarded-for": echo("x-vercel-forwarded-for"),
      "cf-connecting-ip": echo("cf-connecting-ip"),
    },
  });
}
