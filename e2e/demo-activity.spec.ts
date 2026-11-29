import { test, expect, type Page } from "@playwright/test";
import { createClient } from "@supabase/supabase-js";

/**
 * The sample shop's activity (scripts/demo-shop.mts activity), on the test
 * database: its made-up requests show on its desk, can be passed to a barber
 * and answered, and an answer lands on the calendar. Real pros never see any
 * of it. Needs the sample shop and its activity on the test database:
 *   node --env-file=.env.local --env-file=.env.testdb.local scripts/demo-shop.mts create <photos>
 *   node --env-file=.env.local --env-file=.env.testdb.local scripts/demo-shop.mts activity
 * Re-run `activity` afterwards to reset it.
 */
test.describe.configure({ mode: "serial", timeout: 120_000 });

const url = process.env.NEXT_PUBLIC_SUPABASE_URL!;
const db = createClient(url, process.env.SUPABASE_SERVICE_ROLE_KEY!, { auth: { persistSession: false } });
const ids: Record<string, string> = {};
const TITLES = ["Skin fade for a wedding", "Cut and beard tidy", "Kids cut for my son (8)", "Textured crop, first visit", "Hot towel shave"];

async function signIn(p: Page, email: string) {
  await p.goto("/login");
  await p.locator('input[type="email"]').fill(email);
  await p.locator('input[type="password"]').fill(process.env.TEST_SEED_PASSWORD!);
  await p.getByRole("button", { name: "Sign in", exact: true }).click();
  await p.waitForURL((u) => !u.pathname.startsWith("/login"), { timeout: 60_000 });
}

test.beforeAll(async () => {
  expect(url.includes("rbsgsymjmptwczecgohb"), "test database only").toBe(false);
  const { data: studio } = await db.from("studios").select("id, is_demo, owner_id").eq("slug", "northline-barber-co").maybeSingle();
  test.skip(!studio?.is_demo, "no sample shop on the test database (run scripts/demo-shop.mts create)");
  const { count } = await db.from("service_requests").select("id", { count: "exact", head: true }).eq("is_demo", true).eq("status", "open");
  test.skip(!count, "no sample activity (run scripts/demo-shop.mts activity)");
  ids.studio = studio!.id;
  ids.owner = studio!.owner_id;
  // The sample owner signs in with the TEST password on the test database.
  await db.auth.admin.updateUserById(ids.owner, { password: process.env.TEST_SEED_PASSWORD! });
});

test("the shop's desk shows the made-up requests", async ({ page }) => {
  await signIn(page, "demo.northline.owner@example.com");
  await page.goto("/studio/requests");
  for (const t of TITLES.slice(1, 4)) await expect(page.getByText(t, { exact: true }).first()).toBeVisible({ timeout: 30_000 });
  // A typed range shows as typed, not run together.
  const { data: one } = await db.from("service_requests").select("id, budget").eq("is_demo", true).eq("title", TITLES[2]).eq("status", "open").single();
  await db.from("service_requests").update({ budget: "$35–45" }).eq("id", one!.id);
  await page.reload();
  await expect(page.getByText(/Budget \$35–45/).first()).toBeVisible({ timeout: 30_000 });
  await db.from("service_requests").update({ budget: one!.budget }).eq("id", one!.id);
  await page.screenshot({ path: `test-results/demo-requests-${test.info().project.name}.png`, fullPage: false });
});

test("a real pro never sees them", async ({ page }) => {
  await signIn(page, "lineup.test+basic@example.com");
  await page.goto("/requests");
  await expect(page.getByRole("heading", { level: 1 })).toBeVisible({ timeout: 30_000 });
  await page.waitForLoadState("networkidle");
  for (const t of TITLES) await expect(page.getByText(t, { exact: true })).toHaveCount(0);
});

test("the owner passes a request to a barber", async ({ page }) => {
  test.skip(test.info().project.name !== "desktop", "changes data; runs once");
  await signIn(page, "demo.northline.owner@example.com");
  await page.goto("/studio/requests");
  const card = page.locator("article").filter({ hasText: "Cut and beard tidy" });
  await expect(card).toBeVisible({ timeout: 30_000 });
  await card.getByRole("button", { name: /Pass to/ }).click();
  await page.getByRole("menuitem", { name: "Dani Okafor" }).click();
  const { data: dani } = await db.from("profiles").select("id").eq("email", "demo.northline.dani@example.com").single();
  await expect
    .poll(async () => (await db.from("studio_request_passes").select("id", { count: "exact", head: true }).eq("studio_id", ids.studio).eq("professional_id", dani!.id)).count, { timeout: 15_000 })
    .toBeGreaterThan(0);
});

