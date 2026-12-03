// Checks the database's access rules from the outside, the way an attacker
// would: with the public key, logged out and as TEST accounts. Test
// database only. Run: npm run test:security (after npm run testdb:seed).
import { createClient } from "@supabase/supabase-js";
const url = process.env.NEXT_PUBLIC_SUPABASE_URL!;
if (url.includes("rbsgsymjmptwczecgohb")) throw new Error("test database only");
const admin = createClient(url, process.env.SUPABASE_SERVICE_ROLE_KEY!, { auth: { persistSession: false } });
const anonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!;
async function as(email: string) {
  const c = createClient(url, anonKey, { auth: { persistSession: false } });
  const { data, error } = await c.auth.signInWithPassword({ email, password: process.env.TEST_SEED_PASSWORD! });
  if (error) throw error;
  return { c, id: data.user!.id };
}
let fails = 0;
const ok = (label: string, cond: boolean, extra?: unknown) => { if (!cond) fails++; console.log(cond ? "PASS" : "FAIL", label, cond ? "" : JSON.stringify(extra ?? "")); };
const png = new Blob([new Uint8Array([137, 80, 78, 71])], { type: "image/png" });
const cust = await as("lineup.test+customer@example.com");
const master = await as("lineup.test+master@example.com");
const basic = await as("lineup.test+basic@example.com");
const anon = createClient(url, anonKey, { auth: { persistSession: false } });
const cleanup: string[] = [];

// Storage
for (const bucket of ["avatars", "portfolio-images", "request-reference-photos"]) {
  const own = `${cust.id}/sec-check-${Date.now()}.png`;
  const r1 = await cust.c.storage.from(bucket).upload(own, png);
  ok(`${bucket}: upload to own folder`, !r1.error, r1.error?.message);
  if (!r1.error) cleanup.push(`${bucket}|${own}`);
  const r2 = await cust.c.storage.from(bucket).upload(`${master.id}/sec-check-${Date.now()}.png`, png);
  ok(`${bucket}: upload into someone else's folder refused`, !!r2.error);
  const victim = `${master.id}/sec-victim-${Date.now()}.png`;
  await admin.storage.from(bucket).upload(victim, png);
  cleanup.push(`${bucket}|${victim}`);
  await cust.c.storage.from(bucket).remove([victim]);
  const still = await admin.storage.from(bucket).list(master.id, { search: victim.split("/")[1] });
  ok(`${bucket}: deleting someone else's file refused`, (still.data || []).length === 1);
  const r4 = await anon.storage.from(bucket).upload(victim, png, { upsert: true });
  ok(`${bucket}: logged-out overwrite refused`, !!r4.error);
  const r5 = await cust.c.storage.from(bucket).remove([own]);
  ok(`${bucket}: delete own file`, !r5.error && (r5.data || []).length === 1, r5);
}

// Notifications
const n1 = await cust.c.from("notifications").insert({ user_id: master.id, type: "test", title: "TEST spoof", is_read: false });
ok("notification to a random user refused", !!n1.error);
const n2 = await cust.c.from("notifications").insert({ user_id: cust.id, type: "test", title: "TEST self", is_read: false }).select("id").single();
ok("notification to yourself still allowed", !n2.error, n2.error);
if (n2.data) await admin.from("notifications").delete().eq("id", n2.data.id);

