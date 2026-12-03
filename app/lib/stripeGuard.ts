// Stripe test keys must only ever meet the test database, and live keys
// only the live one. Running the app on a laptop with Stripe test keys
// against the live database once saved test-mode payout accounts and plans
// into real shops' rows, which then failed on the real site. Pure: the
// Stripe client (stripe.ts) uses it to refuse every Stripe call when the
// two don't match.

export const LIVE_SUPABASE_REF = "rbsgsymjmptwczecgohb";

export function stripeKeyMode(key: string | undefined | null): "test" | "live" | null {
  if (!key) return null;
  if (/^(sk|rk)_test_/.test(key)) return "test";
  if (/^(sk|rk)_live_/.test(key)) return "live";
  return null;
}

export function isLiveSupabase(url: string | undefined | null) {
  return !!url && url.includes(LIVE_SUPABASE_REF);
}

// A plain-language reason the app must not talk to Stripe with these
// settings, or null when they match.
export function stripeMismatch(supabaseUrl: string | undefined | null, stripeKey: string | undefined | null) {
  const mode = stripeKeyMode(stripeKey);
  if (!supabaseUrl || !mode) return null;
  const liveData = isLiveSupabase(supabaseUrl);
  if (liveData && mode === "test") {
    return "Stripe is turned off here: this app is using Stripe test keys with the live database, which would save test payments into real accounts. Run `npm run dev` (test database) instead.";
  }
  if (!liveData && mode === "live") {
    return "Stripe is turned off here: this app is using live Stripe keys with a test database, which would charge real cards for test data. Use Stripe test keys with the test database.";
  }
  return null;
}

// Stripe methods that only do local work (checking a webhook signature)
// and can't create anything in Stripe.
const LOCAL_ONLY = new Set(["webhooks"]);

// Wraps a Stripe client so any call that would reach Stripe fails with
// `reason` instead. Nested resources (stripe.checkout.sessions.create) are
// covered too.
export function blockStripe<T extends object>(client: T, reason: string): T {
  const wrap = (target: object, top: boolean): unknown =>
    new Proxy(target, {
      get(obj, prop, receiver) {
        const value = Reflect.get(obj, prop, receiver);
        if (top && typeof prop === "string" && LOCAL_ONLY.has(prop)) return value;
        if (typeof value === "function") {
          return () => Promise.reject(new Error(reason));
        }
        if (value && typeof value === "object") return wrap(value, false);
        return value;
      },
    });
  return wrap(client, true) as T;
}
