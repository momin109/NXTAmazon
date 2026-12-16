import Stripe from "stripe";

let client: Stripe | null = null;

/**
 * Stripe client, created on first use. Creating it at import time made `next build` (and the whole app)
 * fail whenever STRIPE_SECRET_KEY was not set, even for people who do not use Stripe yet.
 */
export function getStripe(): Stripe {
  const key = process.env.STRIPE_SECRET_KEY;
  if (!key) throw new Error("Stripe is not configured (STRIPE_SECRET_KEY is missing)");
  return (client ??= new Stripe(key));
}
