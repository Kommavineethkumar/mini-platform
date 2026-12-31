// Sorting rows into the groups of a question: one for each word, each step of time, each round range of numbers. Every row
// lands in exactly one, so that the groups always add up to the whole.
import type { Every, Question, Sheet } from "../types";
import { compareWords, EMPTY, keysOf, NUMBER, ranksOf, wordsOf } from "./cells";
import { DAY, MONTH_NAMES, nextOf, showDate, showEdge, startOf, WEEKDAYS, weekdayOf } from "./show";

export interface Split {
  /** For each of the rows given, in the same order, its group. */
  at: Int32Array;
  labels: string[];
  /** Where a group stands in the order of its own kind: time, size, the alphabet. */
  place: number[];
  /** Steps of time between the first and the last that no row is in and that got no group, for there are too many. */
  unshown: number;
}
/** Whether a group is one of its kind, and not the rows with no date, or with something there that is none. */
export const isKind = (s: Split, group: number): boolean => s.place[group] < BEFORE_LAST;

/** More groups than this for quiet days would say nothing, and a year typed as 0206 would ask for thousands. */
const MOST_QUIET = 4_000;
/** So many different numbers still each get a group of their own: a score out of 20, the hours of a day. */
const MOST_NUMBERS = 20;
const RANGES = 10;
const LAST = Number.MAX_VALUE, BEFORE_LAST = Number.MAX_VALUE / 2;

const none = (sheet: Sheet, col: number): string => `No ${sheet.columns[col].name}`;

/** The step of time that gives a chart a person can read, from how long the dates run. */
export function everyFor(sheet: Sheet, col: number, rows: readonly number[]): Every {
  const { key } = keysOf(sheet, col);
  let low = Number.POSITIVE_INFINITY, high = Number.NEGATIVE_INFINITY;
  for (const r of rows) { const k = key[r]; if (k < low) low = k; if (k > high) high = k; }
  const days = high < low ? 0 : (high - low) / DAY;
  return days <= 31 ? "day" : days <= 70 ? "week" : days <= 3 * 366 ? "month" : days <= 8 * 366 ? "quarter" : "year";
}

