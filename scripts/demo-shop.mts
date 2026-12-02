// The sample shop for pitching LineUp to shop owners: "Northline Barber Co.",
// a fictional barbershop in Winnipeg's Exchange District with four barbers,
// a real-looking menu, hours, stock photos and a membership plan.
//
// It's a demo shop (studios.is_demo): reachable only by its link, labelled
// "Sample shop", never bookable, and its barbers are left unverified so they
// never show in Explore or get clients' requests. No reviews are made up;
// bookings and requests are, only by `activity`. Barbers have initials.
//
//   create: node --env-file=.env.local [--env-file=.env.testdb.local] scripts/demo-shop.mts create [--live] <photo-dir>
//   remove: node --env-file=.env.local [--env-file=.env.testdb.local] scripts/demo-shop.mts remove [--live]
//   activity: ... scripts/demo-shop.mts activity [--live]
//     Fills the sample shop with seven months of past visits, this week's
//     calendar, and fresh requests from made-up clients (demo.northline.client-*
//     @example.com), replacing any from before. Run it again to refresh the
//     dates before taking screenshots. Everything is marked is_demo: real
//     pros never see these requests and the sample barbers never see real ones.
//
// The live database is touched only with --live. The owner's sign-in (to show
// Studio in a pitch) is written to .env.demo.local, which git ignores; it is
// never printed.

