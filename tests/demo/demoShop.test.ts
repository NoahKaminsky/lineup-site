import { describe, expect, it } from "vitest";
import { DEMO_REQUESTS, demoBookingFromOffer, placeDemoRequests, planDemoWeek, priceCents } from "@/app/lib/demoShop";
import { requestMatchesProfessional } from "@/app/lib/professions";

const offer = {
  id: "o1",
  request_id: "r1",
  professional_id: "pro",
  proposed_price: "$45",
  proposed_date: "2026-12-04",
  proposed_start_time: "17:30:00",
  proposed_end_time: "18:15:00",
};
const request = { id: "r1", client_id: "client", title: "Skin fade for a wedding", category: "haircut", is_demo: true };

describe("a sample barber's offer to a sample client", () => {
  it("becomes a confirmed, pay-at-the-shop visit on the calendar", () => {
    const b = demoBookingFromOffer({ offer, request, studioId: "shop", nowIso: "2026-11-28T00:00:00Z" })!;
    expect(b).toMatchObject({
      professional_id: "pro",
      customer_id: "client",
      request_id: "r1",
      studio_id: "shop",
      booking_date: "2026-12-04",
      start_time: "17:30",
      end_time: "18:15",
      duration_minutes: 45,
      status: "confirmed",
      source: "request",
      payment_status: "pay_at_shop",
      total_amount_cents: 4500,
      service_name: "Skin fade for a wedding",
    });
  });

  it("is marked reminded and nudged, so no job ever messages anyone about it", () => {
    const b = demoBookingFromOffer({ offer, request, studioId: "shop", nowIso: "now" })!;
    for (const k of ["reminder_24h_sent_at", "reminder_2h_sent_at", "reminder_dayof_sent_at", "completion_nudge_sent_at", "rebook_nudge_sent_at"] as const) expect(b[k]).toBe("now");
  });

  it("never applies to a real request, and needs a time", () => {
    expect(demoBookingFromOffer({ offer, request: { ...request, is_demo: false }, studioId: "shop", nowIso: "now" })).toBeNull();
    expect(demoBookingFromOffer({ offer: { ...offer, proposed_start_time: null }, request, studioId: "shop", nowIso: "now" })).toBeNull();
  });

  it("gives a 45 minute visit when the offer has no end time", () => {
    expect(demoBookingFromOffer({ offer: { ...offer, proposed_end_time: null }, request, studioId: null, nowIso: "now" })!.end_time).toBe("18:15");
  });

  it("reads prices the way pros type them", () => {
    expect(priceCents("$35–45")).toBe(3500);
    expect(priceCents("$1,200")).toBe(120000);
    expect(priceCents("40")).toBe(4000);
    expect(priceCents("$55.50")).toBe(5550);
    expect(priceCents("")).toBeNull();
  });
});

describe("sample requests and real ones never mix", () => {
  const barberRequest = { target_professions: ["barber"], service_modes: ["in_shop"] };
  const realBarber = { id: "real", professional_type: "barber" };
  const sampleBarber = { id: "sample", professional_type: "barber", is_demo: true };

  it("a real barber never sees the sample shop's requests", () => {
    expect(requestMatchesProfessional({ ...barberRequest, is_demo: true }, realBarber)).toBe(false);
    expect(requestMatchesProfessional({ ...barberRequest, is_demo: false }, realBarber)).toBe(true);
  });

  it("a sample barber never sees real clients' requests", () => {
    expect(requestMatchesProfessional({ ...barberRequest }, sampleBarber)).toBe(false);
    expect(requestMatchesProfessional({ ...barberRequest, is_demo: true }, sampleBarber)).toBe(true);
  });
});

