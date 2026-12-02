// The sample shop (studios.is_demo) used for pitches and social posts.
// Its barbers and made-up clients have profiles.is_demo; requests made for it
// have service_requests.is_demo. The database keeps both sides apart (see
// supabase/migrations/20261128_demo_requests.sql), and so does
// requestMatchesProfessional in app/lib/professions.ts.
//
// When a sample barber answers a sample request, the made-up client takes
// the offer straight away, so the visit lands on the calendar like a real
// one would. Nothing is charged: it's marked "pay at the shop".

export type DemoOffer = {
  id: string;
  request_id: string;
  professional_id: string;
  proposed_price: string | number | null;
  proposed_date: string | null;
  proposed_start_time: string | null;
  proposed_end_time: string | null;
};

export type DemoRequest = {
  id: string;
  client_id: string;
  title: string | null;
  category: string | null;
  is_demo?: boolean | null;
};

function hhmm(t: string | null | undefined) {
  return t ? String(t).slice(0, 5) : null;
}

function addMinutes(t: string, minutes: number) {
  const [h, m] = t.split(":").map(Number);
  const total = Math.min(h * 60 + m + minutes, 23 * 60 + 59);
  return `${String(Math.floor(total / 60)).padStart(2, "0")}:${String(total % 60).padStart(2, "0")}`;
}

function minutesBetween(a: string, b: string) {
  const [ah, am] = a.split(":").map(Number);
  const [bh, bm] = b.split(":").map(Number);
  return bh * 60 + bm - (ah * 60 + am);
}

export function priceCents(value: string | number | null | undefined) {
  // The first number: "$35–45" is $35, "40" is $40.
  const m = String(value ?? "").replace(/,/g, "").match(/\d+(?:\.\d+)?/);
  const n = m ? Number(m[0]) : NaN;
  return Number.isFinite(n) && n > 0 ? Math.round(n * 100) : null;
}

// The booking a sample client's "yes" makes, or null when the offer has no
// time to put on the calendar. Reminders and nudges are marked sent so no
// job ever messages anyone about it.
export function demoBookingFromOffer(params: {
  offer: DemoOffer;
  request: DemoRequest;
  studioId: string | null;
  nowIso: string;
  place?: { formatted_address: string | null; location_lat: number | null; location_lng: number | null } | null;
}) {
  const { offer, request, studioId, nowIso, place } = params;
  if (!request.is_demo) return null;
  const start = hhmm(offer.proposed_start_time);
  if (!offer.proposed_date || !start) return null;
  const end = hhmm(offer.proposed_end_time) || addMinutes(start, 45);
  const cents = priceCents(offer.proposed_price);
  return {
    professional_id: offer.professional_id,
    customer_id: request.client_id,
    request_id: request.id,
    studio_id: studioId,
    booking_date: offer.proposed_date,
    start_time: start,
    end_time: end,
    duration_minutes: Math.max(minutesBetween(start, end), 0),
    status: "confirmed",
    source: "request",
    service_mode: "in_shop",
    service_name: request.title || request.category || "Haircut",
    service_price: cents === null ? null : cents / 100,
    total_amount_cents: cents,
    payment_status: "pay_at_shop",
    formatted_address: place?.formatted_address ?? null,
    location_lat: place?.location_lat ?? null,
    location_lng: place?.location_lng ?? null,
    reminder_24h_sent_at: nowIso,
    reminder_2h_sent_at: nowIso,
    reminder_dayof_sent_at: nowIso,
    completion_nudge_sent_at: nowIso,
    rebook_nudge_sent_at: nowIso,
    came_from: "request",
  };
}

// ---------------------------------------------------------------------------
// A week of believable activity for the sample shop (scripts/demo-shop.mts).

export type DemoBarber = {
  id: string;
  daysOff: number[]; // 0 = Sunday
  services: { id: string; name: string; price: number; minutes: number }[];
};

export type DemoShopHours = Record<number, [string, string][]>;

type Rand = () => number;

// Small seeded random so a given day always plans the same way.
export function seeded(seed: number): Rand {
  let s = seed >>> 0 || 1;
  return () => {
    s ^= s << 13;
    s ^= s >>> 17;
    s ^= s << 5;
    return ((s >>> 0) % 1_000_000) / 1_000_000;
  };
}

