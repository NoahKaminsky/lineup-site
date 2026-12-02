import { describe, expect, it } from "vitest";
import {
  ALREADY,
  IN_FILES,
  TWIN_IN_FILES,
  answerCheck,
  checkSlot,
  countVerdicts,
  fromCheck,
  isPastSlot,
  planImport,
  type Slot,
  type Taken,
} from "@/app/lib/calendarImport/clashes";

// Wed Dec 2 2026, 3:00pm in the shop.
const now = { dateKey: "2026-12-02", minutes: 15 * 60 };
const THEO = "theo";
const MALIK = "malik";

const slot = (key: string, proId: string, date: string, start: string, end: string): Slot => ({ key, proId, date, start, end });

// What the review does: ask the "server" (answerCheck over the same taken
// times), then plan with that answer. What the save does: plan straight
// against the taken times. The two must always agree.
const review = (slots: Slot[], taken: Taken[]) => {
  const { clashes, already } = answerCheck(slots, taken, now);
  const answer: Record<string, string> = { ...clashes };
  for (const k of already) answer[k] = ALREADY;
  return planImport(slots, fromCheck(answer), now);
};
const save = (slots: Slot[], taken: Taken[]) => planImport(slots, (s, past) => checkSlot(s, taken, past), now);

// The sample shop on Nov 26: Malik had a phone booking 10–11 and a LineUp
// booking 11–11:30; on Dec 15 he has a walk-in 9–10.
const taken: Taken[] = [
  { proId: MALIK, date: "2026-11-26", start: "10:00", end: "11:00", what: "a walk-in or phone booking" },
  { proId: MALIK, date: "2026-11-26", start: "11:00", end: "11:30", what: "a LineUp booking" },
  { proId: MALIK, date: "2026-12-15", start: "09:00", end: "10:00", what: "a walk-in or phone booking" },
];

describe("past appointments are always kept as client history", () => {
  it("knows what's past, down to the minute today", () => {
    expect(isPastSlot({ date: "2026-12-01", end: "23:00" }, now)).toBe(true);
    expect(isPastSlot({ date: "2026-12-02", end: "15:00" }, now)).toBe(true);
    expect(isPastSlot({ date: "2026-12-02", end: "15:01" }, now)).toBe(false);
    expect(isPastSlot({ date: "2026-12-03", end: "09:00" }, now)).toBe(false);
  });

  it("never clash-checks a past row, even on top of a booking", () => {
    const rows = [slot("jordan", MALIK, "2026-11-26", "10:00", "10:45"), slot("casey", MALIK, "2026-11-26", "11:00", "11:30")];
    for (const plan of [review(rows, taken), save(rows, taken)]) {
      expect(plan.get("jordan")).toEqual({ kind: "history" });
      expect(plan.get("casey")).toEqual({ kind: "history" });
    }
  });

  it("keeps past rows that overlap each other in the files", () => {
    const rows = [slot("a", THEO, "2026-11-24", "09:00", "10:00"), slot("b", THEO, "2026-11-24", "09:30", "10:30")];
    expect(countVerdicts(save(rows, []).values())).toEqual({ add: 0, history: 2, already: 0, clash: 0 });
  });

  it("still won't add a past visit twice when the same file is imported again", () => {
    const imported: Taken[] = [{ proId: THEO, date: "2026-11-24", start: "09:00", end: "10:00", what: "an appointment already imported", imported: true }];
    const rows = [slot("a", THEO, "2026-11-24", "09:00", "10:00")];
    expect(review(rows, imported).get("a")).toEqual({ kind: "already" });
    expect(save(rows, imported).get("a")).toEqual({ kind: "already" });
  });

  it("ignores a stale clash the review was told about for a past row", () => {
    const plan = planImport([slot("a", MALIK, "2026-11-26", "10:00", "10:45")], fromCheck({ a: "a LineUp booking" }), now);
    expect(plan.get("a")).toEqual({ kind: "history" });
  });

  it("the 2 Dec run-through: 8 past visits given to Malik are all kept", () => {
    const rows = [
      slot("noor-csv", MALIK, "2026-11-02", "13:00", "13:45"),
      slot("noor-ics", MALIK, "2026-11-03", "11:00", "12:00"),
      slot("jordan", MALIK, "2026-11-26", "10:00", "10:45"),
      slot("casey", MALIK, "2026-11-26", "11:00", "11:30"),
      slot("riley", MALIK, "2026-11-27", "11:00", "12:00"),
      slot("devon", MALIK, "2026-11-27", "14:30", "15:00"),
      slot("ava-w", MALIK, "2026-11-28", "09:15", "09:30"),
      slot("ava", MALIK, "2026-11-30", "13:00", "14:00"),
    ];
    expect(countVerdicts(review(rows, taken).values())).toEqual({ add: 0, history: 8, already: 0, clash: 0 });
    expect(countVerdicts(save(rows, taken).values())).toEqual({ add: 0, history: 8, already: 0, clash: 0 });
  });
});

