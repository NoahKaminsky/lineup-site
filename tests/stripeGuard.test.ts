import { describe, expect, it } from "vitest";
import Stripe from "stripe";
import { blockStripe, isLiveSupabase, stripeKeyMode, stripeMismatch } from "@/app/lib/stripeGuard";

const LIVE = "https://rbsgsymjmptwczecgohb.supabase.co";
const TEST = "https://zfxeymtuwrjtccxqymrj.supabase.co";

describe("Stripe keys must match the database", () => {
  it("reads the key's mode", () => {
    expect(stripeKeyMode("sk_test_abc")).toBe("test");
    expect(stripeKeyMode("rk_test_abc")).toBe("test");
    expect(stripeKeyMode("sk_live_abc")).toBe("live");
    expect(stripeKeyMode("rk_live_abc")).toBe("live");
    expect(stripeKeyMode("")).toBeNull();
    expect(stripeKeyMode(undefined)).toBeNull();
  });

  it("knows the live database", () => {
    expect(isLiveSupabase(LIVE)).toBe(true);
    expect(isLiveSupabase(TEST)).toBe(false);
    expect(isLiveSupabase(undefined)).toBe(false);
  });

  it("refuses test keys with live data, and live keys with test data", () => {
    expect(stripeMismatch(LIVE, "sk_test_abc")).toMatch(/test keys with the live database/);
    expect(stripeMismatch(TEST, "sk_live_abc")).toMatch(/live Stripe keys with a test database/);
  });

  it("allows matching pairs", () => {
    expect(stripeMismatch(LIVE, "sk_live_abc")).toBeNull();
    expect(stripeMismatch(TEST, "sk_test_abc")).toBeNull();
    expect(stripeMismatch(undefined, "sk_test_abc")).toBeNull();
  });
});

describe("a blocked Stripe client", () => {
  const stripe = blockStripe(new Stripe("sk_test_not_a_real_key"), "Stripe is turned off here.");

  it("refuses top-level and nested calls with the reason", async () => {
    await expect(stripe.customers.create({ email: "test@example.com" })).rejects.toThrow("Stripe is turned off here.");
    await expect(stripe.checkout.sessions.create({ mode: "payment" })).rejects.toThrow("Stripe is turned off here.");
    await expect(stripe.accounts.create({ type: "express" })).rejects.toThrow("Stripe is turned off here.");
    await expect(stripe.billingPortal.sessions.create({ customer: "cus_x" })).rejects.toThrow("Stripe is turned off here.");
  });

  it("still checks webhook signatures, which never reach Stripe", () => {
    expect(typeof stripe.webhooks.constructEvent).toBe("function");
    expect(() => stripe.webhooks.constructEvent("{}", "bad", "whsec_x")).toThrow(/signature/i);
  });
});
