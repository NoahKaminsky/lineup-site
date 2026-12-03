import Stripe from "stripe";
import { blockStripe, stripeMismatch } from "./stripeGuard";

if (!process.env.STRIPE_SECRET_KEY) {
  throw new Error("Missing STRIPE_SECRET_KEY env var");
}

// Test keys with live data (or live keys with test data) would mix fake
// and real money in one database, so every Stripe call is refused instead.
const mismatch = stripeMismatch(process.env.NEXT_PUBLIC_SUPABASE_URL, process.env.STRIPE_SECRET_KEY);
if (mismatch) console.error(mismatch);

export const stripe = mismatch
  ? blockStripe(new Stripe(process.env.STRIPE_SECRET_KEY), mismatch)
  : new Stripe(process.env.STRIPE_SECRET_KEY);


// The only subscription prices anyone may check out with or switch to.
// Without this list, a request could pass any price id from our Stripe
// account (say, a $1 test price) and end up on an "unknown" plan the app
// treated as unlimited.
export function isAllowedSubscriptionPrice(priceId: unknown): priceId is string {
  if (typeof priceId !== "string" || !priceId) return false;
  return [
    process.env.NEXT_PUBLIC_STRIPE_APPRENTICE_PRICE_ID,
    process.env.NEXT_PUBLIC_STRIPE_PRO_PRICE_ID,
    process.env.NEXT_PUBLIC_STRIPE_MASTER_PRICE_ID,
  ].some((allowed) => !!allowed && allowed === priceId);
}