const nameAt = (names: readonly string[], w: string): number => w.length < 3 ? -1 : names.findIndex((n) => n.toLowerCase() === w || n.slice(0, 3).toLowerCase() === w || (w === "sept" && n === "September") || (w.length > 3 && WEEKDAYS.includes(n) && n.toLowerCase().startsWith(w)));
/** "Mar", "March 2026", "Tue", "Q2 2026" in the order of the calendar, or null when a word is none of these. */
function calendarPlace(word: string): { of: "month" | "day" | "quarter"; at: number } | null {
  const m = /^([a-z]{3,9})\.?(?:[\s-]+'?(\d{4}|\d{2}))?$/.exec(word), q = /^q([1-4])(?:[\s-]+(\d{4}))?$/.exec(word);
  if (q) return { of: "quarter", at: Number(q[2] ?? 0) * 4 + Number(q[1]) };
  if (!m) return null;
  const month = nameAt(MONTH_NAMES, m[1]);
  if (month >= 0) return { of: "month", at: (m[2] ? Number(m[2].length === 2 ? `20${m[2]}` : m[2]) : 0) * 12 + month };
  const day = m[2] ? -1 : nameAt(WEEKDAYS, m[1]);
  return day >= 0 ? { of: "day", at: day } : null;
}
/** Which day of the week a word names, 0 for Monday, or -1. */
export const weekdayNamed = (word: string): number => { const p = calendarPlace(word.trim().toLowerCase()); return p?.of === "day" ? p.at : -1; };
/** The places of a column whose words are all months, all weekdays or all quarters: "Apr" before "Mar" helps nobody. */
export function calendarOf(sheet: Sheet, col: number): number[] | null {
  if (sheet.columns[col]?.kind !== "text") return null;
  const { folds } = wordsOf(sheet, col), out = [LAST];
  if (folds.length < 2 || folds.length > 600) return null;
  let kind = "";
  for (let i = 1; i < folds.length; i++) {
    const p = calendarPlace(folds[i]);
    if (!p || (kind && p.of !== kind)) return null;
    kind = p.of;
    out.push(p.at);
  }
  return out;
}

/** Whether groups follow each other in time, so that the latest can come first. */
export const canBeLatest = (sheet: Sheet, by: Question["by"]): boolean => !!by && by.every !== "weekday" && (sheet.columns[by.column]?.kind === "date" || !!calendarOf(sheet, by.column));

/** The order the groups come in when the question names none: time and sizes run on, words start with the most. */
export const orderOf = (sheet: Sheet, q: Question): NonNullable<Question["order"]> => {
  if (q.order && (q.order !== "latest" || canBeLatest(sheet, q.by))) return q.order;
  const kind = q.by && sheet.columns[q.by.column]?.kind;
  return kind === "date" || kind === "number" || (q.by && calendarOf(sheet, q.by.column)) ? "own" : "most";
};

/** Numbers groups as they come, by an id of any kind. */
class Groups {
  readonly labels: string[] = [];
  readonly place: number[] = [];
  private readonly ids = new Map<number | string, number>();
  of(id: number | string, label: () => string, place: number): number {
    let g = this.ids.get(id);
    if (g === undefined) { g = this.labels.length; this.ids.set(id, g); this.labels.push(label()); this.place.push(place); }
    return g;
  }
}

/** `quiet`: also a group for each step of time (or range) between the first and the last that no row is in, and for each of the `days` of the week. */
export function split(sheet: Sheet, by: NonNullable<Question["by"]>, rows: readonly number[], quiet: boolean, days: readonly number[] = [0, 1, 2, 3, 4, 5, 6]): Split {
  const col = by.column, column = sheet.columns[col], at = new Int32Array(rows.length), groups = new Groups();
  const empty = () => groups.of("empty", () => none(sheet, col), LAST);
  let unshown = 0;
  const done = (): Split => ({ at, labels: groups.labels, place: groups.place, unshown });

  if (column.kind === "text") {
    const { code, labels } = wordsOf(sheet, col), place = calendarOf(sheet, col) ?? ranksOf(sheet, col), seen = new Int32Array(labels.length).fill(-1);
    for (let i = 0; i < rows.length; i++) {
      const c = code[rows[i]];
      if (seen[c] < 0) seen[c] = c ? groups.of(c, () => labels[c], place[c]) : empty();
      at[i] = seen[c];
    }
    return done();
  }

  const { key, state } = keysOf(sheet, col);
  const odd = (r: number, label: string): number => state[r] === EMPTY ? empty() : groups.of("other", () => label, BEFORE_LAST);

  if (column.kind === "yesno") {
    const { code, labels, counts } = wordsOf(sheet, col), best = new Map<number, number>();
    for (let r = 0; r < sheet.rows; r++) if (state[r] === NUMBER) { const b = best.get(key[r]); if (b === undefined || counts[code[r]] > counts[b]) best.set(key[r], code[r]); }
    for (let i = 0; i < rows.length; i++) { const r = rows[i], k = key[r]; at[i] = state[r] === NUMBER ? groups.of(k, () => labels[best.get(k) ?? 0], -k) : odd(r, "Neither yes nor no"); }
    return done();
  }

  if (column.kind === "date" && by.every === "weekday") {
    for (let i = 0; i < rows.length; i++) { const r = rows[i], day = weekdayOf(key[r]); at[i] = state[r] === NUMBER ? groups.of(day, () => WEEKDAYS[day], day) : odd(r, "Not a date"); }
    if (quiet && rows.length) for (const day of days) groups.of(day, () => WEEKDAYS[day], day);
    return done();
  }

  if (column.kind === "date") {
    const every = by.every ?? everyFor(sheet, col, rows), seen = new Map<number, number>();
    const group = (start: number): number => groups.of(start, () => showDate(start, every), start);
    let first = Number.POSITIVE_INFINITY, last = Number.NEGATIVE_INFINITY;
    for (let i = 0; i < rows.length; i++) {
      const r = rows[i];
      if (state[r] !== NUMBER) { at[i] = odd(r, "Not a date"); continue; }
      const day = Math.floor(key[r] / DAY);
      let g = seen.get(day);
      if (g === undefined) {
        const start = startOf(key[r], every);
        if (start < first) first = start;
        if (start > last) last = start;
        g = group(start);
        seen.set(day, g);
      }
      at[i] = g;
    }
    if (quiet && last > first) {
      const steps: number[] = [];
      let between = 0;
      for (let t = nextOf(first, every); t < last; t = nextOf(t, every)) if (++between <= MOST_QUIET) steps.push(t);
      if (between <= MOST_QUIET) for (const t of steps) group(t);
      else unshown = between - (new Set(seen.values()).size - 2);
    }
    return done();
  }

  const found: number[] = [], different = new Set<number>();
  for (const r of rows) if (state[r] === NUMBER) { found.push(key[r]); if (different.size <= MOST_NUMBERS) different.add(key[r]); }
  // A year, an id or a code names something: "2024 to 2026" would hide what was asked for.
  const ranges = different.size > MOST_NUMBERS && (column.adds || column.look.percent) ? rangesOf(sheet, col, found) : null;
  for (let i = 0; i < rows.length; i++) {
    const r = rows[i], k = key[r];
    if (state[r] !== NUMBER) at[i] = odd(r, "Not a number");
    else if (ranges) { const n = ranges.find(k); at[i] = groups.of(n, () => ranges.label(n), n); }
    else at[i] = groups.of(k, () => sheet.text(r, col).trim(), k);
  }
  if (quiet && ranges) for (let n = ranges.first; n <= ranges.last; n++) groups.of(n, () => ranges.label(n), n);
  return done();
}

interface Ranges { first: number; last: number; find(n: number): number; label(range: number): string }

/** About ten round ranges over the numbers found. A few numbers far from all others go into "10,000 or more" rather than squeeze the rest into one range. */
function rangesOf(sheet: Sheet, col: number, found: number[]): Ranges {
  const column = sheet.columns[col], sorted = Float64Array.from(found).sort(), n = sorted.length, whole = keysOf(sheet, col).digits === 0;
  const at = (part: number): number => sorted[Math.min(n - 1, Math.floor(part * n))];
  let low = sorted[0], high = sorted[n - 1], under = false, over = false;
  const core = at(0.95) - at(0.05);
  if (core > 0) {
    if (high - at(0.95) > 2 * core) { high = at(0.95); over = true; }
    if (at(0.05) - low > 2 * core) { low = at(0.05); under = true; }
  }
  // 1, 2 or 5 followed by noughts. Kept as a whole number and a power of ten, so that the edges come out exactly round.
  // Never finer than two such numbers can be told apart: a step that a number of 18 digits does not notice would be counted for ever.
  const wide = Math.max((high - low) / RANGES, whole ? 1 : 0, Math.max(Math.abs(low), Math.abs(high)) / 2 ** 50), power = Math.floor(Math.log10(wide));
  let ten = power, step = 1;
  for (const s of [1, 2, 5, 10]) if (s * 10 ** power >= wide * (1 - 1e-9)) { step = s; break; }
  if (step === 10) { step = 1; ten = power + 1; }
  const edge = (k: number): number => ten >= 0 ? k * step * 10 ** ten : (k * step) / 10 ** -ten;
  const place = (v: number): number => {
    let k = Math.floor(v / edge(1));
    // One far out of the others' reach has no exact place among them, and needs none.
    if (!Number.isSafeInteger(k)) return k;
    while (v < edge(k)) k--;
    while (v >= edge(k + 1)) k++;
    return k;
  };
  const first = place(low);
  let last = place(high);
  // 100 marks out of 100 belong with "90 to 100", not in a range of their own.
  if (!over && last > first && high === edge(last)) last--;
  if (over && high > edge(last)) last++;
  return {
    first: under ? first - 1 : first, last,
    find: (v) => under && v < edge(first) ? first - 1 : Math.min(place(v), last),
    label: (k) => under && k < first ? `Under ${showEdge(column, edge(first))}` : over && k === last ? `${showEdge(column, edge(last))} or more` : `${showEdge(column, edge(k))} to ${showEdge(column, edge(k + 1))}`,
  };
}

/** Groups by their own order; two that share a place go by their names. */
export const byPlace = (s: Split) => (a: number, b: number): number => s.place[a] - s.place[b] || compareWords(s.labels[a], s.labels[b]);