function addDays(date: string, days: number) {
  const d = new Date(`${date}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

function quarterHour(t: string) {
  const [h, m] = t.split(":").map(Number);
  return addMinutes("00:00", Math.ceil((h * 60 + m) / 15) * 15);
}

function dayOfWeek(date: string) {
  return new Date(`${date}T12:00:00Z`).getUTCDay();
}

// Walk-ins and callers (no accounts), used in turn so nobody is in two chairs.
const CLIENT_NAMES = [
  "Chris Lavallee", "Luca Moretti", "Isaac Grant", "Ryan Doucet", "Tyler Brooks", "Jamal Pierce", "Ben Novak",
  "Leo Martel", "Sean Walsh", "Omar Haddad", "Max Fontaine", "Zach Kim", "Andre Cole", "Mateo Cruz", "Hugo Bernard",
  "Drew Hanson", "Amir Saleh", "Cole Peters", "Vince Romano", "Jay Mercer", "Elliot Shaw", "Noel Dupuis",
];

export type PlannedSlot = {
  professionalId: string;
  date: string;
  start: string;
  end: string;
  service: { id: string; name: string; price: number; minutes: number };
  kind: "online" | "walk_in" | "phone";
  clientName: string;
  done: boolean;
  paidWith?: "card" | "cash" | "etransfer";
  tipCents?: number;
};

// Fills each barber's days from `from` to `to` (inclusive) with visits that
// never overlap and always sit inside both the shop's hours and the
// barber's days. Days before `today` are done and paid.
export function planDemoWeek(params: {
  from: string;
  to: string;
  today: string;
  hours: DemoShopHours;
  barbers: DemoBarber[];
  seed?: number;
}): PlannedSlot[] {
  const { from, to, today, hours, barbers } = params;
  const rand = seeded(params.seed ?? Number(today.replaceAll("-", "")));
  const out: PlannedSlot[] = [];
  for (let date = from; date <= to; date = addDays(date, 1)) {
    const dow = dayOfWeek(date);
    const windows = hours[dow];
    if (!windows?.length) continue;
    for (const barber of barbers) {
      if (barber.daysOff.includes(dow) || !barber.services.length) continue;
      const [open, close] = windows[0];
      let cursor = open;
      // Busier later in the week.
      const busy = dow >= 4 ? 0.62 : 0.45;
      while (true) {
        const service = barber.services[Math.floor(rand() * barber.services.length)];
        // Visits start on the quarter hour.
        const gap = rand() < busy ? 0 : rand() < 0.5 ? 15 : 45;
        const start = quarterHour(addMinutes(cursor, gap));
        const end = addMinutes(start, service.minutes);
        if (minutesBetween(end, close) < 0) break;
        if (rand() < busy + 0.15) {
          const r = rand();
          const kind = r < 0.55 ? "online" : r < 0.8 ? "walk_in" : "phone";
          const done = date < today;
          out.push({
            professionalId: barber.id,
            date,
            start,
            end,
            service,
            kind,
            clientName: CLIENT_NAMES[out.length % CLIENT_NAMES.length],
            done,
            ...(done && kind !== "online"
              ? { paidWith: rand() < 0.6 ? "card" : rand() < 0.7 ? "cash" : "etransfer", tipCents: rand() < 0.3 ? 0 : Math.round(service.price * (0.15 + rand() * 0.1)) * 100 }
              : {}),
          } as PlannedSlot);
        }
        cursor = end;
      }
    }
  }
  return out;
}

// Requests made-up clients send the sample shop. `minutesAgo` keeps them
// feeling fresh; `inDays` is when they'd like to come in.
export const DEMO_REQUESTS = [
  { title: "Skin fade for a wedding", description: "Low skin fade, a little longer on top. Wedding coming up.", budget: "$40", minutesAgo: 3, inDays: 1, time: "17:30" },
  { title: "Cut and beard tidy", description: "Beard's grown out. Want it shaped and a clean taper.", budget: "$55", minutesAgo: 18, inDays: 4, time: "12:00" },
  { title: "Kids cut for my son (8)", description: "Short on the sides, he sits still for about 20 minutes.", budget: "$28", minutesAgo: 47, inDays: 7, time: "10:30" },
  { title: "Textured crop, first visit", description: "New to the area. Looking for a regular barber.", budget: "$40", minutesAgo: 95, inDays: 5, time: "18:00" },
  { title: "Hot towel shave", description: "Treating myself before a job interview.", budget: "$30", minutesAgo: 160, inDays: 6, time: "14:15" },
] as const;

// A day and time for each sample request when the shop is open, the barber
// works and nothing else is booked, as close as possible to what's asked.
export function placeDemoRequests(params: {
  today: string;
  hours: DemoShopHours;
  barber: DemoBarber;
  slots: Pick<PlannedSlot, "professionalId" | "date" | "start" | "end">[];
  minutes?: number;
}) {
  const { today, hours, barber, slots, minutes = 50 } = params;
  const taken = slots.filter((s) => s.professionalId === barber.id).map((s) => ({ date: s.date, start: s.start, end: s.end }));
  return DEMO_REQUESTS.map((r) => {
    for (let day = Math.max(r.inDays, 1); day < 60; day++) {
      const date = addDays(today, day);
      const window = hours[dayOfWeek(date)]?.[0];
      if (!window || barber.daysOff.includes(dayOfWeek(date))) continue;
      const starts: string[] = [];
      for (let t = window[0]; minutesBetween(addMinutes(t, minutes), window[1]) >= 0; t = addMinutes(t, 15)) starts.push(t);
      starts.sort((a, b) => Math.abs(minutesBetween(a, r.time)) - Math.abs(minutesBetween(b, r.time)));
      const start = starts.find((t) => {
        const end = addMinutes(t, minutes);
        return !taken.some((x) => x.date === date && t < x.end && x.start < end);
      });
      if (!start) continue;
      taken.push({ date, start, end: addMinutes(start, minutes) });
      return { ...r, date, time: start };
    }
    return { ...r, date: addDays(today, r.inDays), time: r.time as string };
  });
}
