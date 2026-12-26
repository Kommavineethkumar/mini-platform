// The rows of a table on their days: which row is on which day, which days a month or a week has, where the calendar opens, and which
// columns it goes by before the person chose any. A day is a whole number, the days since 1970, so nothing here knows of clocks or
// zones. Pure, and worked out once for a sheet, its rows and a column.
import { sayDate } from "@mini/sdk/days";
import type { Sheet } from "@mini/tables";
import { DAY, EMPTY, keysOf, MONTH_NAMES, monthStart, NUMBER, showDate, weekdayOf, WEEKDAYS } from "@mini/tables/ask";

export type Mode = "month" | "week";
export interface Days {
  /** The rows of each day that has any, in the order of the table. */
  by: ReadonlyMap<number, readonly number[]>;
  /** The days that have rows, from the first. */
  days: readonly number[];
  /** Rows on no day: nothing is written there, or something that is no date ("TBC"). */
  none: readonly number[];
}
const NOBODY: readonly number[] = [];
export const rowsOn = (d: Days, day: number): readonly number[] => d.by.get(day) ?? NOBODY;

const kept = new WeakMap<readonly number[], { sheet: Sheet; col: number; clock: boolean; days: Days }>();
/** `clock`: the rows of a day by their time of day. Not when the person put the table in an order of their own. */
export function daysOf(sheet: Sheet, rows: readonly number[], col: number, clock = false): Days {
  const had = kept.get(rows);
  if (had && had.sheet === sheet && had.col === col && had.clock === clock) return had.days;
  const { key, state } = keysOf(sheet, col), by = new Map<number, number[]>(), none: number[] = [];
  for (const r of rows) {
    if (state[r] !== NUMBER) { none.push(r); continue; }
    const day = Math.floor(key[r] / DAY), there = by.get(day);
    if (there) there.push(r); else by.set(day, [r]);
  }
  if (clock && sheet.columns[col]?.timed) for (const list of by.values()) if (list.length > 1) list.sort((a, b) => key[a] - key[b]);
  // What is written without being a day comes first: it wants looking at.
  none.sort((a, b) => +(state[a] === EMPTY) - +(state[b] === EMPTY));
  const days = { by, days: [...by.keys()].sort((a, b) => a - b), none };
  kept.set(rows, { sheet, col, clock, days });
  return days;
}

// ---- days -----------------------------------------------------------------------------------------------------
export const msOf = (day: number): number => day * DAY;
export const dateOf = (day: number): { y: number; m: number; d: number } => { const t = new Date(msOf(day)); return { y: t.getUTCFullYear(), m: t.getUTCMonth(), d: t.getUTCDate() }; };
export const dayAt = (y: number, m: number, d = 1): number => Math.floor(monthStart(y, m, d) / DAY);
export const mondayOf = (day: number): number => day - weekdayOf(msOf(day));
/** The first day of the month a day is in. */
export const monthOf = (day: number): number => { const { y, m } = dateOf(day); return dayAt(y, m); };
/** The same day so many months on, or the last one of a shorter month. */
export function monthsOn(day: number, by: number): number { const { y, m, d } = dateOf(day), last = dateOf(dayAt(y, m + by + 1, 0)).d; return dayAt(y, m + by, Math.min(d, last)); }
/** The weeks on screen, each from Monday: all that a month touches, or the one. */
export function weeksOf(day: number, mode: Mode): number[][] {
  const week = (from: number): number[] => Array.from({ length: 7 }, (_, i) => from + i);
  if (mode === "week") return [week(mondayOf(day))];
  const first = monthOf(day), next = monthsOn(first, 1), out: number[][] = [];
  for (let from = mondayOf(first); from < next; from += 7) out.push(week(from));
  return out;
}
/** "March 2026", "2 to 8 March 2026", "30 March to 5 April 2026"; "March 2 to March 8, 2026" where the month is said first. */
export function titleOf(day: number, mode: Mode): string {
  const a = dateOf(mode === "month" ? day : mondayOf(day)), b = dateOf(mondayOf(day) + 6), monthFirst = sayDate(1, "M").startsWith("M");
  if (mode === "month") return `${MONTH_NAMES[a.m]} ${a.y}`;
  return `${a.m === b.m && !monthFirst ? a.d : sayDate(a.d, MONTH_NAMES[a.m], a.y === b.y ? undefined : a.y)} to ${sayDate(b.d, MONTH_NAMES[b.m], b.y)}`;
}
/** "Friday 3 Apr 2026", in the order used where the person is. */
export const dayName = (day: number): string => { const { y, m, d } = dateOf(day); return sayDate(d, MONTH_NAMES[m].slice(0, 3), y, WEEKDAYS[weekdayOf(msOf(day))]); };
/** "3 Apr 2026". */
export const shortDay = (day: number): string => showDate(msOf(day));
/** "1 Apr", for the first days of a month among those of another. */
export const dayMonth = (day: number): string => { const { m, d } = dateOf(day); return sayDate(d, MONTH_NAMES[m].slice(0, 3)); };

