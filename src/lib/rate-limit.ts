import RateLimit from "@/lib/db/models/rate-limit.model";
import { connectToDatabase } from "@/lib/db";

/**
 * Fixed-window rate limiter backed by MongoDB, so the limits hold across every
 * server instance / serverless invocation (an in-memory Map would not).
 * Each check is a single atomic update ($inc) on one document.
 */
export type RateLimitRule = {
  key: string;
  limit: number;
  windowSeconds: number;
};

export type RateLimitResult = {
  allowed: boolean;
  count: number;
  limit: number;
  remaining: number;
  retryAfterSeconds: number;
};

export class RateLimitError extends Error {
  retryAfterSeconds: number;
  constructor(retryAfterSeconds: number) {
    super(
      `Too many requests. Please try again in ${Math.max(1, retryAfterSeconds)} seconds.`
    );
    this.name = "RateLimitError";
    this.retryAfterSeconds = retryAfterSeconds;
  }
}

const isDuplicateKey = (e: unknown) =>
  typeof e === "object" && e !== null && (e as { code?: number }).code === 11000;

/** Counts one hit against the rule and tells whether it is still within the limit. */
export async function consumeRateLimit(
  rule: RateLimitRule
): Promise<RateLimitResult> {
  await connectToDatabase();
  for (let attempt = 0; attempt < 5; attempt++) {
    const now = new Date();

    // 1) A live window exists: atomically count this hit.
    const live = await RateLimit.findOneAndUpdate(
      { key: rule.key, expiresAt: { $gt: now } },
      { $inc: { count: 1 } },
      { new: true }
    );
    if (live) return toResult(rule, live.count, live.expiresAt, now);

    // 2) No live window: start a new one (reusing an expired document if the TTL
    //    monitor has not removed it yet). A concurrent starter makes this throw a
    //    duplicate-key error; then the next loop iteration counts into its window.
    const expiresAt = new Date(now.getTime() + rule.windowSeconds * 1000);
    try {
      await RateLimit.findOneAndUpdate(
        { key: rule.key, expiresAt: { $lte: now } },
        { $set: { count: 1, expiresAt } },
        { upsert: true, new: true }
      );
      return toResult(rule, 1, expiresAt, now);
    } catch (e) {
      if (!isDuplicateKey(e)) throw e;
    }
  }
  throw new Error("Rate limiter could not settle; failing closed");
}

function toResult(
  rule: RateLimitRule,
  count: number,
  expiresAt: Date,
  now: Date
): RateLimitResult {
  return {
    allowed: count <= rule.limit,
    count,
    limit: rule.limit,
    remaining: Math.max(0, rule.limit - count),
    retryAfterSeconds: Math.max(
      1,
      Math.ceil((expiresAt.getTime() - now.getTime()) / 1000)
    ),
  };
}

/** Forgets a counter (used to reset the per-account login counter after a successful login). */
export async function clearRateLimit(key: string) {
  await connectToDatabase();
  await RateLimit.deleteOne({ key });
}

/** Throws RateLimitError when over the limit. Use in server actions. */
export async function enforceRateLimit(rule: RateLimitRule) {
  const r = await consumeRateLimit(rule);
  if (!r.allowed) throw new RateLimitError(r.retryAfterSeconds);
}

const MIN = 60;
export const RATE_LIMITS = {
  // Three layers: brute force on one account from one place, distributed guessing at
  // one account, and one place trying many accounts.
  loginAccount: (email: string, ip: string): RateLimitRule => ({
    key: `login:acct:${email}:${ip}`,
    limit: 5,
    windowSeconds: 15 * MIN,
  }),
  loginEmail: (email: string): RateLimitRule => ({
    key: `login:email:${email}`,
    limit: 20,
    windowSeconds: 15 * MIN,
  }),
  loginIp: (ip: string): RateLimitRule => ({
    key: `login:ip:${ip}`,
    limit: 40,
    windowSeconds: 15 * MIN,
  }),
  // When the client IP cannot be trusted/determined everyone shares one bucket, so it is much larger.
  register: (ip: string): RateLimitRule => ({
    key: `register:ip:${ip}`,
    limit: ip === "unknown" ? 200 : 10,
    windowSeconds: 60 * MIN,
  }),
  placeOrder: (userId: string): RateLimitRule => ({
    key: `order:user:${userId}`,
    limit: 20,
    windowSeconds: 10 * MIN,
  }),
  payment: (userId: string): RateLimitRule => ({
    key: `payment:user:${userId}`,
    limit: 30,
    windowSeconds: 10 * MIN,
  }),
  profileUpdate: (userId: string): RateLimitRule => ({
    key: `profile:user:${userId}`,
    limit: 20,
    windowSeconds: 10 * MIN,
  }),
  changePassword: (userId: string): RateLimitRule => ({
    key: `password:user:${userId}`,
    limit: 5,
    windowSeconds: 15 * MIN,
  }),
  addressManage: (userId: string): RateLimitRule => ({
    key: `address:user:${userId}`,
    limit: 30,
    windowSeconds: 10 * MIN,
  }),
} as const;