import { createClient } from "@supabase/supabase-js";
import { randomBytes } from "node:crypto";
import { readFileSync, readdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { ALL_GUIDE_KEYS } from "../app/lib/guideContent.ts";
import { placeDemoRequests, planDemoWeek, seeded, type DemoBarber } from "../app/lib/demoShop.ts";
import { platformFeeCentsFor, splitBookingPayment, BOOKING_DEPOSIT_PERCENT } from "../app/lib/commission.ts";

const LIVE_REF = "rbsgsymjmptwczecgohb";
const SLUG = "northline-barber-co";
const EMAIL = (who: string) => `demo.northline.${who}@example.com`;
const BUCKET = "portfolio-images";

const BARBERS = [
  { who: "owner", name: "Malik Grant", bio: "Owner. Twelve years behind the chair; skin fades and sharp line-ups." },
  { who: "theo", name: "Theo Laurent", bio: "Scissor cuts, textured crops and longer styles." },
  { who: "dani", name: "Dani Okafor", bio: "Fades, designs and beard sculpting." },
  { who: "sam", name: "Sam Kowalski", bio: "Classic cuts and hot towel shaves." },
] as const;

const MENU = [
  { name: "Skin fade", price: 40, minutes: 45 },
  { name: "Classic cut", price: 35, minutes: 30 },
  { name: "Cut and beard", price: 55, minutes: 60 },
  { name: "Beard trim", price: 20, minutes: 20 },
  { name: "Kids cut (12 and under)", price: 28, minutes: 30 },
];

// Exchange District, Winnipeg: the area only, no street address.
const PLACE = { lat: 49.8994, lng: -97.1383, area: "Exchange District, Winnipeg", address: "Exchange District, Winnipeg, MB, Canada" };

function fail(msg: string): never {
  console.error(`✖ ${msg}`);
  process.exit(1);
}

const args = process.argv.slice(2);
const cmd = args[0];
const live = args.includes("--live");
const url = process.env.NEXT_PUBLIC_SUPABASE_URL || "";
const key = process.env.SUPABASE_SERVICE_ROLE_KEY || "";
if (!url || !key) fail("Supabase URL and service key are missing from the env files.");
const isLive = url.includes(LIVE_REF);
if (isLive && !live) fail("This is the live database. Add --live to confirm.");
if (!isLive && live) fail("--live was given, but this isn't the live database.");
const db = createClient(url, key, { auth: { persistSession: false } });
console.log(`Target: ${isLive ? "LIVE" : "test"} database`);

async function must<T>(label: string, p: PromiseLike<{ data: T; error: { message: string } | null }>): Promise<T> {
  const { data, error } = await p;
  if (error) fail(`${label}: ${error.message}`);
  return data;
}

async function demoUsers() {
  const out: { id: string; email: string }[] = [];
  for (let page = 1; page < 50; page += 1) {
    const { data, error } = await db.auth.admin.listUsers({ page, perPage: 1000 });
    if (error) fail(`listUsers: ${error.message}`);
    out.push(...data.users.filter((u) => u.email?.startsWith("demo.northline.") && u.email.endsWith("@example.com")).map((u) => ({ id: u.id, email: u.email! })));
    if (data.users.length < 1000) break;
  }
  return out;
}

async function remove() {
  const { data: studio } = await db.from("studios").select("id, is_demo").eq("slug", SLUG).maybeSingle();
  if (studio && !studio.is_demo) fail(`A real shop uses the link ${SLUG}; not touching it.`);
  if (studio) {
    const { data: files } = await db.storage.from(BUCKET).list(`studios/${studio.id}`);
    if (files?.length) await db.storage.from(BUCKET).remove(files.map((f) => `studios/${studio.id}/${f.name}`));
    for (const table of ["studio_photos", "membership_plans", "studio_members"]) await db.from(table).delete().eq("studio_id", studio.id);
  }
  const users = await demoUsers();
  const ids = users.map((u) => u.id);
  await clearActivity(studio?.id ?? null, ids);
  if (ids.length) {
    await db.from("professional_services").delete().in("professional_id", ids);
    await db.from("professional_availability").delete().in("professional_id", ids);
    await db.from("profiles").update({ studio_id: null }).in("id", ids);
  }
  if (studio) await must("delete studio", db.from("studios").delete().eq("id", studio.id));
  for (const id of ids) {
    await db.from("profiles").delete().eq("id", id);
    await db.auth.admin.deleteUser(id);
  }
  console.log(`✔ Removed the sample shop${studio ? "" : " (none found)"} and ${ids.length} demo accounts.`);
}

async function create(photoDir: string) {
  if (!photoDir) fail("Give the folder with the photos (cover first, by name order).");
  if ((await demoUsers()).length) fail("Demo accounts already exist. Run `remove` first.");
  const { data: taken } = await db.from("studios").select("id").eq("slug", SLUG).maybeSingle();
  if (taken) fail(`The link ${SLUG} is taken. Run \`remove\` first.`);

  // 1. Accounts. Random passwords; only the owner's is kept (for pitches).
  const ids: Record<string, string> = {};
  let ownerPassword = "";
  for (const b of BARBERS) {
    const password = randomBytes(18).toString("base64url");
    if (b.who === "owner") ownerPassword = password;
    const { data, error } = await db.auth.admin.createUser({ email: EMAIL(b.who), password, email_confirm: true, user_metadata: { full_name: b.name, demo: true } });
    if (error || !data.user) fail(`createUser ${b.who}: ${error?.message}`);
    ids[b.who] = data.user.id;
  }
  const now = new Date().toISOString();
  await must(
    "profiles",
    db.from("profiles").upsert(
      BARBERS.map((b) => ({
        id: ids[b.who],
        email: EMAIL(b.who),
        full_name: b.name,
        role: "professional",
        professional_type: "barber",
        professional_types: ["barber"],
        bio: b.bio,
        username: `northline-${b.who}`,
        terms_accepted: true,
        terms_accepted_at: now,
        privacy_accepted: true,
        privacy_accepted_at: now,
        marketing_consent: false,
        welcome_tour_seen_customer: true,
        welcome_tour_seen_professional: true,
        onboarding_checklist_dismissed: true,
        guides_seen: ALL_GUIDE_KEYS,
        email_request_notifications: false,
        email_offer_notifications: false,
        sms_notifications_enabled: false,
        weekly_summary_opt_out: true,
        weekly_push_opt_in: false,
        time_zone: "America/Winnipeg",
        direct_booking_enabled: true,
        public_availability_enabled: true,
        service_modes: ["in_shop"],
        location: PLACE.area,
        city: "Winnipeg",
        formatted_address: PLACE.address,
        location_lat: PLACE.lat,
        location_lng: PLACE.lng,
        // Never verified: keeps them out of Explore and search.
        verification_status: "unverified",
        // Sample side: they see only the sample shop's requests (see app/lib/demoShop.ts).
        is_demo: true,
      })),
      { defaultToNull: false },
    ),
  );

  // 2. The shop.
  const hours: Record<number, [string, string][]> = { 2: [["10:00", "19:00"]], 3: [["10:00", "19:00"]], 4: [["10:00", "20:00"]], 5: [["10:00", "20:00"]], 6: [["09:00", "17:00"]] };
  const studio = await must(
    "studio",
    db
      .from("studios")
      .insert({
        name: "Northline Barber Co.",
        owner_id: ids.owner,
        slug: SLUG,
        is_demo: true,
        plan: "studio_plus",
        subscription_status: "active",
        subscription_current_period_end: new Date(Date.now() + 3650 * 86_400_000).toISOString(),
        tagline: "Sharp fades and classic cuts in the Exchange.",
        about:
          "A four-chair barbershop in the Exchange District. Skin fades, scissor work, beard trims and hot towel shaves, with a coffee while you wait. Book your barber, or pick Anyone for the soonest chair.",
        address: PLACE.address,
        area_label: PLACE.area,
        lat: PLACE.lat,
        lng: PLACE.lng,
        trades: ["barber"],
        phone: "204-555-0142",
        hours,
        amenities: ["Walk-ins welcome", "Card accepted", "Near transit", "Free Wi-Fi", "Drinks offered", "Kids welcome"],
        commission_percent: 40,
        pay_at_shop_enabled: true,
      })
      .select("id")
      .single(),
  );
  if (!studio) fail("The shop wasn't created.");
  await must(
    "team",
    db.from("studio_members").insert(
      BARBERS.map((b) => ({
        studio_id: studio.id,
        profile_id: ids[b.who],
        role: b.who === "owner" ? "owner" : "member",
        status: "active",
        arrangement: "commission",
        takes_clients: true,
        joined_at: now,
        ...(b.who === "owner" ? {} : { invited_by: ids.owner, commission_percent: 40 }),
      })),
    ),
  );
  await must("link team", db.from("profiles").update({ studio_id: studio.id, subscription_plan: "pro", subscription_status: "active", plan_source: "studio" }).in("id", Object.values(ids)));

  // 3. Menu and hours. Everyone does the core menu; kids cuts are Malik and Sam.
  await must(
    "services",
    db.from("professional_services").insert(
      BARBERS.flatMap((b) =>
        MENU.filter((m) => !m.name.startsWith("Kids") || b.who === "owner" || b.who === "sam").map((m) => ({
          professional_id: ids[b.who],
          service_name: m.name,
          price: m.price,
          duration_minutes: m.minutes,
          is_active: true,
          is_bookable: true,
        })),
      ),
      { defaultToNull: false },
    ),
  );
  const off: Record<string, number[]> = { owner: [2], theo: [6], dani: [3], sam: [] };
  await must(
    "hours",
    db.from("professional_availability").insert(
      BARBERS.flatMap((b) =>
        Object.entries(hours)
          .filter(([d]) => !off[b.who].includes(Number(d)))
          .map(([d, w]) => ({ professional_id: ids[b.who], day_of_week: Number(d), start_time: w[0][0], end_time: w[0][1], is_active: true })),
      ),
      { defaultToNull: false },
    ),
  );

  // 4. A membership plan to show on the page (it can't be joined).
  await must("membership", db.from("membership_plans").insert({ studio_id: studio.id, name: "Fade Club", description: "Two cuts a month, booked any time. Skip the wait for a chair.", price_cents: 6500, visits_per_period: 2, active: true }));

  // 5. Photos: the first (by name) is the cover; the rest are the gallery.
  const files = readdirSync(photoDir).filter((f) => /\.jpe?g$/i.test(f)).sort();
  if (!files.length) fail("No .jpg photos in that folder.");
  const urls: string[] = [];
  for (const [i, f] of files.entries()) {
    const path = `studios/${studio.id}/northline-${i}.jpg`;
    const { error } = await db.storage.from(BUCKET).upload(path, readFileSync(join(photoDir, f)), { contentType: "image/jpeg", upsert: false });
    if (error) fail(`upload ${f}: ${error.message}`);
    urls.push(db.storage.from(BUCKET).getPublicUrl(path).data.publicUrl);
  }
  await must("cover", db.from("studios").update({ cover_url: urls[0] }).eq("id", studio.id));
  const captions = ["", "The floor", "Corner chairs", "Tools of the trade", "The waiting area", "By the window", "The clipper wall"];
  if (urls.length > 1) {
    await must("gallery", db.from("studio_photos").insert(urls.slice(1).map((u, i) => ({ studio_id: studio.id, url: u, caption: captions[i + 1] || null, sort: i }))));
  }

  writeFileSync(".env.demo.local", `# Sample shop owner sign-in (${isLive ? "live" : "test"} database). Git-ignored; keep it private.\nDEMO_SHOP_EMAIL=${EMAIL("owner")}\nDEMO_SHOP_PASSWORD=${ownerPassword}\n`, { mode: 0o600 });
  console.log(`✔ Sample shop ready: /shop/${SLUG} (${files.length} photos, ${BARBERS.length} barbers). Owner sign-in saved to .env.demo.local.`);
}


const CLIENTS = ["Jordan Reyes", "Marcus Bell", "Aiden Park", "Devon Hart", "Eli Santos", "Owen Fraser", "Nate Chen", "Kai Thompson", "Micah Bright", "Sam Iverson", "Theo Banks", "Paul Lavoie", "Rohan Mehta", "Derek Olson", "Finn Gallagher", "Marco Silva"];

function winnipegToday() {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "America/Winnipeg", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date());
}
function plusDays(date: string, n: number) {
  const d = new Date(`${date}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

// Everything the activity command makes; also run by `remove`.
async function clearActivity(studioId: string | null, demoIds: string[]) {
  if (studioId) {
    await db.from("shop_appointments").delete().eq("studio_id", studioId);
    await db.from("studio_request_passes").delete().eq("studio_id", studioId);
    await db.from("studio_clients").delete().eq("studio_id", studioId);
    await db.from("analytics_alerts").delete().eq("studio_id", studioId);
    await db.from("client_memberships").delete().eq("studio_id", studioId);
    await db.from("gift_cards").delete().eq("studio_id", studioId).is("stripe_payment_intent_id", null);
  }
  if (!demoIds.length) return;
  const { data: reqs } = await db.from("service_requests").select("id").in("client_id", demoIds);
  const reqIds = (reqs || []).map((r) => r.id as string);
  await db.from("notifications").delete().in("user_id", demoIds);
  await db.from("bookings").delete().in("customer_id", demoIds);
  if (reqIds.length) {
    await db.from("request_offers").delete().in("request_id", reqIds);
    await db.from("service_requests").delete().in("id", reqIds);
  }
}

async function activity() {
  const studio = await must("studio", db.from("studios").select("id, is_demo, owner_id, hours, commission_percent").eq("slug", SLUG).maybeSingle());
  if (!studio) fail("No sample shop yet. Run `create` first.");
  if (!studio.is_demo) fail(`The shop at ${SLUG} isn't the sample shop; not touching it.`);

  // The barbers, marked as the sample side.
  const members = await must("team", db.from("studio_members").select("profile_id").eq("studio_id", studio.id).eq("status", "active"));
  const barberIds = (members || []).map((m) => m.profile_id as string).filter(Boolean);
  const barberProfiles = await must("barbers", db.from("profiles").select("id, email").in("id", barberIds));
  if ((barberProfiles || []).some((p) => !String(p.email).startsWith("demo.northline."))) fail("A real account is on the sample shop's team; not touching it.");
  await must("mark barbers", db.from("profiles").update({ is_demo: true }).in("id", barberIds));

  // Made-up clients (example.com: no email ever reaches them; no phone, no push).
  const existing = new Map((await demoUsers()).map((u) => [u.email, u.id]));
  const clientIds: string[] = [];
  const now = new Date().toISOString();
  for (const [i, name] of CLIENTS.entries()) {
    const email = EMAIL(`client-${i + 1}`);
    let id = existing.get(email);
    if (!id) {
      const { data, error } = await db.auth.admin.createUser({ email, password: randomBytes(18).toString("base64url"), email_confirm: true, user_metadata: { full_name: name, demo: true } });
      if (error || !data.user) fail(`createUser client-${i + 1}: ${error?.message}`);
      id = data.user.id;
    }
    clientIds.push(id);
  }
  await must(
    "clients",
    db.from("profiles").upsert(
      clientIds.map((id, i) => ({
        id,
        email: EMAIL(`client-${i + 1}`),
        full_name: CLIENTS[i],
        role: "customer",
        is_demo: true,
        terms_accepted: true,
        terms_accepted_at: now,
        privacy_accepted: true,
        privacy_accepted_at: now,
        marketing_consent: false,
        email_request_notifications: false,
        email_offer_notifications: false,
        sms_notifications_enabled: false,
        weekly_summary_opt_out: true,
        weekly_push_opt_in: false,
        time_zone: "America/Winnipeg",
        city: "Winnipeg",
      })),
      { defaultToNull: false },
    ),
  );

  await clearActivity(studio.id, [...clientIds, ...barberIds]);

  // The calendar: about seven months done and paid (so Quarter compares with a full quarter before), then this week.
  const today = winnipegToday();
  const hours = Object.fromEntries(Object.entries((studio.hours || {}) as Record<string, [string, string][]>).map(([d, w]) => [Number(d), w]));
  const [services, availability] = await Promise.all([
    must("services", db.from("professional_services").select("id, professional_id, service_name, price, duration_minutes").in("professional_id", barberIds).eq("is_active", true)),
    must("hours", db.from("professional_availability").select("professional_id, day_of_week").in("professional_id", barberIds).eq("is_active", true)),
  ]);
  const barbers: DemoBarber[] = barberIds.map((id) => {
    const works = new Set((availability || []).filter((a) => a.professional_id === id).map((a) => Number(a.day_of_week)));
    return {
      id,
      daysOff: [0, 1, 2, 3, 4, 5, 6].filter((d) => !works.has(d)),
      services: (services || [])
        .filter((s) => s.professional_id === id)
        .map((s) => ({ id: s.id as string, name: s.service_name as string, price: Number(s.price), minutes: Number(s.duration_minutes) })),
    };
  });
  const slots = planDemoWeek({ from: plusDays(today, -215), to: plusDays(today, 6), today, hours, barbers });
  const cut = Number(studio.commission_percent ?? 40);
  const rand = seeded(Number(today.replaceAll("-", "")) + 7);
  const online = slots.filter((s) => s.kind === "online");
  const desk = slots.filter((s) => s.kind !== "online");

  const busy: { id: string; date: string; start: string; end: string }[] = [];
  const freeClient = (s: { date: string; start: string; end: string }) => {
    const first = Math.floor(rand() * clientIds.length);
    const order = clientIds.map((_, i) => clientIds[(first + i) % clientIds.length]);
    const id = order.find((c) => !busy.some((b) => b.id === c && b.date === s.date && s.start < b.end && b.start < s.end)) || order[0];
    busy.push({ id, date: s.date, start: s.start, end: s.end });
    return id;
  };
  const bookingRows = online.map((s) => {
    const cents = Math.round(s.service.price * 100);
    const fee = platformFeeCentsFor({ amountCents: cents, source: "direct_booking", inLiveStudio: true, profile: { subscription_plan: "pro", subscription_status: "active" } });
    const split = splitBookingPayment({ amountCents: cents, platformFeeCents: fee, depositPercent: BOOKING_DEPOSIT_PERCENT, studioCutPercent: cut });
    // Nothing upcoming claims to be paid online, so cancelling never reaches Stripe.
    const atShop = !s.done;
    return {
      professional_id: s.professionalId,
      customer_id: freeClient(s),
      studio_id: studio.id,
      booking_date: s.date,
      start_time: s.start,
      end_time: s.end,
      duration_minutes: s.service.minutes,
      service_id: s.service.id,
      service_name: s.service.name,
      service_price: s.service.price,
      status: s.done ? "completed" : "confirmed",
      completed_at: s.done ? `${s.date}T${s.end}:00-06:00` : null,
      source: "direct_booking",
      came_from: "booking_link",
      service_mode: "in_shop",
      formatted_address: PLACE.address,
      location_lat: PLACE.lat,
      location_lng: PLACE.lng,
      payment_status: atShop ? "pay_at_shop" : "paid",
      total_amount_cents: cents,
      // Shown as paid out; no Stripe money behind any of it.
      platform_fee_cents: atShop ? null : fee,
      studio_cut_cents: atShop ? 0 : split.studioCutCents,
      professional_payout_cents: atShop ? null : split.professionalPayoutCents,
      payout_status: s.done && !atShop ? "paid" : null,
      reminder_24h_sent_at: now,
      reminder_2h_sent_at: now,
      reminder_dayof_sent_at: now,
      completion_nudge_sent_at: now,
      rebook_nudge_sent_at: now,
    };
  });
  for (let i = 0; i < bookingRows.length; i += 200) await must("bookings", db.from("bookings").insert(bookingRows.slice(i, i + 200)));

  const deskRows = desk.map((s) => ({
    studio_id: studio.id,
    professional_id: s.professionalId,
    created_by: studio.owner_id,
    kind: s.kind,
    client_name: s.clientName,
    service_name: s.service.name,
    appointment_date: s.date,
    start_time: s.start,
    end_time: s.end,
    price_cents: Math.round(s.service.price * 100),
    shop_cut_cents: Math.round(s.service.price * cut),
    status: s.done ? "completed" : "booked",
    paid_with: s.done ? s.paidWith ?? "card" : null,
    tip_cents: s.done ? s.tipCents ?? 0 : 0,
  }));
  for (let i = 0; i < deskRows.length; i += 200) await must("front desk", db.from("shop_appointments").insert(deskRows.slice(i, i + 200)));

  // Fresh requests from made-up clients, waiting for an answer.
  const ownerBarber = barbers.find((b) => b.id === studio.owner_id);
  if (!ownerBarber) fail("The sample shop's owner isn't taking clients.");
  const placed = placeDemoRequests({ today, hours, barber: ownerBarber, slots });
  const requestRows = placed.map((r, i) => ({
    client_id: clientIds[i % clientIds.length],
    is_demo: true,
    status: "open",
    title: r.title,
    description: r.description,
    category: "haircut",
    categories: ["haircut"],
    target_profession: "barber",
    target_professions: ["barber"],
    service_mode: "in_shop",
    service_modes: ["in_shop"],
    budget: r.budget,
    preferred_date: r.date,
    preferred_start_time: r.time,
    timing_flexibility: "flexible",
    area_label: PLACE.area,
    area_lat: PLACE.lat,
    area_lng: PLACE.lng,
    location: PLACE.area,
    location_lat: PLACE.lat,
    location_lng: PLACE.lng,
    created_at: new Date(Date.now() - r.minutesAgo * 60_000).toISOString(),
  }));
  const requests = await must("requests", db.from("service_requests").insert(requestRows).select("id, title"));

  // The owner already passed one to Theo, to show passing work along.
  const theo = (barberProfiles || []).find((p) => p.email === EMAIL("theo"))?.id;
  const passed = requests?.[3];
  if (theo && passed) {
    await must("pass", db.from("studio_request_passes").insert({ studio_id: studio.id, request_id: passed.id, professional_id: theo, passed_by: studio.owner_id }));
  }
  // New-request alerts for the team (in the app only).
  await must(
    "alerts",
    db.from("notifications").insert(
      (requests || []).flatMap((r, i) =>
        barberIds.map((id) => ({
          user_id: id,
          request_id: r.id,
          is_read: false,
          type: id === theo && r.id === passed?.id ? "request_passed" : "request",
          title: id === theo && r.id === passed?.id ? `Malik passed you a request: ${r.title}. Send an offer.` : r.title,
          created_at: requestRows[i].created_at,
        })),
      ),
    ),
  );

  // The shop's client list: the made-up account clients and the walk-ins.
  // 555 numbers and no emails, so an invite can never reach anyone.
  const listNames = [...new Set([...CLIENTS, ...deskRows.map((d) => d.client_name as string)])];
  await must(
    "client list",
    db.from("studio_clients").insert(
      listNames.map((name, i) => ({ studio_id: studio.id, name, phone: `204-555-${String(100 + i).padStart(4, "0")}`, added_by: studio.owner_id })),
    ),
  );

  // Members on the shop's plans (no Stripe subscriptions behind them).
  let plans = await must("plans", db.from("membership_plans").select("id, name").eq("studio_id", studio.id).eq("active", true));
  if (!(plans || []).some((p) => p.name === "Beard Club")) {
    await must("beard club", db.from("membership_plans").insert({ studio_id: studio.id, name: "Beard Club", description: "Four beard trims a month with a hot towel finish.", price_cents: 4500, visits_per_period: 4, active: true }));
    plans = await must("plans", db.from("membership_plans").select("id, name").eq("studio_id", studio.id).eq("active", true));
  }
  const fade = (plans || []).find((p) => p.name !== "Beard Club") || plans![0];
  const beard = (plans || []).find((p) => p.name === "Beard Club") || fade;
  const memberRows = await must(
    "members",
    db
      .from("client_memberships")
      .insert(
        clientIds.slice(0, 11).map((id, i) => ({
          plan_id: (i % 3 === 2 ? beard : fade).id,
          studio_id: studio.id,
          customer_id: id,
          status: "active",
          current_period_start: `${plusDays(today, -((i * 3) % 28))}T12:00:00Z`,
          current_period_end: `${plusDays(today, 30 - ((i * 3) % 28))}T12:00:00Z`,
        })),
      )
      .select("id"),
  );
  await must(
    "member visits",
    db.from("membership_visits").insert((memberRows || []).slice(0, 8).map((m, i) => ({ membership_id: m.id, checked_in_by: studio.owner_id, visited_at: `${plusDays(today, -1 - (i % 6))}T18:00:00Z` }))),
  );

  // A few gift cards sold (no Stripe payment behind them; codes are made up).
  const code = () => `LU-${randomBytes(2).toString("hex").toUpperCase()}-${randomBytes(2).toString("hex").toUpperCase()}`;
  await must(
    "gift cards",
    db.from("gift_cards").insert(
      [10000, 5000, 7500, 5000, 2500].map((cents, i) => ({
        code: code(),
        studio_id: studio.id,
        amount_cents: cents,
        balance_cents: i === 1 ? 1500 : cents,
        currency: "cad",
        status: "active",
        buyer_id: clientIds[(i * 4 + 1) % clientIds.length],
        buyer_name: CLIENTS[(i * 4 + 1) % CLIENTS.length],
        recipient_name: ["Alex", "Dad", "Riley", "Sasha", "Jordan"][i],
        message: "Enjoy!",
        send_to_recipient: false,
        activated_at: `${plusDays(today, -(i * 9 + 2))}T16:00:00Z`,
        created_at: `${plusDays(today, -(i * 9 + 2))}T16:00:00Z`,
      })),
    ),
  );

  const upcoming = slots.filter((s) => !s.done).length;

  console.log(`✔ Sample shop activity for ${today}: ${upcoming} visits this week, ${slots.length - upcoming} past visits, ${requests?.length ?? 0} open requests.`);
}

if (cmd === "create") await create(args.filter((a) => !a.startsWith("--"))[1]);
else if (cmd === "remove") await remove();
else if (cmd === "activity") await activity();
else fail("Use `create <photo-dir>`, `activity` or `remove`.");
