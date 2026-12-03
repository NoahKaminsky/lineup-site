// How a shop's team is paid: commission (the shop keeps a cut of each
// booking), booth rent (each pro pays the shop a set rent and keeps their
// bookings), or both, pro by pro. Picked when the shop is set up and changed
// in Settings. Pure: used by the API and the Studio pages.

export type PayModel = "commission" | "booth_rent" | "hybrid";
export type RentInterval = "week" | "month";
export type Arrangement = "commission" | "booth_rent";

export const PAY_MODELS: PayModel[] = ["commission", "booth_rent", "hybrid"];
export const MIN_RENT_CENTS = 500;
export const MAX_RENT_CENTS = 1_000_000;

export function parsePayModel(value: unknown): PayModel | null {
  return PAY_MODELS.includes(value as PayModel) ? (value as PayModel) : null;
}

export function allowsCommission(model: PayModel) {
  return model !== "booth_rent";
}

export function allowsBoothRent(model: PayModel) {
  return model !== "commission";
}

export function allowsArrangement(model: PayModel, arrangement: Arrangement) {
  return arrangement === "booth_rent" ? allowsBoothRent(model) : allowsCommission(model);
}

// A rent amount in dollars or cents and an interval, checked. Blank means
// "no default yet". Returns "invalid" for anything out of range.
export function parseRent(cents: unknown, interval: unknown): { cents: number; interval: RentInterval } | null | "invalid" {
  if ((cents === null || cents === undefined || cents === "") && !interval) return null;
  const n = Math.round(Number(cents));
  const i = interval === "week" || interval === "month" ? interval : null;
  if (!Number.isFinite(n) || n < MIN_RENT_CENTS || n > MAX_RENT_CENTS || !i) return "invalid";
  return { cents: n, interval: i };
}

// What a pro invited to the shop starts on. A booth-rent shop puts them on
// booth rent (at its default rent, or with the amount left for the owner to
// set); everyone else starts on commission (a hybrid shop switches pros to
// rent one by one).
export function startingArrangement(
  model: PayModel,
  defaultRent: { cents: number; interval: RentInterval } | null
): { arrangement: Arrangement; rent_cents: number | null; rent_interval: RentInterval | null } {
  if (model === "booth_rent") {
    return { arrangement: "booth_rent", rent_cents: defaultRent?.cents ?? null, rent_interval: defaultRent?.interval ?? null };
  }
  return { arrangement: "commission", rent_cents: null, rent_interval: null };
}

// A pending invite whose pay type the shop no longer offers is moved to
// what a new invite would start on. Null when it's still fine as it is.
export function inviteArrangementFix(
  model: PayModel,
  defaultRent: { cents: number; interval: RentInterval } | null,
  arrangement: Arrangement | null
) {
  return allowsArrangement(model, arrangement || "commission") ? null : startingArrangement(model, defaultRent);
}

type MemberLike = { name: string | null; role: string; status: string; arrangement: Arrangement | null };

// Pros who'd be left on a pay type the shop no longer offers. The owner is
// never counted: they keep their own bookings either way.
export function membersOutsideModel<T extends MemberLike>(model: PayModel, members: T[]) {
  return members.filter(
    (m) => m.role !== "owner" && m.status === "active" && !allowsArrangement(model, m.arrangement || "commission")
  );
}

export function outsideModelMessage(model: PayModel, outside: MemberLike[]) {
  if (!outside.length) return null;
  const names = outside.map((m) => m.name || "a pro");
  const list = names.length <= 3 ? names.join(", ") : `${names.slice(0, 3).join(", ")} and ${names.length - 3} more`;
  const now = model === "commission" ? "booth rent" : "commission";
  const to = model === "commission" ? "commission" : "booth rent";
  return `${list} ${outside.length === 1 ? "is" : "are"} on ${now}. Switch ${outside.length === 1 ? "them" : "them all"} to ${to} in Team first.`;
}

// The rent overview on the Team page.
export type RentState = "paid" | "overdue" | "not_set_up";
export function rentState(status: string | null): RentState {
  if (status === "active" || status === "trialing") return "paid";
  if (status === "past_due" || status === "unpaid") return "overdue";
  return "not_set_up";
}

export function rentSummary(members: { arrangement: Arrangement | null; status: string; rentStatus: string | null; role: string }[]) {
  const renters = members.filter((m) => m.status === "active" && m.arrangement === "booth_rent" && m.role !== "owner");
  const n = { renters: renters.length, paid: 0, overdue: 0, not_set_up: 0 };
  for (const m of renters) n[rentState(m.rentStatus)]++;
  return n;
}

export const PAY_MODEL_COPY: Record<PayModel, { title: string; body: string }> = {
  commission: { title: "Commission", body: "The shop keeps a share of each booking. Pros keep the rest and all their tips." },
  booth_rent: { title: "Booth rent", body: "Each pro pays the shop a set rent and keeps their bookings and tips." },
  hybrid: { title: "Both", body: "Some pros on commission, some renting a booth. You pick for each pro." },
};
