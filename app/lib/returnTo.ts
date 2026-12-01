// Where to send someone after they sign in, sign up (through email
// confirmation) or finish onboarding: e.g. back to the pro's calendar they
// were about to book. Only same-site paths are accepted, so a crafted link
// can't bounce people to another website.

const KEY = "lu_return_to";

export function safeReturnPath(value: string | null | undefined): string | null {
  if (!value) return null;
  const path = value.trim();
  if (!path.startsWith("/") || path.startsWith("//") || path.startsWith("/\\")) return null;
  if (path.startsWith("/login") || path.startsWith("/auth/") || path.startsWith("/onboarding")) return null;
  return path.slice(0, 500);
}

// Kept in localStorage too, so it survives a sign-up's email confirmation
// (which reopens the site in a fresh page).
export function rememberReturnTo(path: string | null | undefined) {
  const safe = safeReturnPath(path);
  if (!safe) return;
  try {
    localStorage.setItem(KEY, JSON.stringify({ path: safe, at: Date.now() }));
  } catch {
    // storage unavailable: the ?next= param still carries it
  }
}

// Read and clear. Stale after a day.
export function takeReturnTo(): string | null {
  try {
    const raw = localStorage.getItem(KEY);
    localStorage.removeItem(KEY);
    if (!raw) return null;
    const { path, at } = JSON.parse(raw) as { path: string; at: number };
    if (Date.now() - at > 24 * 3600 * 1000) return null;
    return safeReturnPath(path);
  } catch {
    return null;
  }
}

export function loginHref(returnPath: string, mode: "signin" | "signup" = "signin") {
  const params = new URLSearchParams({ next: returnPath });
  if (mode === "signup") params.set("mode", "signup");
  return `/login?${params.toString()}`;
}

// Forget a saved return path that starts with this prefix (e.g. an invite
// link once it's been accepted), so later sign-ins don't land back on it.
export function forgetReturnTo(prefix: string) {
  try {
    const raw = localStorage.getItem(KEY);
    if (!raw) return;
    const { path } = JSON.parse(raw) as { path: string };
    if (typeof path === "string" && path.startsWith(prefix)) localStorage.removeItem(KEY);
  } catch {
    // nothing saved, or storage unavailable
  }
}

// Booking a pro's time while signed out: the sign-in link carries the time,
// service and place they picked, so they land back on it instead of starting
// over. The profile page reads it back with readBookingHandoff.
export function bookingReturnPath(
  pathname: string,
  pick: { date: string; time: string; serviceId?: string | null; mode?: string | null }
) {
  const params = new URLSearchParams({ book: `${pick.date}T${pick.time.slice(0, 5)}` });
  if (pick.serviceId) params.set("service", pick.serviceId);
  if (pick.mode) params.set("mode", pick.mode);
  return `${pathname}?${params.toString()}#availability`;
}

export function readBookingHandoff(search: string) {
  const params = new URLSearchParams(search);
  const m = /^(\d{4}-\d{2}-\d{2})T(\d{2}:\d{2})$/.exec(params.get("book") || "");
  if (!m) return null;
  return { date: m[1], time: m[2], service: params.get("service"), mode: params.get("mode") };
}
