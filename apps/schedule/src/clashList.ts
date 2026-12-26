// "Clashes" in the More menu: what this person has at the same time in the coming weeks, and for each a free time that one of the two could
// go to. Pure: ClashesDialog.tsx draws it, App.tsx writes the move and offers the way back.
//
// Two events clash when their hours lie over each other, or when the way to one (travel.ts) lies over the hours of the other. Whole days
// and anything longer than half a day say where someone is, not that they are in a meeting, so they clash with nothing. Two series that
// meet again and again are one clash, said with how often. What the person leaves as it is stays put away until one of the two changes.
import { overlaps, samePerson, takesTimeOf } from "./freeTime";
import { workDay } from "./lengths";
import { MINUTE, addDays, atMinute, isWeekend, minuteOfDay, startOfDay, type Occurrence, type Person, type Span } from "./model";
import type { WorkHours } from "./workHours";

/** How far ahead clashes are looked for, and how far after a clash a free time is. */
export const CLASH_DAYS = 28;
export const MOVE_DAYS = 14;
const LONG = 12 * 60 * MINUTE;
/** A day has room after this, but nobody means that. */
const LATEST = 22 * 60;

export interface ClashPair {
  /** The same for as long as neither event changes its time. */
  key: string;
  a: Occurrence;
  b: Occurrence;
  /** Only the way to one of them is in the way. */
  travel: boolean;
  /** How many more times the two meet in these weeks. */
  again: number;
}

const byStart = (a: Occurrence, b: Occurrence): number => a.value.start - b.value.start || a.value.end - b.value.end || (a.id < b.id ? -1 : 1);
const part = (o: Occurrence): string => `${o.private ? "me:" : ""}${o.eventId}@${o.repeating ? `${minuteOfDay(o.value.start)}-${minuteOfDay(o.value.end)}` : `${o.value.start}-${o.value.end}`}`;

/** The clashes among `mine`, everything that takes the person's time, soonest first. `holds`: the hours with the way there and back. */
export function clashPairs(mine: readonly Occurrence[], now: number, holds: (o: Occurrence) => Span = (o) => o.value): ClashPair[] {
  const all = mine.filter((o) => o.value.end > now && o.value.end - o.value.start <= LONG).sort(byStart).map((o) => ({ o, held: holds(o) }));
  const found = new Map<string, ClashPair>();
  // The way there can begin long before an event, so the order of the starts alone does not end the search.
  const reach = Math.max(0, ...all.map(({ o, held }) => o.value.start - held.start));
  all.forEach(({ o: a, held }, i) => {
    for (let j = i + 1; j < all.length; j++) {
      const next = all[j];
      if (!next || next.o.value.start - reach >= held.end) break;
      const b = next.o, hours = overlaps(a.value, b.value);
      if (!hours && !overlaps(held, b.value) && !overlaps(a.value, next.held)) continue;
      const key = [part(a), part(b)].sort().join("|"), had = found.get(key);
      if (had) had.again++; else found.set(key, { key, a, b, travel: !hours, again: 0 });
    }
  });
  return [...found.values()].sort((x, y) => x.b.value.start - y.b.value.start || (x.key < y.key ? -1 : 1));
}

/** Whether this person can move an event without speaking for somebody else: it can be changed, and is theirs or has nobody else on it. */
const canMove = (o: Occurrence, me: Person, allMine: boolean): boolean => !o.readOnly && (allMine || o.private || samePerson(o.value.host, me));
const others = (o: Occurrence, me: Person): number => (o.private ? 0 : [o.value.host, ...o.value.attendees].filter((p) => !samePerson(p, me)).length);

/** Which of the two is the easier one to move: fewer people hear of it, then one that does not repeat, then the later one. Null when neither is theirs to move.
 *  `allMine`: a schedule nobody else sees, where every event is the person's, whatever name its host has. */
export function movesOf(p: ClashPair, me: Person, allMine = false): Occurrence | null {
  return [p.a, p.b].filter((o) => canMove(o, me, allMine)).sort((x, y) => (allMine ? 0 : others(x, me) - others(y, me)) || Number(x.repeating) - Number(y.repeating) || y.value.start - x.value.start)[0] ?? null;
}

/**
 * A free time as long as `o`: the first one after what is in the way that day, else the same clock time on one of the next days. An event
 * in working hours stays in them and off the weekend; one in the evening stays in the evening. `taken`: what everyone on it has on, the
 * person's own with the way there and back.
 */
export function freeTimeFor(o: Occurrence, taken: readonly Span[], now: number, hours?: WorkHours): Span | null {
  const { start, end } = o.value, length = end - start, day = startOfDay(start), work = workDay(day, hours);
  const atWork = !isWeekend(start) && start >= work.from && end <= work.to;
  const free = (s: Span): boolean => s.start > now && !taken.some((t) => overlaps(t, s));
  const last = atWork ? work.to : atMinute(day, LATEST);
  for (let at = start, i = 0; i <= taken.length && at + length <= last; i++) {
    const s = { start: at, end: at + length };
    if (free(s)) return s;
    at = quarter(Math.max(at + MINUTE, ...taken.filter((t) => overlaps(t, s)).map((t) => t.end)));
  }
  for (let i = 1; i <= MOVE_DAYS; i++) {
    const on = addDays(day, i), from = atMinute(on, minuteOfDay(start)), s = { start: from, end: from + length };
    if (isWeekend(on) === isWeekend(start) && free(s)) return s;
  }
  return null;
}
const quarter = (ts: number): number => { const d = new Date(ts); return new Date(d.getFullYear(), d.getMonth(), d.getDate(), d.getHours(), Math.ceil(d.getMinutes() / 15) * 15).getTime(); };

/** What everyone on `o` has on, of `all`. The person's own events are given by what they hold (the way there and back too). */
export function takenAround(o: Occurrence, all: readonly Occurrence[], me: Person, mine: (x: Occurrence) => Span | null): Span[] {
  const people = o.private ? [] : [o.value.host, ...o.value.attendees].filter((p) => !samePerson(p, me));
  return all.filter((x) => x.id !== o.id && x.value.end - x.value.start <= LONG * 2).flatMap((x) => {
    const own = mine(x);
    return own ? [own] : people.some((p) => takesTimeOf(x, p, me)) ? [{ start: x.value.start, end: x.value.end }] : [];
  });
}

// ------------------------------------------------------------------ left as they are

export const LEFT_KEY = "schedule.clashes.left.v1";
const KEPT = 200;
export const readLeft = (v: unknown): string[] => (Array.isArray(v) ? v.filter((x): x is string => typeof x === "string" && x.length < 600).slice(-KEPT) : []);
export const withLeft = (list: readonly string[], key: string, on: boolean): string[] => [...list.filter((k) => k !== key), ...(on ? [key] : [])].slice(-KEPT);

/** "2 in the next 4 weeks"; "None new" when all of them were left as they are. */
export const clashesSaid = (n: number): string => (n === 0 ? "None new" : `${n} in the next ${CLASH_DAYS / 7} weeks`);
