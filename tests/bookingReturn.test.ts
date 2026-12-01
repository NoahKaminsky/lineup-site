import { describe, expect, it } from "vitest";
import { bookingReturnPath, readBookingHandoff, safeReturnPath } from "@/app/lib/returnTo";

describe("booking sign-in return", () => {
  it("round-trips the picked time, service and place", () => {
    const path = bookingReturnPath("/profile/abc", { date: "2026-12-03", time: "15:30:00", serviceId: "svc-1", mode: "in_shop" });
    expect(path.startsWith("/profile/abc?")).toBe(true);
    expect(path.endsWith("#availability")).toBe(true);
    const search = path.slice(path.indexOf("?"), path.indexOf("#"));
    expect(readBookingHandoff(search)).toEqual({ date: "2026-12-03", time: "15:30", service: "svc-1", mode: "in_shop" });
  });

  it("survives the login page's safety check", () => {
    const path = bookingReturnPath("/profile/abc", { date: "2026-12-03", time: "09:00", serviceId: "svc-1" });
    expect(safeReturnPath(path)).toBe(path);
  });

  it("leaves out what wasn't picked", () => {
    const path = bookingReturnPath("/profile/abc", { date: "2026-12-03", time: "09:00" });
    expect(readBookingHandoff(path.slice(path.indexOf("?"), path.indexOf("#")))).toEqual({ date: "2026-12-03", time: "09:00", service: null, mode: null });
  });

  it("ignores a broken or missing time", () => {
    expect(readBookingHandoff("?book=tomorrow")).toBeNull();
    expect(readBookingHandoff("")).toBeNull();
  });
});