describe("upcoming clashes, and rechecking after a reassign", () => {
  const dec15 = (pro: string) => slot("dec15", pro, "2026-12-15", "09:00", "10:00");

  it("a row on a free calendar is added; moved onto a busy one it clashes", () => {
    expect(review([dec15(THEO)], taken).get("dec15")).toEqual({ kind: "add" });
    expect(review([dec15(MALIK)], taken).get("dec15")).toEqual({ kind: "clash", what: "a walk-in or phone booking" });
    expect(save([dec15(MALIK)], taken).get("dec15")).toEqual({ kind: "clash", what: "a walk-in or phone booking" });
  });

  it("an answer for the old team member doesn't carry over", () => {
    // Checked while it was Theo's: no clash. Reassigned to Malik, the review
    // has no answer yet (null) rather than Theo's, then gets Malik's.
    const forTheo = answerCheck([dec15(THEO)], taken, now);
    expect(forTheo.clashes).toEqual({});
    const waiting = planImport([dec15(MALIK)], fromCheck(null), now);
    expect(waiting.get("dec15")).toEqual({ kind: "add" }); // not trusted: the save button waits for the check
    const forMalik = answerCheck([dec15(MALIK)], taken, now);
    expect(planImport([dec15(MALIK)], fromCheck(forMalik.clashes), now).get("dec15")).toEqual({
      kind: "clash",
      what: "a walk-in or phone booking",
    });
  });

  it("moving two rows onto the same person makes the later one clash", () => {
    const rows = [slot("a", THEO, "2026-12-22", "09:00", "10:00"), slot("b", MALIK, "2026-12-22", "09:30", "10:00")];
    expect(countVerdicts(review(rows, []).values())).toEqual({ add: 2, history: 0, already: 0, clash: 0 });
    const moved = rows.map((r) => ({ ...r, proId: MALIK }));
    for (const plan of [review(moved, []), save(moved, [])]) {
      expect(plan.get("a")).toEqual({ kind: "add" });
      expect(plan.get("b")).toEqual({ kind: "clash", what: IN_FILES });
    }
  });

  it("the same appointment listed twice is added once", () => {
    const rows = [slot("a", THEO, "2026-12-29", "09:00", "10:00"), slot("b", THEO, "2026-12-29", "09:00", "10:00")];
    expect(save(rows, []).get("b")).toEqual({ kind: "clash", what: TWIN_IN_FILES });
  });

  it("a row that clashes outside the files doesn't push out a later one", () => {
    const rows = [slot("a", MALIK, "2026-12-15", "09:00", "10:00"), slot("b", MALIK, "2026-12-15", "09:30", "10:30")];
    for (const plan of [review(rows, taken), save(rows, taken)]) {
      expect(plan.get("a")?.kind).toBe("clash");
      expect(plan.get("b")?.kind).toBe("clash"); // 9:30 still overlaps the 9–10 walk-in
    }
    const later = [slot("a", MALIK, "2026-12-15", "09:00", "10:00"), slot("b", MALIK, "2026-12-15", "10:00", "11:00")];
    expect(save(later, taken).get("b")).toEqual({ kind: "add" });
  });

  it("time off blocks upcoming rows but not past ones", () => {
    const off: Taken[] = [
      { proId: THEO, date: "2026-12-22", start: "00:00", end: "24:00", what: "their time off" },
      { proId: THEO, date: "2026-11-24", start: "00:00", end: "24:00", what: "their time off" },
    ];
    const rows = [slot("up", THEO, "2026-12-22", "09:00", "10:00"), slot("past", THEO, "2026-11-24", "09:00", "10:00")];
    for (const plan of [review(rows, off), save(rows, off)]) {
      expect(plan.get("up")).toEqual({ kind: "clash", what: "their time off" });
      expect(plan.get("past")).toEqual({ kind: "history" });
    }
  });

  it("the review's count is what the save adds, across a mixed import", () => {
    const rows = [
      slot("p1", MALIK, "2026-11-26", "10:00", "10:45"),
      slot("p2", THEO, "2026-11-24", "09:00", "10:00"),
      dec15(MALIK),
      slot("u2", THEO, "2026-12-22", "09:00", "10:00"),
      slot("u3", THEO, "2026-12-22", "09:15", "09:45"),
      slot("u4", THEO, "2026-12-29", "09:00", "10:00"),
    ];
    const r = countVerdicts(review(rows, taken).values());
    const s = countVerdicts(save(rows, taken).values());
    expect(r).toEqual(s);
    expect(r).toEqual({ add: 2, history: 2, already: 0, clash: 2 });
  });
});
