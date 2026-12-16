import { NextRequest, NextResponse } from "next/server";
import { isOpsAuthorized, unauthorizedResponse } from "@/lib/cron-auth";
import { runMaintenance } from "@/lib/maintenance";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";
// The external scheduler (cron-job.org) gives up after 30 s; the job stops starting new work after 20 s.
export const maxDuration = 30;

// Scheduled maintenance, called by an EXTERNAL scheduler (see docs/OPERATIONS.md):
//   GET /api/cron/maintenance      Authorization: Bearer <CRON_SECRET>
//  - finishes interrupted stock releases
//  - releases stock held by unpaid PayPal/Stripe orders after ORDER_RESERVATION_MINUTES
//  - auto-cancels unconfirmed Cash on Delivery orders after COD_AUTO_CANCEL_HOURS
//  - retries admin alert e-mails that failed
// 200 = ran (or skipped because a run is already in progress), 401 = bad/missing token, 500 = a step failed.
export async function GET(req: NextRequest) {
  if (!isOpsAuthorized(req)) return unauthorizedResponse();
  try {
    const result = await runMaintenance();
    return NextResponse.json(result, {
      status: result.ok ? 200 : 500,
      headers: { "cache-control": "no-store" },
    });
  } catch (e) {
    console.error("[maintenance] run failed", e);
    return NextResponse.json(
      { ok: false, error: "maintenance run failed; see server logs" },
      { status: 500, headers: { "cache-control": "no-store" } }
    );
  }
}
