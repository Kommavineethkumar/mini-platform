// The timeline of notes (cards/, "Show as: Timeline"): each day that has notes, newest first, with the month it begins and the
// quiet stretch before it; and the strip over it, which shows how much was written when. Pure: no SDK, no DOM.
import type { NoteView } from "../core";
import type { Group } from "../cards/model";

/** What stands beside and over a day's cards. */
export interface DayStop {
  /** Its first moment, where the person is. */
  day: number;
  /** The month, on its newest day that has notes, and how many notes it has. */
  month?: { name: string; notes: number };
  /** Between this day and the newer one above it: "Nothing for 3 weeks". */
  quiet?: string;
}

export const startOf = (ms: number): number => { const d = new Date(ms); d.setHours(0, 0, 0, 0); return d.getTime(); };
/** Stepped from noon: where the clocks go forward at midnight a day begins at one o'clock, and the days after it would too. */
const noon = (day: number): Date => { const d = new Date(day); d.setHours(12, 0, 0, 0); return d; };
const plus = (day: number, by: number): number => { const d = noon(day); d.setDate(d.getDate() + by); return startOf(d.getTime()); };
/** Whole days between two starts of a day: an hour more or less where the clocks change makes no difference. */
const daysFrom = (a: number, b: number): number => Math.round((b - a) / 86_400_000);
const count = (n: number, one: string): string => `${n.toLocaleString()} ${one}${n === 1 ? "" : "s"}`;

/** A stretch shorter than this is an ordinary pause and is not named. */
const QUIET_FROM = 14;
/** How long nothing was written, in the largest unit that is still true. */
export function quietWords(days: number): string {
  const months = Math.floor(days / 30.44), years = Math.floor(days / 365.25);
  return `Nothing for ${years >= 2 ? count(years, "year") : months >= 2 ? count(months, "month") : count(Math.floor(days / 7), "week")}`;
}

/** A day in full: "Today", "Yesterday", else "Thursday, December 24", with its year once that is another one. */
export function dayName(day: number, now: number): string {
  const back = daysFrom(day, startOf(now));
  if (back === 0) return "Today";
  if (back === 1) return "Yesterday";
  return new Date(day).toLocaleDateString(undefined, { weekday: "long", day: "numeric", month: "long", ...(new Date(day).getFullYear() === new Date(now).getFullYear() ? {} : { year: "numeric" }) });
}

/** The days that have notes, newest first, and in each its notes, newest first. `rank`: the time a note stands at. */
export function timelineOf(notes: readonly NoteView[], { now, rank }: { now: number; rank: (n: NoteView) => number }): (Group & { stop: DayStop })[] {
  const by = new Map<number, NoteView[]>(), months = new Map<string, number>(), monthOf = (day: number) => { const d = new Date(day); return `${d.getFullYear()}-${d.getMonth()}`; };
  // A clock that ran ahead elsewhere puts nothing after today.
  const at = new Map(notes.map((n) => [n.id, Math.min(rank(n), now)]));
  for (const n of [...notes].sort((a, b) => (at.get(b.id) ?? 0) - (at.get(a.id) ?? 0) || a.id.localeCompare(b.id))) {
    const day = startOf(at.get(n.id) ?? now), own = by.get(day), month = monthOf(day);
    if (own) own.push(n); else by.set(day, [n]);
    months.set(month, (months.get(month) ?? 0) + 1);
  }
  const year = new Date(now).getFullYear();
  let above: number | undefined;
  return [...by].map(([day, items]) => {
    const d = new Date(day), begins = above === undefined || monthOf(above) !== monthOf(day), gap = above === undefined ? 0 : daysFrom(day, above) - 1;
    above = day;
    const stop: DayStop = {
      day,
      ...(begins ? { month: { name: d.toLocaleDateString(undefined, d.getFullYear() === year ? { month: "long" } : { month: "long", year: "numeric" }), notes: months.get(monthOf(day)) ?? items.length } } : {}),
      ...(gap >= QUIET_FROM ? { quiet: quietWords(gap) } : {}),
    };
    return { id: `d${day}`, label: dayName(day, now), items, stop };
  });
}

// ---------------------------------------------------------------- the strip

