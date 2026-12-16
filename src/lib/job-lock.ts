import { randomUUID } from "crypto";
import JobLock from "@/lib/db/models/job-lock.model";
import { connectToDatabase } from "@/lib/db";

/**
 * A lease lock in MongoDB so that two runs of the same scheduled job do not overlap.
 *
 * This is an OPTIMISATION, not what makes the job correct: every maintenance step is idempotent on its own
 * (atomic claims, exactly-once restock tokens, deduplicated alerts). The lock merely avoids wasted work and
 * hammering the database when a scheduler fires again before a slow run has finished.
 *
 * The lease expires by itself, so a run that crashed or was killed can never block the job forever.
 */
export async function withJobLock<T>(
  name: string,
  leaseMs: number,
  fn: () => Promise<T>
): Promise<{ acquired: true; result: T } | { acquired: false }> {
  await connectToDatabase();
  const owner = randomUUID();
  const now = new Date();
  try {
    // Matches only when the lock is free/expired. If another run holds it, the filter misses and the
    // upsert collides with the unique index (E11000) instead of creating a second lock.
    await JobLock.findOneAndUpdate(
      { name, lockedUntil: { $lte: now } },
      { $set: { owner, lockedAt: now, lockedUntil: new Date(now.getTime() + leaseMs) } },
      { upsert: true, new: true }
    );
  } catch (e) {
    if ((e as { code?: number }).code === 11000) return { acquired: false };
    throw e;
  }
  try {
    return { acquired: true, result: await fn() };
  } finally {
    // release only our own lock (it may have expired and been taken over by a later run)
    await JobLock.updateOne({ name, owner }, { $set: { lockedUntil: new Date(0) } }).catch(
      () => undefined
    );
  }
}