test("the owner answers a request and it lands on the calendar", async ({ page }) => {
  test.skip(test.info().project.name !== "desktop", "changes data; runs once");
  const { data: req } = await db.from("service_requests").select("id, preferred_date, preferred_start_time").eq("is_demo", true).eq("title", "Skin fade for a wedding").eq("status", "open").single();
  await signIn(page, "demo.northline.owner@example.com");
  await page.goto(`/requests/${req!.id}/respond`);
  await expect(page.getByText("Get verified to send offers")).toHaveCount(0);
  await page.getByPlaceholder("$55").fill("40");
  await page.locator("textarea").first().fill("Can do the low skin fade. See you then.");
  // An end time is needed to go on the calendar: 50 minutes after their start,
  // on the form's ten-minute steps (starts are on the quarter hour).
  const [h, m] = String(req!.preferred_start_time).split(":").map(Number);
  const endMin = Math.floor((h * 60 + m + 45) / 10) * 10;
  const box = page.getByText("Your end time", { exact: true }).locator("xpath=..").getByRole("combobox");
  await box.nth(0).selectOption({ label: String(Math.floor(endMin / 60) % 12 || 12) });
  await box.nth(1).selectOption({ label: String(endMin % 60).padStart(2, "0") });
  await box.nth(2).selectOption({ label: endMin >= 720 ? "PM" : "AM" });
  await page.getByRole("button", { name: /send offer/i }).click();

  let booking: { id: string; booking_date: string; start_time: string; payment_status: string; status: string } | null = null;
  await expect
    .poll(async () => {
      booking = (await db.from("bookings").select("id, booking_date, start_time, payment_status, status").eq("request_id", req!.id).maybeSingle()).data;
      return booking ? "booked" : "waiting";
    }, { timeout: 30_000 })
    .toBe("booked");
  const b = booking as unknown as { booking_date: string; payment_status: string; status: string };
  expect(b.status).toBe("confirmed");
  expect(b.payment_status).toBe("pay_at_shop");
  const { data: after } = await db.from("service_requests").select("status, accepted_professional_id").eq("id", req!.id).single();
  expect(after).toMatchObject({ status: "accepted", accepted_professional_id: ids.owner });

  // Day view opens on today; step to the booked day.
  await page.goto("/studio/calendar");
  const today = new Intl.DateTimeFormat("en-CA", { year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date());
  const steps = Math.round((Date.parse(`${b.booking_date}T12:00:00Z`) - Date.parse(`${today}T12:00:00Z`)) / 86_400_000);
  for (let i = 0; i < steps; i++) await page.getByRole("button", { name: "Next day" }).click();
  await expect(page.getByText("Skin fade for a wedding").first()).toBeVisible({ timeout: 30_000 });
  await page.screenshot({ path: "test-results/demo-calendar-desktop.png" });
});

test("people can't put themselves on the sample side, or open it signed out", async () => {
  const anonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!;
  const anon = createClient(url, anonKey, { auth: { persistSession: false } });
  expect((await anon.from("service_requests").select("id")).data || []).toHaveLength(0);

  const c = createClient(url, anonKey, { auth: { persistSession: false } });
  const { data: s, error } = await c.auth.signInWithPassword({ email: "lineup.test+customer@example.com", password: process.env.TEST_SEED_PASSWORD! });
  expect(error).toBeNull();
  const me = s.user!.id;
  expect((await c.from("profiles").update({ is_demo: true }).eq("id", me)).error?.message).toMatch(/only be changed by LineUp/);
  const made = await c.from("service_requests").insert({ client_id: me, title: "TEST sneaky", category: "haircut", status: "open", is_demo: true });
  expect(made.error?.message).toMatch(/only be set by LineUp/);

  // Offers never cross between the two sides.
  const pro = createClient(url, anonKey, { auth: { persistSession: false } });
  const { data: p } = await pro.auth.signInWithPassword({ email: "lineup.test+basic@example.com", password: process.env.TEST_SEED_PASSWORD! });
  const { data: sample } = await db.from("service_requests").select("id").eq("is_demo", true).eq("status", "open").limit(1).single();
  const crossed = await pro.from("request_offers").insert({ request_id: sample!.id, professional_id: p.user!.id, proposed_price: "40" });
  expect(crossed.error?.message).toMatch(/not available/);
});
