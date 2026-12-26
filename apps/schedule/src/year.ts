// The year: how much is on each day, how strongly that is shaded, and what the year comes to in words. Pure: YearView.tsx draws it.
//
// A day is shaded by how many events are on it, which a person can count again on the day itself. Whole days (a trip, a day off) are
// marked as spans and not shaded: one holiday is not a busy day. Both make it a day with something planned.
import { addDays, daysBetween, startOfDay, startOfMonth, startOfWeek, type Occurrence, type Span, type WeekStart } from "./model";
import { isWholeDays } from "./wholeDays";

export function startOfYear(ts: number): number { return new Date(new Date(ts).getFullYear(), 0, 1).getTime(); }

/** Every midnight of the year that holds `ts`. */
export function yearDays(ts: number): number[] {
  const y = new Date(ts).getFullYear(), length = daysBetween(new Date(y, 0, 1).getTime(), new Date(y + 1, 0, 1).getTime());
  return Array.from({ length }, (_, i) => new Date(y, 0, 1 + i).getTime());
}

/** The same day `n` months on, or the last day of a month that is too short for it. Twelve months are a year: 29 February becomes the 28th. */
export function sameDayMonthsOn(ts: number, n: number): number {
  const d = new Date(ts), last = new Date(d.getFullYear(), d.getMonth() + n + 1, 0).getDate();
  return new Date(d.getFullYear(), d.getMonth() + n, Math.min(d.getDate(), last)).getTime();
}

/** Empty places before the 1st of a month, in a week that starts on `weekStart`. */
export const blanksBefore = (first: number, weekStart: WeekStart): number => (new Date(first).getDay() - weekStart + 7) % 7;

export interface YearDay {
  /** Its midnight. */
  day: number;
  /** Events with a time that are on it. */
  events: number;
  /** Whole days it is one of, by title; at most as many as are said. */
  whole: string[];
}
/** How many whole days are named of one day; more are said when the day is opened. */
const NAMED = 3;

/** What is on each day of `days` (one after the other, no gaps). An event that runs over midnight is on both days. */
export function countYear(entries: readonly Occurrence[], days: readonly number[]): YearDay[] {
  const out = days.map((day): YearDay => ({ day, events: 0, whole: [] }));
  const first = days[0];
  if (first === undefined) return out;
  // By place in the year, not by looking each day up: a full schedule has many thousand times in a year.
  const at = new Map(days.map((d, i) => [d, i]));
  for (const { value: v } of entries) {
    const from = startOfDay(v.start), whole = isWholeDays(v);
    let i = from < first ? 0 : at.get(from);
    if (i === undefined) continue;
    for (; i < out.length; i++) {
      const d = out[i];
      if (!d || d.day >= v.end) break;
      if (!whole) d.events++;
      else if (d.whole.length < NAMED && !d.whole.includes(v.title)) d.whole.push(v.title);
    }
  }
  return out;
}

/** What the shade of a day counts. Of a search, the whole days it finds too: they are what was looked for. */
export const amountOf = (d: Pick<YearDay, "events" | "whole">, searching = false): number => (searching ? d.events + d.whole.length : d.events);

// ------------------------------------------------------------------ shades

export type Level = 0 | 1 | 2 | 3 | 4;
/** One shade: the counts it stands for; `to` is null for "or more". */
export interface Step { level: Level; from: number; to: number | null }
/** The darkest shade starts at this many events, unless most busy days of the year have more. */
const FULL = 6;

/**
 * The shades of a year. They keep to the same numbers (1, 2 to 3, 4 to 5, 6 or more) so that two years can be compared, and only
 * where a tenth of the busy days have more than that do they stretch: a big team's year would be one dark block. While a search is
 * on, the days it finds are what matters, so the most it finds on one day is the darkest.
 */
export function stepsOf(days: readonly YearDay[], searching = false): Step[] {
  const busy = days.map((d) => amountOf(d, searching)).filter((n) => n > 0).sort((a, b) => a - b);
  const top = searching ? Math.max(1, busy.at(-1) ?? 1) : Math.max(FULL, busy[Math.floor(busy.length * 0.9)] ?? 0);
  const from = [1, Math.ceil(top / 3), Math.ceil((2 * top) / 3), top];
  const steps: Step[] = [];
  from.forEach((n, i) => {
    const next = from[i + 1];
    // Two shades that would start at the same number are one, the darker.
    if (next !== n) steps.push({ level: (i + 1) as Level, from: n, to: next === undefined ? null : next - 1 });
  });
  return steps;
}
export const levelOf = (n: number, steps: readonly Step[]): Level => steps.reduce<Level>((l, s) => (n >= s.from ? s.level : l), 0);

export const LEVEL_SAID: Record<Level, string> = { 0: "Nothing planned", 1: "Light", 2: "Some", 3: "Busy", 4: "Very busy" };
/** "1", "2–3", "6 or more". */
export const stepSaid = (s: Step): string => (s.to === null ? `${s.from} or more` : s.to === s.from ? `${s.from}` : `${s.from}–${s.to}`);
export const matchesCount = (n: number): string => `${n} ${n === 1 ? "match" : "matches"}`;
export const eventsCount = (n: number): string => `${n} ${n === 1 ? "event" : "events"}`;

