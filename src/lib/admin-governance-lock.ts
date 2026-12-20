import { randomUUID } from "crypto";
import { connectToDatabase } from "@/lib/db";
import JobLock from "@/lib/db/models/job-lock.model";

export const ADMIN_GOVERNANCE_LOCK = "admin-user-governance";
export const ADMIN_GOVERNANCE_LEASE_MS = 10_000;
const ADMIN_GOVERNANCE_MAX_WAIT_ATTEMPTS = 25;

/**
 * Attempts once to acquire the Admin governance lease lock in MongoDB.
 * Returns the unique owner token if acquired, or null if another active owner holds it.
 */
export async function acquireAdminGovernanceLock(
  leaseMs = ADMIN_GOVERNANCE_LEASE_MS
): Promise<string | null> {
  await connectToDatabase();
  const owner = randomUUID();
  const now = new Date();
  try {
    await JobLock.findOneAndUpdate(
      { name: ADMIN_GOVERNANCE_LOCK, lockedUntil: { $lte: now } },
      {
        $set: {
          owner,
          lockedAt: now,
          lockedUntil: new Date(now.getTime() + leaseMs),
        },
      },
      { upsert: true, new: true }
    );
    return owner;
  } catch (e) {
    if ((e as { code?: number }).code === 11000) return null;
    throw e;
  }
}

/**
 * Verifies that `owner` still holds an unexpired Admin governance lease lock.
 */
export async function isAdminGovernanceLockOwner(owner: string): Promise<boolean> {
  await connectToDatabase();
  const valid = await JobLock.exists({
    name: ADMIN_GOVERNANCE_LOCK,
    owner,
    lockedUntil: { $gt: new Date() },
  });
  return Boolean(valid);
}

/**
 * Releases the Admin governance lock only if `owner` still matches the stored owner,
 * preventing a stale caller from releasing a newer caller's lock.
 */
export async function releaseAdminGovernanceLock(owner: string): Promise<void> {
  await JobLock.updateOne(
    { name: ADMIN_GOVERNANCE_LOCK, owner },
    { $set: { lockedUntil: new Date(0) } }
  ).catch(() => undefined);
}

/**
 * Serializes Admin governance mutations (blocking/unblocking, role changes) using a
 * MongoDB lease lock compatible with standalone MongoDB deployments.
 */
export async function withAdminGovernanceLock(
  fn: (
    assertLockOwnership: () => Promise<boolean>
  ) => Promise<{ success: boolean; message: string }>,
  leaseMs = ADMIN_GOVERNANCE_LEASE_MS
): Promise<{ success: boolean; message: string }> {
  for (let attempt = 0; attempt < ADMIN_GOVERNANCE_MAX_WAIT_ATTEMPTS; attempt++) {
    const owner = await acquireAdminGovernanceLock(leaseMs);
    if (owner) {
      try {
        return await fn(() => isAdminGovernanceLockOwner(owner));
      } finally {
        await releaseAdminGovernanceLock(owner);
      }
    }
    await new Promise((resolve) =>
      setTimeout(resolve, 20 + Math.floor(Math.random() * 25))
    );
  }
  return {
    success: false,
    message: "Another admin account update is in progress. Please try again.",
  };
}
