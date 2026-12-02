// What happens to each appointment in a calendar import, decided the same
// way on the review screen and when saving, so the review's counts are what
// actually gets added. Pure: no database, no browser.
//
//   history  already happened: kept as client history, never clash-checked
//   add      upcoming and free: goes on the calendar
//   already  exactly matches something an earlier import added: left alone
//   clash    upcoming and overlaps something: skipped, never replaced

export type Slot = { key: string; proId: string; date: string; start: string; end: string };
// Time that's already taken on a pro's calendar.
export type Taken = { proId: string; date: string; start: string; end: string; what: string; imported?: boolean };
// What the calendar outside the files says about one slot.
export type Outside = { already: true } | { clash: string } | null;
export type Verdict = { kind: "history" } | { kind: "add" } | { kind: "already" } | { kind: "clash"; what: string };
export type ShopNow = { dateKey: string; minutes: number };

export const IN_FILES = "another appointment in your files";
export const TWIN_IN_FILES = "the same appointment, listed twice in your files";

export const toMin = (t: string) => Number(t.slice(0, 2)) * 60 + Number(t.slice(3, 5));

export function isPastSlot(slot: { date: string; end: string }, now: ShopNow) {
  return slot.date < now.dateKey || (slot.date === now.dateKey && toMin(slot.end) <= now.minutes);
}

const overlaps = (a: { start: string; end: string }, b: { start: string; end: string }) =>
  toMin(a.start) < toMin(b.end) && toMin(a.end) > toMin(b.start);

// One slot against what's already on the calendar. Past slots only ever
// come back "already" (so importing a file twice adds nothing twice); they
// never clash, because a visit that already happened blocks no time.
export function checkSlot(slot: Slot, taken: Taken[], past: boolean): Outside {
  const hits = taken.filter((t) => t.proId === slot.proId && t.date === slot.date && overlaps(slot, t));
  if (hits.some((t) => t.imported && t.start === slot.start && t.end === slot.end)) return { already: true };
  if (past || !hits.length) return null;
  return { clash: hits[0].what };
}

// The review asks the server which rows clash; its answer maps a row key to
// what it clashes with, or to ALREADY. `answer` must be for the rows as they
// are now (null while a fresh check is on its way), never an older answer.
export const ALREADY = "__already__";
export function fromCheck(answer: Record<string, string> | null) {
  return (slot: Slot, past: boolean): Outside => {
    const said = answer?.[slot.key];
    if (said === ALREADY) return { already: true };
    return said && !past ? { clash: said } : null;
  };
}

// The server's answer for the review: the same checkSlot the save runs.
export function answerCheck(slots: Slot[], taken: Taken[], now: ShopNow) {
  const clashes: Record<string, string> = {};
  const already: string[] = [];
  for (const s of slots) {
    const o = checkSlot(s, taken, isPastSlot(s, now));
    if (o && "already" in o) already.push(s.key);
    else if (o) clashes[s.key] = o.clash;
  }
  return { clashes, already };
}

export function sortSlots<T extends Slot>(slots: T[]) {
  return [...slots].sort((a, b) => (a.date + a.start).localeCompare(b.date + b.start) || a.key.localeCompare(b.key));
}

// Every slot's verdict. `outside` says what the existing calendar thinks of
// a slot; overlaps inside the files themselves are found here: the earlier
// appointment is kept and the later one skipped.
export function planImport(slots: Slot[], outside: (slot: Slot, past: boolean) => Outside, now: ShopNow) {
  const verdicts = new Map<string, Verdict>();
  const kept = new Map<string, Slot[]>(); // pro|date -> upcoming slots being added
  for (const s of sortSlots(slots)) {
    const past = isPastSlot(s, now);
    const o = outside(s, past);
    if (o && "already" in o) {
      verdicts.set(s.key, { kind: "already" });
      continue;
    }
    if (past) {
      verdicts.set(s.key, { kind: "history" });
      continue;
    }
    if (o && "clash" in o) {
      verdicts.set(s.key, { kind: "clash", what: o.clash });
      continue;
    }
    const day = `${s.proId}|${s.date}`;
    const sameDay = kept.get(day) || [];
    const hit = sameDay.find((k) => overlaps(s, k));
    if (hit) {
      verdicts.set(s.key, { kind: "clash", what: hit.start === s.start && hit.end === s.end ? TWIN_IN_FILES : IN_FILES });
      continue;
    }
    kept.set(day, [...sameDay, s]);
    verdicts.set(s.key, { kind: "add" });
  }
  return verdicts;
}

export function countVerdicts(verdicts: Iterable<Verdict>) {
  const n = { add: 0, history: 0, already: 0, clash: 0 };
  for (const v of verdicts) n[v.kind]++;
  return n;
}
