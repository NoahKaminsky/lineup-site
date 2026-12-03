import { describe, expect, it } from "vitest";
import {
  allowsArrangement,
  inviteArrangementFix,
  allowsBoothRent,
  allowsCommission,
  membersOutsideModel,
  outsideModelMessage,
  parsePayModel,
  parseRent,
  rentState,
  rentSummary,
  startingArrangement,
} from "@/app/lib/shopPay";

describe("shop pay model", () => {
  it("reads only the three pay types", () => {
    expect(parsePayModel("commission")).toBe("commission");
    expect(parsePayModel("booth_rent")).toBe("booth_rent");
    expect(parsePayModel("hybrid")).toBe("hybrid");
    expect(parsePayModel("rent")).toBeNull();
    expect(parsePayModel(undefined)).toBeNull();
  });

  it("offers commission, booth rent or both", () => {
    expect([allowsCommission("commission"), allowsBoothRent("commission")]).toEqual([true, false]);
    expect([allowsCommission("booth_rent"), allowsBoothRent("booth_rent")]).toEqual([false, true]);
    expect([allowsCommission("hybrid"), allowsBoothRent("hybrid")]).toEqual([true, true]);
    expect(allowsArrangement("commission", "booth_rent")).toBe(false);
    expect(allowsArrangement("booth_rent", "commission")).toBe(false);
    expect(allowsArrangement("hybrid", "booth_rent")).toBe(true);
  });

  it("checks rent: $5 to $10,000, weekly or monthly, blank allowed", () => {
    expect(parseRent(25000, "week")).toEqual({ cents: 25000, interval: "week" });
    expect(parseRent("90000", "month")).toEqual({ cents: 90000, interval: "month" });
    expect(parseRent(null, null)).toBeNull();
    expect(parseRent("", undefined)).toBeNull();
    expect(parseRent(499, "week")).toBe("invalid");
    expect(parseRent(1_000_001, "month")).toBe("invalid");
    expect(parseRent(25000, "day")).toBe("invalid");
    expect(parseRent(25000, null)).toBe("invalid");
  });

  it("puts new pros in a booth-rent shop on booth rent, at its default rent if set", () => {
    const rent = { cents: 25000, interval: "week" as const };
    expect(startingArrangement("booth_rent", rent)).toEqual({ arrangement: "booth_rent", rent_cents: 25000, rent_interval: "week" });
    // No default rent yet: still booth rent, with the amount left to set.
    expect(startingArrangement("booth_rent", null)).toEqual({ arrangement: "booth_rent", rent_cents: null, rent_interval: null });
    expect(startingArrangement("hybrid", rent).arrangement).toBe("commission");
    expect(startingArrangement("commission", rent)).toEqual({ arrangement: "commission", rent_cents: null, rent_interval: null });
  });
});

describe("switching a shop's pay type", () => {
  const team = [
    { name: "Owner Olu", role: "owner", status: "active", arrangement: "commission" as const },
    { name: "Malik Grant", role: "member", status: "active", arrangement: "booth_rent" as const },
    { name: "Dani Okafor", role: "manager", status: "active", arrangement: "commission" as const },
    { name: "Gone Gwen", role: "member", status: "invited", arrangement: "booth_rent" as const },
  ];

  it("names the pros who'd be stranded, never the owner or pending invites", () => {
    expect(membersOutsideModel("commission", team).map((m) => m.name)).toEqual(["Malik Grant"]);
    expect(membersOutsideModel("booth_rent", team).map((m) => m.name)).toEqual(["Dani Okafor"]);
    expect(membersOutsideModel("hybrid", team)).toEqual([]);
  });

  it("says what to do in plain words", () => {
    expect(outsideModelMessage("commission", membersOutsideModel("commission", team))).toBe(
      "Malik Grant is on booth rent. Switch them to commission in Team first."
    );
    const many = ["A", "B", "C", "D", "E"].map((name) => ({ name, role: "member", status: "active", arrangement: "commission" as const }));
    expect(outsideModelMessage("booth_rent", many)).toBe("A, B, C and 2 more are on commission. Switch them all to booth rent in Team first.");
    expect(outsideModelMessage("hybrid", [])).toBeNull();
  });
});

describe("pending invites after the shop changes how it pays", () => {
  const rent = { cents: 25000, interval: "week" as const };
  it("moves an invite off a dropped pay type, leaves the rest alone", () => {
    expect(inviteArrangementFix("commission", rent, "booth_rent")).toEqual({ arrangement: "commission", rent_cents: null, rent_interval: null });
    expect(inviteArrangementFix("booth_rent", rent, "commission")).toEqual({ arrangement: "booth_rent", rent_cents: 25000, rent_interval: "week" });
    expect(inviteArrangementFix("booth_rent", null, "commission")).toEqual({ arrangement: "booth_rent", rent_cents: null, rent_interval: null });
    expect(inviteArrangementFix("hybrid", rent, "booth_rent")).toBeNull();
    expect(inviteArrangementFix("commission", rent, "commission")).toBeNull();
    expect(inviteArrangementFix("commission", rent, null)).toBeNull();
  });
});

describe("booth rent overview", () => {
  it("sorts renters into paid up, overdue and not set up", () => {
    expect(rentState("active")).toBe("paid");
    expect(rentState("trialing")).toBe("paid");
    expect(rentState("past_due")).toBe("overdue");
    expect(rentState("unpaid")).toBe("overdue");
    expect(rentState(null)).toBe("not_set_up");
    expect(rentState("canceled")).toBe("not_set_up");
    const summary = rentSummary([
      { arrangement: "booth_rent", status: "active", rentStatus: "active", role: "member" },
      { arrangement: "booth_rent", status: "active", rentStatus: "past_due", role: "member" },
      { arrangement: "booth_rent", status: "active", rentStatus: null, role: "manager" },
      { arrangement: "booth_rent", status: "invited", rentStatus: null, role: "member" },
      { arrangement: "commission", status: "active", rentStatus: null, role: "member" },
      { arrangement: "booth_rent", status: "active", rentStatus: null, role: "owner" },
    ]);
    expect(summary).toEqual({ renters: 3, paid: 1, overdue: 1, not_set_up: 1 });
  });
});