describe("a week of sample activity", () => {
  const hours = { 2: [["10:00", "19:00"]], 3: [["10:00", "19:00"]], 4: [["10:00", "20:00"]], 5: [["10:00", "20:00"]], 6: [["09:00", "17:00"]] } as Record<number, [string, string][]>;
  const menu = [
    { id: "a", name: "Skin fade", price: 40, minutes: 45 },
    { id: "b", name: "Beard trim", price: 20, minutes: 20 },
    { id: "c", name: "Cut and beard", price: 55, minutes: 60 },
  ];
  const barbers = [
    { id: "malik", daysOff: [0, 1, 2], services: menu },
    { id: "theo", daysOff: [0, 1, 6], services: menu },
  ];
  const plan = planDemoWeek({ from: "2026-11-14", to: "2026-12-04", today: "2026-11-28", hours, barbers });
  const min = (t: string) => Number(t.slice(0, 2)) * 60 + Number(t.slice(3, 5));
  const dow = (d: string) => new Date(`${d}T12:00:00Z`).getUTCDay();

  it("has visits, past and upcoming", () => {
    expect(plan.filter((s) => s.done).length).toBeGreaterThan(10);
    expect(plan.filter((s) => !s.done).length).toBeGreaterThan(5);
    for (const s of plan) expect(s.done).toBe(s.date < "2026-11-28");
  });

  it("only on days the shop is open and the barber works, inside opening hours", () => {
    for (const s of plan) {
      const w = hours[dow(s.date)];
      expect(w, s.date).toBeTruthy();
      expect(barbers.find((b) => b.id === s.professionalId)!.daysOff).not.toContain(dow(s.date));
      expect(min(s.start)).toBeGreaterThanOrEqual(min(w[0][0]));
      expect(min(s.end)).toBeLessThanOrEqual(min(w[0][1]));
      expect(min(s.end) - min(s.start)).toBe(s.service.minutes);
    }
  });

  it("never double-books a barber", () => {
    const byDay = new Map<string, typeof plan>();
    for (const s of plan) byDay.set(`${s.professionalId} ${s.date}`, [...(byDay.get(`${s.professionalId} ${s.date}`) || []), s]);
    for (const day of byDay.values()) {
      const sorted = [...day].sort((a, b) => min(a.start) - min(b.start));
      for (let i = 1; i < sorted.length; i++) expect(min(sorted[i].start)).toBeGreaterThanOrEqual(min(sorted[i - 1].end));
    }
  });

  it("past walk-ins and calls record how they paid; upcoming ones don't", () => {
    for (const s of plan.filter((x) => x.kind !== "online")) {
      if (s.done) expect(["card", "cash", "etransfer"]).toContain(s.paidWith);
      else expect(s.paidWith).toBeUndefined();
    }
  });

  it("plans the same way for the same day", () => {
    expect(planDemoWeek({ from: "2026-11-14", to: "2026-12-04", today: "2026-11-28", hours, barbers })).toEqual(plan);
  });

  it("every sample request is fresh and asks for a time", () => {
    for (const r of DEMO_REQUESTS) {
      expect(r.minutesAgo).toBeLessThan(24 * 60);
      expect(r.time).toMatch(/^\d\d:\d\d$/);
    }
  });

  it("visits start on the quarter hour", () => {
    for (const s of plan) expect(min(s.start) % 15).toBe(0);
  });

  it("requests ask for a time the shop is open and the barber is free, every day of the week", () => {
    for (let i = 0; i < 7; i++) {
      const today = `2026-12-${String(i + 1).padStart(2, "0")}`;
      const slots = planDemoWeek({ from: today, to: "2026-12-20", today, hours, barbers });
      const placed = placeDemoRequests({ today, hours, barber: barbers[0], slots });
      for (const [n, r] of placed.entries()) {
        expect([0, 1, 2]).not.toContain(dow(r.date));
        expect(r.date > today).toBe(true);
        const [open, close] = hours[dow(r.date)][0];
        expect(min(r.time)).toBeGreaterThanOrEqual(min(open));
        expect(min(r.time) + 50).toBeLessThanOrEqual(min(close));
        for (const s of slots.filter((x) => x.professionalId === "malik" && x.date === r.date)) {
          expect(min(r.time) >= min(s.end) || min(s.start) >= min(r.time) + 50).toBe(true);
        }
        for (const o of placed.slice(0, n)) if (o.date === r.date) expect(Math.abs(min(o.time) - min(r.time))).toBeGreaterThanOrEqual(50);
      }
    }
  });
});