/** One bar: from its first day up to, and without, `to`. */
export interface Bar { from: number; to: number; notes: number; /** "Nov 3 to Nov 9", as the tip says it. */ name: string; /** Said under it. */ tick?: string }
export type Unit = "day" | "week" | "month" | "quarter";
const LEAST = 14;
const begin = (day: number, unit: Unit, firstDay: number): number => {
  const d = noon(day);
  if (unit === "week") d.setDate(d.getDate() - ((d.getDay() - firstDay + 7) % 7));
  if (unit === "month") d.setDate(1);
  if (unit === "quarter") d.setMonth(Math.floor(d.getMonth() / 3) * 3, 1);
  return startOf(d.getTime());
};
const step = (from: number, unit: Unit, by: number): number => {
  if (unit === "day" || unit === "week") return plus(from, unit === "day" ? by : 7 * by);
  const d = noon(from); d.setMonth(d.getMonth() + by * (unit === "month" ? 1 : 3)); return startOf(d.getTime());
};
/** The finest bars that still fit side by side. */
export function unitFor(oldest: number, now: number): Unit {
  const days = daysFrom(startOf(oldest), startOf(now)) + 1;
  return days <= 62 ? "day" : days <= 7 * 110 ? "week" : days <= 30.44 * 120 ? "month" : "quarter";
}

/** The strip's bars, oldest first, up to today. Never fewer than two weeks' worth, so that a first note is not one wide block. */
export function barsOf(days: readonly { day: number; notes: number }[], now: number, firstDay: number, unit = unitFor(Math.min(now, ...days.map((d) => d.day)), now)): Bar[] {
  const say = (ms: number, o: Intl.DateTimeFormatOptions) => new Date(ms).toLocaleDateString(undefined, o), year = new Date(now).getFullYear();
  const bars: Bar[] = [], last = begin(now, unit, firstDay);
  let from = begin(Math.min(now, ...days.map((d) => d.day)), unit, firstDay);
  if (step(from, unit, LEAST - 1) > last) from = begin(step(last, unit, 1 - LEAST), unit, firstDay);
  for (; from <= last; from = step(from, unit, 1)) {
    const to = step(from, unit, 1), d = new Date(from), withYear = d.getFullYear() === year ? {} : { year: "numeric" as const }, before = bars.at(-1), was = before && new Date(before.from);
    const short = { day: "numeric", month: "short" } as const, end = plus(to, -1);
    const name = unit === "day" ? say(from, { weekday: "short", ...short, ...withYear }) : unit === "month" ? say(from, { month: "long", year: "numeric" }) : unit === "week" ? `${say(from, short)} to ${say(end, { ...short, ...withYear })}` : `${say(from, { month: "short" })} to ${say(end, { month: "short", year: "numeric" })}`;
    const newMonth = !was || was.getMonth() !== d.getMonth(), newYear = !was || was.getFullYear() !== d.getFullYear();
    const tick = unit === "month" || unit === "quarter" ? (newYear ? String(d.getFullYear()) : undefined) : !newMonth ? undefined : newYear && was ? String(d.getFullYear()) : say(from, { month: "short" });
    bars.push({ from, to, notes: 0, name, ...(tick ? { tick } : {}) });
  }
  let i = bars.length - 1;
  for (const { day, notes } of [...days].sort((a, b) => b.day - a.day)) {
    while (i > 0 && (bars[i]?.from ?? 0) > day) i--;
    const b = bars[i];
    if (b) b.notes += notes;
  }
  return bars;
}

/** The ticks there is room for: none stands closer than `room` px to the one before it, or runs over the end. */
export function ticksIn(bars: readonly Bar[], width: number, room: number): { at: number; words: string }[] {
  const out: { at: number; words: string }[] = [], one = width / Math.max(1, bars.length);
  bars.forEach((b, i) => {
    const x = i * one;
    if (b.tick && x + room * .75 <= width && (!out.length || x - (out.at(-1)?.at ?? 0) >= room)) out.push({ at: x, words: b.tick });
  });
  return out;
}

/** The day to go to for a bar: the newest of its days that has notes, else the nearest one there is. `days` newest first. */
export function dayFor(bar: Bar, days: readonly number[]): number | undefined {
  const inside = days.find((d) => d >= bar.from && d < bar.to);
  if (inside !== undefined) return inside;
  const mid = (bar.from + bar.to) / 2;
  return days.reduce<number | undefined>((best, d) => (best === undefined || Math.abs(d - mid) < Math.abs(best - mid) ? d : best), undefined);
}
