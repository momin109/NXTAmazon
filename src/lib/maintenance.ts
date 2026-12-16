import { connectToDatabase } from "@/lib/db";
import { expireUnpaidReservations, recoverPendingReleases } from "@/lib/inventory";
import { autoCancelUnconfirmedCod } from "@/lib/order-lifecycle";
import { retryUnnotifiedAlerts } from "@/lib/alerts";
import { withJobLock } from "@/lib/job-lock";

/**
 * The scheduled job. Triggered by an EXTERNAL scheduler (cron-job.org) every ~10 minutes through
 * GET /api/cron/maintenance, or by hand with `npm run ops -- jobs run`.
 *
 * Designed for a scheduler that gives up after 30 seconds:
 *  - a time budget (default 20 s): no new item is started after it, the rest waits for the next run;
 *  - at most `limit` items per step per run;
 *  - steps are isolated: one failing step does not stop the others (the run is then reported as failed
 *    so the scheduler's failure notification fires);
 *  - overlapping runs are harmless: every step is idempotent, and a lease lock skips duplicates cheaply.
 */
export const MAINTENANCE_BUDGET_MS = 20_000;
export const MAINTENANCE_LEASE_MS = 2 * 60_000; // a crashed run frees the lock after this
export const MAINTENANCE_LOCK = "maintenance";

export type MaintenanceOptions = { now?: Date; budgetMs?: number; limit?: number };

export async function runMaintenanceSteps(opts: MaintenanceOptions = {}) {
  await connectToDatabase();
  const now = opts.now ?? new Date();
  const limit = opts.limit ?? 100;
  const started = Date.now();
  const deadline = started + (opts.budgetMs ?? MAINTENANCE_BUDGET_MS);
  const errors: string[] = [];
  const step = async <T>(name: string, fn: () => Promise<T>): Promise<T | null> => {
    try {
      return await fn();
    } catch (e) {
      errors.push(name);
      console.error(`[maintenance] step "${name}" failed`, e);
      return null;
    }
  };

  // Order matters: finish interrupted releases first, then expire holds, then COD, then mail.
  const recoveredReleases = await step("recoverPendingReleases", () =>
    recoverPendingReleases(now, { limit, deadline })
  );
  const expiredReservations = await step("expireUnpaidReservations", () =>
    expireUnpaidReservations(now, { limit, deadline })
  );
  const codAutoCancel = await step("autoCancelUnconfirmedCod", () =>
    autoCancelUnconfirmedCod(now, { limit, deadline })
  );
  const alertEmails = await step("retryUnnotifiedAlerts", () =>
    retryUnnotifiedAlerts({ deadline })
  );

  return {
    skipped: false as const,
    ok: errors.length === 0,
    errors, // step names only; details are in the server log
    durationMs: Date.now() - started,
    moreWork: !!(recoveredReleases?.more || expiredReservations?.more || codAutoCancel?.more),
    recoveredReleases,
    expiredReservations,
    codAutoCancel,
    alertEmails,
  };
}

export type MaintenanceDone = Awaited<ReturnType<typeof runMaintenanceSteps>>;
export type MaintenanceResult =
  | MaintenanceDone
  | { skipped: true; ok: true; reason: string };

/** Runs the job unless another run currently holds the lease. */
export async function runMaintenance(opts: MaintenanceOptions = {}): Promise<MaintenanceResult> {
  const locked = await withJobLock(MAINTENANCE_LOCK, MAINTENANCE_LEASE_MS, () =>
    runMaintenanceSteps(opts)
  );
  if (!locked.acquired) {
    return { skipped: true, ok: true, reason: "another maintenance run is in progress" };
  }
  return locked.result;
}
