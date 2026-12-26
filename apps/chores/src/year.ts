// When chores were really done over a year, from the days that are kept anyway (core.ts). It says only what those days say: how many
// times, in which month, and the usual gap once there are enough of them. Nothing here is a score, and a day without one is just a day. Pure.
import { type Chore, middleGap } from "./core";
import { addDays, addMonths, daysBetween, monthOf, MONTHS } from "./days";

/** With fewer gaps than this there is no telling which one is usual. */
const GAPS_MIN = 3;
/** Any Monday: weeks are counted from one. */
const A_MONDAY = "2024-01-01";

const yearIn = (day: string): number => Number(day.slice(0, 4));
const inYear = (log: readonly string[], year: number): string[] => log.filter((d) => yearIn(d) === year);
const monthName = (m: number): string => MONTHS[m - 1] ?? "";
const listed = (parts: readonly string[]): string => (parts.length > 1 ? `${parts.slice(0, -1).join(", ")} and ${parts[parts.length - 1]}` : parts.join(""));

/** "once", "14 times". */
export const timesText = (n: number): string => (n === 1 ? "once" : `${n} times`);

/** The middle of all the gaps between these days, as a rhythm: "every 9 days". Nothing with fewer than three gaps. */
export const usualIn = (days: readonly string[]): string | undefined => (days.length > GAPS_MIN ? middleGap(days) : undefined);

// ---------------------------------------------------------------- one chore, up to today

/** One day of the grid. `out`: before the twelve months or after today, so there is nothing to say of it. */
export interface GridDay { day: string; done: boolean; today: boolean; out: boolean }
/** A column of the grid, Monday first. `month`: the month that begins in it, 1 to 12. */
export interface GridWeek { from: string; month?: number; days: GridDay[] }
/** One month of the row. `ahead`: it has not come yet. */
export interface MonthCell { month: number; times: number; ahead?: boolean }

export interface LastYear {
  times: number; usually?: string;
  /** "Done 14 times, usually every 9 days." */
  line: string;
  /** What the picture says to someone who cannot see it: "2 in January, 1 in March and 3 in December." */
  said: string;
  /** For a chore done every few days or weeks: its days. */
  weeks?: GridWeek[];
  /** For one done monthly or rarer, where days would be a few specks in an empty field: its months. */
  months?: MonthCell[];
}

/** Whether a chore comes round so often that single days make a picture. */
export const byDay = (every: number, unit: Chore["unit"]): boolean => every * { day: 1, week: 7, month: 30, year: 365 }[unit] < 28;

/** The twelve months up to `today` of a chore with the days `log`, or null when it has none in them. */
export function lastYear(log: readonly string[], today: string, { every, unit }: Pick<Chore, "every" | "unit">): LastYear | null {
  const grid = byDay(every, unit);
  // The row stands on whole months, this one the last of them; the grid on days.
  const from = grid ? addDays(addMonths(today, -12), 1) : addMonths(`${today.slice(0, 8)}01`, -11);
  const days = log.filter((d) => d >= from && d <= today).sort();
  if (!days.length) return null;
  const usually = usualIn(days), per = new Map<string, number>();
  for (const d of days) per.set(d.slice(0, 7), (per.get(d.slice(0, 7)) ?? 0) + 1);
  const said = `${listed([...per].map(([at, n]) => `${n} in ${monthName(monthOf(`${at}-01`))}${yearIn(at) === yearIn(today) ? "" : ` ${yearIn(at)}`}`))}.`;
  const months = Array.from({ length: 12 }, (_, i) => { const at = addMonths(from, i); return { month: monthOf(at), times: per.get(at.slice(0, 7)) ?? 0 }; });
  return { times: days.length, ...(usually ? { usually } : {}), line: `Done ${timesText(days.length)}${usually ? `, usually ${usually}` : ""}.`, said, ...(grid ? { weeks: weeksOf(new Set(days), from, today) } : { months }) };
}