/** The day with rows that is closest to another, the later one of two. Null when no row has a day. */
export function nearest({ days }: Days, to: number): number | null {
  let lo = 0, hi = days.length;
  while (lo < hi) { const mid = (lo + hi) >> 1; if (days[mid] < to) lo = mid + 1; else hi = mid; }
  const after = days[lo], before = days[lo - 1];
  if (after === undefined) return before ?? null;
  return before === undefined || after - to <= to - before ? after : before;
}
/** The first and the last day that are looked at. */
export const spanOf = (day: number, mode: Mode): readonly [from: number, to: number] => { const from = mode === "week" ? mondayOf(day) : monthOf(day); return [from, mode === "week" ? from + 6 : monthsOn(from, 1) - 1]; };
/** How many rows those days have. */
export function countIn(d: Days, day: number, mode: Mode): number { const [from, to] = spanOf(day, mode); let n = 0; for (let x = from; x <= to; x++) n += rowsOn(d, x).length; return n; }
/** Where it opens: on today while its month has rows, otherwise on the closest day that has some. */
export const opensOn = (d: Days, today: number, mode: Mode = "month"): number => (countIn(d, today, mode) ? today : nearest(d, today) ?? today);

// ---- which columns, before the person chose any ------------------------------------------------------------------
const LOOKED_AT = 600;
export interface Sample { filled: number; words: number; length: number; seen: number }
/** What a column is like, from some of its rows. */
export function sample(sheet: Sheet, col: number): Sample {
  const seen = Math.min(sheet.rows, LOOKED_AT), words = new Set<string>();
  let filled = 0, length = 0;
  // Of a long table some rows, never at even steps: rows that come in turns would all look the same.
  for (let i = 0; i < seen; i++) { const r = sheet.rows > LOOKED_AT ? Math.floor(((i * 0.618034) % 1) * sheet.rows) : i; const t = sheet.text(r, col).trim(); if (t) { filled++; length += t.length; words.add(t.toLowerCase()); } }
  return { filled, words: words.size, length: filled ? length / filled : 0, seen };
}
/** The columns of dates. */
export const dateColumns = (sheet: Pick<Sheet, "columns">): number[] => sheet.columns.flatMap((c, i) => (c.kind === "date" ? [i] : []));
/** The date column that says something for the most rows, or -1. */
export function bestDate(sheet: Sheet): number {
  let best = -1, most = -1;
  for (const c of dateColumns(sheet)) { const { state } = keysOf(sheet, c); let n = 0; for (const s of state) if (s === NUMBER) n++; if (n > most) { most = n; best = c; } }
  return best;
}
const TITLE = /\b(name|title|task|event|item|subject|what|description|project|client|customer|meeting|topic)\b/i, STATE = /\b(status|state|stage|type|category|kind|priority|phase|team|group|area)\b/i;
export interface Picked { title: number; colour: number; show: number[] }
/** What names a card, what colours it and what stands under it, for a table nobody has set up. */
export function guess(sheet: Sheet, date: number): Picked {
  const all = sheet.columns.map((c, i) => ({ i, c, ...sample(sheet, i) })).filter((x) => x.i !== date), words = all.filter((x) => x.c.kind === "text" && x.filled);
  // A few words that come back again and again sort the rows; a different one in each row names them.
  const sorts = all.filter((x) => (x.c.kind === "text" || x.c.kind === "yesno") && x.words > 1 && x.words <= 8 && x.filled >= x.words * 1.5 && x.length <= 24);
  const colour = (sorts.find((x) => STATE.test(x.c.name)) ?? sorts[0])?.i ?? -1;
  const names = words.filter((x) => x.i !== colour), title = (names.find((x) => TITLE.test(x.c.name) && x.filled * 2 > x.seen) ?? [...names].sort((a, b) => b.words - a.words || a.i - b.i)[0] ?? all.find((x) => x.i !== colour && x.filled) ?? all[0])?.i ?? date;
  const show = all.filter((x) => x.i !== title && x.i !== colour && x.c.kind !== "date" && x.filled * 2 > x.seen && x.length <= 28).slice(0, 2).map((x) => x.i);
  return { title, colour, show };
}