/** A day in words: "Busy, 4 events, all day: Lisbon trip". The shade is said with its word, never only drawn. */
export function daySaid(d: YearDay, level: Level, searching = false): string {
  if (searching) { const n = amountOf(d, true); return n > 0 ? [matchesCount(n), ...d.whole].join(", ") : "no match"; }
  const words = [d.events > 0 ? `${LEVEL_SAID[level].toLowerCase()}, ${eventsCount(d.events)}` : "", d.whole.length > 0 ? `all day: ${d.whole.join(", ")}` : ""].filter(Boolean);
  return words.length > 0 ? words.join(", ") : LEVEL_SAID[0].toLowerCase();
}

// ------------------------------------------------------------------ the whole year

/** Events of each month, by when they start; one from the year before counts in January. */
export function monthTotals(entries: readonly Occurrence[], year: number): number[] {
  const out = Array.from({ length: 12 }, () => 0), first = startOfYear(year);
  for (const o of entries) { const m = new Date(Math.max(o.value.start, first)).getMonth(); out[m] = (out[m] ?? 0) + 1; }
  return out;
}

export interface YearSum {
  /** The months with the most events: one, or two that have as many. Empty when more are alike, or nothing is planned. */
  busiest: number[];
  most: number;
  /** Days with nothing on them, from `from` on. */
  open: number;
  /** The longest run of such days, when it is a week or more. `end` is its last day. */
  run: Span | null;
}
const RUN_LEAST = 7;
/** `from`: today in the year that is going on, so that it speaks of days that can still be used. */
export function yearSum(days: readonly YearDay[], totals: readonly number[], from: number, taken: (day: number) => boolean = () => false): YearSum {
  const most = Math.max(0, ...totals), top = most > 0 ? totals.flatMap((n, m) => (n === most ? [m] : [])) : [];
  let open = 0, start: number | null = null, length = 0, run: Span | null = null, best = RUN_LEAST - 1;
  for (const d of days) {
    if (d.day < from) continue;
    if (d.events > 0 || d.whole.length > 0 || taken(d.day)) { start = null; length = 0; continue; }
    open++; length++;
    start ??= d.day;
    if (length > best) { best = length; run = { start, end: d.day }; }
  }
  return { busiest: top.length <= 2 ? top : [], most, open, run };
}

/** Whole days that are not over at `from`, each event once and soonest first. */
export function wholeAhead(entries: readonly Occurrence[], from: number): Occurrence[] {
  const seen = new Set<string>();
  return entries.filter((o) => isWholeDays(o.value) && o.value.end > from).sort((a, b) => a.value.start - b.value.start || (a.id < b.id ? -1 : 1))
    .filter((o) => { const key = `${o.private}${o.eventId}`; if (seen.has(key)) return false; seen.add(key); return true; });
}

/** Time that is taken on one day, overlapping events counted once. */
export function bookedOn(spans: readonly Span[], day: number): number {
  const next = addDays(day, 1);
  let to = day, sum = 0;
  for (const s of [...spans].sort((a, b) => a.start - b.start)) {
    const from = Math.max(s.start, to), end = Math.min(s.end, next);
    if (end > from) { sum += end - from; to = end; }
  }
  return sum;
}

/** Where a key goes from a day, in a year of small months: by day, by week, to the ends of the week or the year, or a month on. Null for any other key. */
export function stepDay(e: Pick<KeyboardEvent, "key" | "ctrlKey" | "metaKey">, day: number, weekStart: WeekStart, rtl: boolean): number | null {
  const ctrl = e.ctrlKey || e.metaKey, side = rtl ? -1 : 1;
  if (ctrl && e.key !== "Home" && e.key !== "End") return null;
  switch (e.key) {
    case "ArrowRight": return addDays(day, side);
    case "ArrowLeft": return addDays(day, -side);
    case "ArrowDown": return addDays(day, 7);
    case "ArrowUp": return addDays(day, -7);
    case "PageDown": return sameDayMonthsOn(day, 1);
    case "PageUp": return sameDayMonthsOn(day, -1);
    // Within the month, whose first and last weeks may be short.
    case "Home": return ctrl ? startOfYear(day) : Math.max(startOfWeek(day, weekStart), startOfMonth(day));
    case "End": return ctrl ? new Date(new Date(day).getFullYear(), 11, 31).getTime()
      : Math.min(addDays(startOfWeek(day, weekStart), 6), addDays(sameDayMonthsOn(startOfMonth(day), 1), -1));
    default: return null;
  }
}

/** Of what a search left, the time a person most likely means: the next one from `today`, else the last one that was. */
export function nearestOf(entries: readonly Occurrence[], today: number): Occurrence | undefined {
  const next = entries.filter((o) => o.value.start >= today).reduce<Occurrence | undefined>((a, b) => (a && a.value.start <= b.value.start ? a : b), undefined);
  return next ?? entries.reduce<Occurrence | undefined>((a, b) => (a && a.value.start >= b.value.start ? a : b), undefined);
}