function weeksOf(done: ReadonlySet<string>, from: string, today: string): GridWeek[] {
  const back = ((daysBetween(A_MONDAY, from) % 7) + 7) % 7, weeks: GridWeek[] = [];
  for (let at = addDays(from, -back); at <= today; at = addDays(at, 7)) {
    const days = Array.from({ length: 7 }, (_, i) => { const day = addDays(at, i); return { day, done: done.has(day), today: day === today, out: day < from || day > today }; });
    const first = days.find((d) => d.day.endsWith("-01") && !d.out);
    weeks.push({ from: at, ...(first ? { month: monthOf(first.day) } : {}), days });
  }
  // The month it starts in the middle of has its name too, unless the next one's would stand on it.
  const start = weeks[0];
  if (start && !weeks.slice(0, 3).some((w) => w.month)) start.month = monthOf(from);
  return weeks;
}

// ---------------------------------------------------------------- every chore, a calendar year

export interface YearRow {
  id: string; name: string; rhythm: string;
  /** It is kept with the others: that it is off now takes nothing away from when it was done. */
  paused?: boolean;
  times: number;
  /** How many times in each month, January first. */
  months: number[];
  usually?: string;
}
export interface Year {
  year: number;
  /** The years that have days in them, newest first. */
  years: number[];
  times: number;
  answer: string;
  /** Those done in that year, by name. */
  chores: YearRow[];
  /** Those with no day in it, by name. */
  without: { id: string; name: string }[];
}

export function monthCounts(days: readonly string[]): number[] {
  const months = Array<number>(12).fill(0);
  for (const d of days) { const m = monthOf(d) - 1; if (months[m] !== undefined) months[m]++; }
  return months;
}

/** `year`: the newest one that has days when it is left out. `rhythm`: how often a chore comes round, in words. */
export function yearOf(chores: readonly Chore[], today: string, rhythm: (c: Chore) => string, asked?: number): Year {
  const years = [...new Set(chores.flatMap((c) => c.log.map(yearIn)))].filter(Number.isInteger).sort((a, b) => b - a);
  const year = asked ?? years[0] ?? yearIn(today);
  const named = [...chores].sort((a, b) => { const x = a.name.toLowerCase(), y = b.name.toLowerCase(); return x < y ? -1 : x > y ? 1 : a.id < b.id ? -1 : 1; });
  const rows: YearRow[] = [], without: Year["without"] = [];
  for (const c of named) {
    const days = inYear(c.log, year), usually = usualIn(days);
    if (days.length) rows.push({ id: c.id, name: c.name, rhythm: rhythm(c), ...(c.paused ? { paused: true } : {}), times: days.length, months: monthCounts(days), ...(usually ? { usually } : {}) });
    else without.push({ id: c.id, name: c.name });
  }
  const times = rows.reduce((n, r) => n + r.times, 0);
  return { year, years, times, answer: yearSentence(year, times, rows, without, chores.length), chores: rows, without };
}

function yearSentence(year: number, times: number, rows: readonly YearRow[], without: Year["without"], all: number): string {
  const row = rows[0];
  if (all === 1) return row ? `“${row.name}” was done ${timesText(times)} in ${year}${row.usually ? `, usually ${row.usually}` : ""}.` : `“${without[0]?.name}” has no dates in ${year}.`;
  if (!row) return `There are no dates in ${year}.`;
  return `Done ${timesText(times)} in ${year}${rows.length > 1 ? `, across ${rows.length} chores` : ""}.`;
}

/** The months of a year as cells, with those still to come marked. */
export const monthCells = (months: readonly number[], year: number, today: string): MonthCell[] =>
  months.map((times, i) => ({ month: i + 1, times, ...(!times && `${year}-${String(i + 1).padStart(2, "0")}` > today.slice(0, 7) ? { ahead: true } : {}) }));

/** A row in words: "Clean the filter, done 4 times, usually every 3 months: 1 in January, 3 in May". */
export const rowSaid = (r: YearRow): string =>
  `${r.name}, done ${timesText(r.times)}${r.usually ? `, usually ${r.usually}` : ""}${r.paused ? ", paused" : ""}: ${listed(r.months.flatMap((n, i) => (n ? [`${n} in ${monthName(i + 1)}`] : [])))}`;

/** How deep a month is tinted, 1 to 4: once, a few times, most weeks, most days. The number stands on it, so the tint only helps the eye. */
export const depth = (times: number): number => (times < 2 ? 1 : times < 5 ? 2 : times < 13 ? 3 : 4);