// Reviews
const { data: done } = await admin.from("bookings").select("id, professional_id, customer_id").eq("customer_id", cust.id).eq("professional_id", master.id).eq("status", "completed").limit(1).maybeSingle();
const r1 = await cust.c.from("professional_reviews").insert({ professional_id: basic.id, reviewer_id: cust.id, rating: 1, comment: "TEST fake" });
ok("review of a pro you never booked refused", !!r1.error);
if (done) {
  const r2 = await cust.c.from("professional_reviews").insert({ professional_id: master.id, reviewer_id: cust.id, booking_id: done.id, rating: 5, comment: "TEST", pro_reply: "TEST fake reply" });
  ok("review with a made-up pro reply refused", !!r2.error);
  const r3 = await cust.c.from("professional_reviews").insert({ professional_id: master.id, reviewer_id: cust.id, booking_id: done.id, rating: 5, comment: "TEST real review" }).select("id").single();
  ok("review of your own completed booking allowed", !r3.error, r3.error);
  if (r3.data) await admin.from("professional_reviews").delete().eq("id", r3.data.id);
  const c1 = await master.c.from("customer_reviews").insert({ customer_id: cust.id, reviewer_id: master.id, booking_id: done.id, rating: 5 }).select("id").single();
  // 23505 = the seed already rated this booking: the rule let it through.
  ok("pro rates their own client: allowed", !c1.error || c1.error.code === "23505", c1.error);
  if (c1.data) await admin.from("customer_reviews").delete().eq("id", c1.data.id);
  const c2 = await basic.c.from("customer_reviews").insert({ customer_id: cust.id, reviewer_id: basic.id, booking_id: done.id, rating: 1 });
  ok("pro rating someone else's client refused", !!c2.error);
} else ok("found a completed TEST booking", false);

// Profiles: private fields stay private
const pub = await anon.from("profiles").select("id, full_name, role").eq("id", master.id).single();
ok("logged out: public profile fields readable", !pub.error && pub.data?.full_name != null, pub.error);
for (const col of ["email", "phone_number", "formatted_address", "location_lat", "stripe_account_id", "stripe_customer_id", "marketing_consent", "is_admin"]) {
  const r = await anon.from("profiles").select(col).limit(1);
  ok(`logged out: ${col} hidden`, !!r.error);
}
const peek = await cust.c.from("profiles").select("email, phone_number").eq("id", master.id);
ok("signed in: someone else's email and phone hidden", !!peek.error);
const star = await cust.c.from("profiles").select("*").limit(1);
ok("signed in: select * refused", !!star.error);
const mine = await cust.c.rpc("my_profile").select("id, email, terms_accepted").maybeSingle();
ok("my_profile: your own private fields", !mine.error && (mine.data as { id?: string } | null)?.id === cust.id && !!(mine.data as { email?: string } | null)?.email, mine.error);
const anonMine = await anon.rpc("my_profile");
ok("my_profile: refused when logged out", !!anonMine.error || (anonMine.data || []).length === 0);
const locs = await anon.rpc("pro_locations", { ids: [master.id, cust.id] });
const locIds = ((locs.data || []) as { id: string }[]).map((l) => l.id);
ok("pro_locations: pros only, never clients", !locs.error && locIds.includes(master.id) && !locIds.includes(cust.id), locs.error || locIds);
const { data: before } = await admin.from("profiles").select("bio").eq("id", cust.id).single();
const upd = await cust.c.from("profiles").update({ bio: "TEST security check" }).eq("id", cust.id);
ok("editing your own profile still works", !upd.error, upd.error);
// Onboarding's save: private fields written, nothing read back.
const ups = await cust.c.from("profiles").update({ bio: "TEST security check 2", phone_number: null, marketing_consent: false, terms_accepted: true }).eq("id", cust.id);
ok("saving private fields on your own profile (onboarding) still works", !ups.error, ups.error);
await admin.from("profiles").update({ bio: before?.bio ?? null }).eq("id", cust.id);
const other = await cust.c.from("profiles").update({ bio: "TEST hacked" }).eq("id", master.id).select("id");
ok("editing someone else's profile does nothing", !other.error ? (other.data || []).length === 0 : true);
const priv = await cust.c.from("profiles").update({ is_admin: true }).eq("id", cust.id);
ok("making yourself an admin refused", !!priv.error);

// Sign-ups
const s1 = await anon.from("lineup_signups").insert({ email: "lineup.test+spam@example.com" });
ok("direct newsletter insert refused", !!s1.error);

for (const c of cleanup) { const [b, p] = c.split("|"); await admin.storage.from(b).remove([p]); }
console.log(fails ? `${fails} FAILED` : "ALL PASSED");
process.exit(fails ? 1 : 0);
