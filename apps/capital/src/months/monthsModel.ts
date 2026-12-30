// Looking back over a month or a year: what each day and week held, what it comes to beside the time before it, and the same as text.
// Pure: the page draws it, and the worker answers the Agent from the same sums. Only closed hours count; the ones still open are
// kept beside them, so a day can show both.
import { categoryName, type Row } from "../core";
import { categoryShares } from "../patternsMath";
import { addDays } from "../planTimes";
import { type CategoryLine, earlierOf, hoursWord, isDate, lineOf } from "../review/reviewModel";
import { weekOf } from "../weekPlan";
import { cut } from "../words";

const text = (v: unknown): string => (typeof v === "string" ? v.replace(/\s+/g, " ").trim() : "");
export const scoreOf = (h: Row): number | null => (typeof h.score === "number" && h.score >= 1 && h.score <= 5 ? h.score : null);
/** The later of two days. */
export const laterOf = (a: string, b: string): string => (earlierOf(a, b) === a ? b : a);
export const isClosed = (h: Row): boolean => h.status === "completed";

// ---- Which month or year

/** A month ("2026-12") or a year ("2026"). */
export type Period = string;
export const isYear = (p: Period): boolean => p.length === 4;
export const isPeriod = (v: unknown): v is Period => typeof v === "string" && (/^\d{4}$/.test(v) || /^\d{4}-(0[1-9]|1[0-2])$/.test(v)) && v >= "1970";
/** The month or the year a day is in. */
export const periodOf = (date: string, year: boolean): Period => date.slice(0, year ? 4 : 7);
export function bounds(p: Period): { from: string; to: string } {
  if (isYear(p)) return { from: `${p}-01-01`, to: `${p}-12-31` };
  return { from: `${p}-01`, to: addDays(`${stepPeriod(p, 1)}-01`, -1) };
}
export function stepPeriod(p: Period, n: number): Period {
  if (isYear(p)) return String(Number(p) + n);
  const at = Number(p.slice(0, 4)) * 12 + Number(p.slice(5)) - 1 + n;
  return `${String(Math.floor(at / 12)).padStart(4, "0")}-${String((at % 12) + 1).padStart(2, "0")}`;
}
/** "December 2026", or only "December" with `short`, when the year is plain from what stands beside it. */
export function periodName(p: Period, short = false): string {
  return isYear(p) ? p : new Date(`${p}-01T12:00:00`).toLocaleDateString(undefined, short ? { month: "long" } : { month: "long", year: "numeric" });
}
/** "Dec 5 – 6", "Dec 5" for one day; with the year when it is not `today`'s. */
export function spanWords(from: string, to: string, today: string): string {
  const f = new Intl.DateTimeFormat(undefined, { month: "short", day: "numeric", ...(from.slice(0, 4) === today.slice(0, 4) ? {} : { year: "numeric" }) });
  const a = new Date(`${from}T12:00:00`), b = new Date(`${to}T12:00:00`);
  return (from === to ? f.format(a) : f.formatRange(a, b)).replace(/\s/g, "\u00a0");
}

// ---- The hours by day

/** Every hour by its day, in clock order, read once for all the months and years that are looked at. */
export type ByDay = ReadonlyMap<string, readonly Row[]>;
export function byDay(hours: readonly Row[]): ByDay {
  const out = new Map<string, Row[]>();
  for (const h of hours) {
    if (!isDate(h.date) || (h.status !== "completed" && h.status !== "planned")) continue;
    const at = out.get(h.date);
    if (at) at.push(h); else out.set(h.date, [h]);
  }
  for (const rows of out.values()) rows.sort((a, b) => text(a.startTime).localeCompare(text(b.startTime)));
  return out;
}
/** The first day with a closed hour; "" when there is none. */
export function firstDay(days: ByDay): string {
  let first = "";
  for (const [date, rows] of days) if ((!first || date < first) && rows.some(isClosed)) first = date;
  return first;
}
/** The hours of the days from `from` to `to`, of one category when one is named. */
export function between(days: ByDay, from: string, to: string, category = ""): Row[] {
  const dates = [...days.keys()].filter((d) => d >= from && d <= to).sort();
  return dates.flatMap((d) => (days.get(d) ?? []).filter((h) => !category || lineOf(h) === category));
}
export const average = (rows: readonly Row[]): number | null => {
  const scores = rows.flatMap((h) => scoreOf(h) ?? []);
  return scores.length ? scores.reduce((a, b) => a + b, 0) / scores.length : null;
};
/** Each category of these hours with its count, most first. */
export function countsOf(rows: readonly Row[]): { category: string; hours: number }[] {
  const counts: Record<string, number> = {};
  for (const h of rows) counts[lineOf(h)] = (counts[lineOf(h)] ?? 0) + 1;
  return categoryShares(counts).map(({ name, hours }) => ({ category: name, hours }));
}

// ---- What a month or a year comes to

export interface Look {
  period: Period; from: string; to: string;
  /** The last day that counts: today while it is still going on. */
  upTo: string; over: boolean;
  closed: Row[]; open: Row[]; average: number | null; withOutput: number;
  /** The one before, as far into it as this one has come. `none`: Capital was not used then yet. */
  before: { period: Period; count: number; average: number | null; whole: boolean; none: boolean };
  /** Where the time went, all categories, with the one before beside it. */
  went: CategoryLine[];
  run: { from: string; to: string; days: number } | null;
  best: Row[];
  /** Days with nothing closed, from the first one Capital was used; the longest stretch of them. */
  quiet: { days: string[]; longest: { from: string; to: string; days: number } | null };
}

const BEST = 3;
/** Days in a row, the longest stretch of them; the latest one when two are as long. */
function stretch(dates: readonly string[]): { from: string; to: string; days: number } | null {
  let best: { from: string; to: string; days: number } | null = null, from = "", days = 0;
  dates.forEach((d, i) => {
    if (i > 0 && addDays(dates[i - 1] ?? "", 1) === d) days++; else { from = d; days = 1; }
    if (!best || days >= best.days) best = { from, to: d, days };
  });
  return best;
}

export function look(days: ByDay, period: Period, today: string, category = ""): Look {
  const { from, to } = bounds(period), over = to < today, upTo = over ? to : today, first = firstDay(days);
  const rows = between(days, from, to, category), closed = rows.filter(isClosed);
  const earlier = stepPeriod(period, -1), was = bounds(earlier);
  // As many days into the one before as this one has come: Dec 1 to 22 stands beside Nov 1 to 22.
  const same = isYear(period) ? `${earlier}${upTo.slice(4)}` : `${earlier}${upTo.slice(7)}`;
  const till = over || same > was.to ? was.to : same, beforeAll = between(days, was.from, till).filter(isClosed), before = beforeAll.filter((h) => !category || lineOf(h) === category);
  const nowCounts = countsOf(between(days, from, to).filter(isClosed)), thenCounts = new Map(countsOf(beforeAll).map((c) => [c.category, c.hours]));
  const all = nowCounts.reduce((n, c) => n + c.hours, 0);
  const went: CategoryLine[] = nowCounts.map((c) => ({ ...c, share: Math.round((c.hours / all) * 100), before: thenCounts.get(c.category) ?? 0 }));
  for (const [name, n] of thenCounts) if (!went.some((c) => c.category === name)) went.push({ category: name, hours: 0, share: 0, before: n });
  const active = [...new Set(closed.map((h) => String(h.date)))].filter((d) => d <= upTo), has = new Set(active), quiet: string[] = [];
  // A day before Capital was used is not a quiet one, and neither is a today that is still going on.
  if (first && first <= upTo) for (let d = laterOf(first, from); d <= upTo; d = addDays(d, 1)) if (!has.has(d) && !(d === today && !over)) quiet.push(d);
  const seen = new Set<string>();
  const best = closed.filter((h) => (scoreOf(h) ?? 0) >= 4)
    .sort((a, b) => (scoreOf(b) ?? 0) - (scoreOf(a) ?? 0) || Number(!!text(b.output)) - Number(!!text(a.output)) || `${b.date}${text(b.startTime)}`.localeCompare(`${a.date}${text(a.startTime)}`))
    .filter((h) => { const what = resultOf(h).toLowerCase(); if (seen.has(what)) return false; seen.add(what); return true; }).slice(0, BEST);
  return {
    period, from, to, upTo, over, closed, open: rows.filter((h) => !isClosed(h)), average: average(closed), withOutput: closed.filter((h) => text(h.output)).length,
    before: { period: earlier, count: before.length, average: average(before), whole: till === was.to, none: !first || first > till },
    went, run: stretch(active), best, quiet: { days: quiet, longest: stretch(quiet) },
  };
}
/** What came of an hour, in its own words. */
export const resultOf = (h: Row): string => text(h.output) || text(h.actualActivity) || text(h.intention) || "Untitled";
export const nameOf = (h: Row): string => text(h.intention) || text(h.actualActivity) || "Untitled";

// ---- In words

export function headline(l: Look): string {
  const name = periodName(l.period, !isYear(l.period));
  return l.closed.length ? `${hoursWord(l.closed.length)} in ${name}${l.over ? "" : " so far"}` : `No hours closed in ${name}${l.over ? "" : " yet"}`;
}
/** What the time before is called: "November", or "the same days of November" while this one is still going on. */
export const beforeName = (l: Look): string => `${l.before.whole ? "" : "the same days of "}${periodName(l.before.period, !isYear(l.period))}`;
/** "6 more than in November." */
export function versus(l: Look): string {
  const d = l.closed.length - l.before.count, then = beforeName(l);
  if (l.before.none) return `There is nothing from ${periodName(l.before.period, !isYear(l.period))} to compare with.`;
  if (l.before.count === 0) return `There were none in ${then}.`;
  return d === 0 ? `As many as in ${then}.` : `${Math.abs(d)} ${d > 0 ? "more" : "fewer"} than in ${then}.`;
}
/** The category that changed the most, said when it is more than an hour or two: "Making things took 5 hours more." */
export function moved(l: Look): string {
  if (l.before.none || l.before.count === 0 || !l.closed.length) return "";
  const [most] = [...l.went].sort((a, b) => Math.abs(b.hours - b.before) - Math.abs(a.hours - a.before)), d = most ? most.hours - most.before : 0;
  return most && Math.abs(d) > 2 ? `The biggest change is ${categoryName(most.category).toLowerCase()}, with ${hoursWord(Math.abs(d))} ${d > 0 ? "more" : "fewer"}.` : "";
}
/** "0.3 higher than in November"; "" when either has no value. */
export function valueVersus(l: Look): string {
  if (l.average === null || l.before.average === null || l.before.none) return "";
  const d = Math.round(l.average * 10) - Math.round(l.before.average * 10), then = beforeName(l);
  return d === 0 ? `The same as in ${then}` : `${(Math.abs(d) / 10).toFixed(1)} ${d > 0 ? "higher" : "lower"} than in ${then}`;
}
const daysWord = (n: number) => `${n} ${n === 1 ? "day" : "days"}`;
export { daysWord };
export function quietWords(l: Look, today: string, off: readonly number[] = [6, 7]): string {
  const { days, longest } = l.quiet, rest = days.filter((d) => off.includes(new Date(`${d}T12:00:00`).getDay() || 7)).length;
  if (!days.length) return l.closed.length ? "Every day had an hour." : "";
  const said = `${daysWord(days.length)} without an hour${rest === days.length && days.length > 1 ? ", all of them at the weekend" : rest > 1 && rest * 2 >= days.length ? `, ${rest} of them at the weekend` : ""}.`;
  return longest && longest.days > 2 && longest.days < days.length ? `${said} The longest rest was ${spanWords(longest.from, longest.to, today)}.` : said;
}
/** "2 of making things, 1 of learning", for a screen reader and the note over a day. */
export const kindsWords = (rows: readonly Row[]): string => countsOf(rows).map((c) => `${c.hours} of ${categoryName(c.category).toLowerCase()}`).join(", ");
/** A day or a week in one sentence, without its name. */
export function heldWords(rows: readonly Row[], ahead = false): string {
  const closed = rows.filter(isClosed), left = rows.length - closed.length, avg = average(closed);
  if (!rows.length) return "no hours";
  return [closed.length ? `${hoursWord(closed.length)}: ${kindsWords(closed)}` : ahead ? "" : "nothing closed", avg === null ? "" : `average value ${valueWord(avg)} of 5`, left ? `${left} ${ahead ? "planned" : "still open"}` : ""].filter(Boolean).join(", ");
}
export const valueWord = (n: number): string => (Number.isInteger(n) ? String(n) : n.toFixed(1));

// ---- The calendar

/** The weeks a month's calendar draws, each of seven days; the days of the months beside it are in it too. */
export function monthWeeks(period: Period, first: number): string[][] {
  const { from, to } = bounds(period), out: string[][] = [];
  for (let at = weekOf([], from, first)[0]?.date ?? from; at <= to; at = addDays(at, 7)) { const start = at; out.push(Array.from({ length: 7 }, (_, i) => addDays(start, i))); }
  return out;
}
export interface YearWeek { /** Its first day, also where that is in the year before. */ start: string; /** The part of it in the year. */ from: string; to: string; rows: Row[]; closed: Row[] }
/** The weeks of a year in four rows, by the quarter each begins in. */
export function yearQuarters(days: ByDay, year: Period, first: number, category = ""): { from: string; to: string; /** Hours closed in its three months. */ closed: number; weeks: YearWeek[] }[] {
  const { from, to } = bounds(year), quarters = [1, 4, 7, 10].map((m) => ({ from: `${year}-${String(m).padStart(2, "0")}`, to: `${year}-${String(m + 2).padStart(2, "0")}`, closed: 0, weeks: [] as YearWeek[] }));
  const inYear = new Map<string, Row[]>();
  for (const [d, rows] of days) if (d >= from && d <= to) inYear.set(d, category ? rows.filter((h) => lineOf(h) === category) : [...rows]);
  const quarter = (d: string) => quarters[Math.floor((Number(d.slice(5, 7)) - 1) / 3)];
  for (const [d, rows] of inYear) { const q = quarter(d); if (q) q.closed += rows.filter(isClosed).length; }
  for (let start = weekOf([], from, first)[0]?.date ?? from; start <= to; start = addDays(start, 7)) {
    const end = addDays(start, 6), a = laterOf(start, from), b = earlierOf(end, to);
    const rows = Array.from({ length: 7 }, (_, i) => addDays(start, i)).flatMap((d) => inYear.get(d) ?? []);
    quarter(a)?.weeks.push({ start, from: a, to: b, rows, closed: rows.filter(isClosed) });
  }
  return quarters;
}

// ---- Out of Capital

/** A month or a year as plain text, to paste into a note or a message. */
export function lookText(l: Look, today: string, category = "", off?: readonly number[]): string {
  const parts: string[][] = [[
    `${periodName(l.period)}${category ? `, ${categoryName(category).toLowerCase()}` : ""}`,
    `${headline(l)}. ${versus(l)}`,
    ...(l.average === null ? [] : [`Average value ${valueWord(Math.round(l.average * 10) / 10)} of 5.`]),
  ]];
  const went = l.went.filter((c) => c.hours > 0);
  if (!category && went.length) parts.push(["Where the time went", ...went.map((c) => `- ${categoryName(c.category)}: ${hoursWord(c.hours)}${l.before.none ? "" : ` (${c.before} before)`}`)]);
  if (l.best.length) parts.push(["Best results", ...l.best.map((h) => `- ${resultOf(h)} (${spanWords(String(h.date), String(h.date), today)}, value ${scoreOf(h)} of 5)`)]);
  const days = [l.run && l.run.days > 1 ? `Longest run: ${daysWord(l.run.days)}, ${spanWords(l.run.from, l.run.to, today)}.` : "", quietWords(l, today, off)].filter(Boolean);
  if (days.length) parts.push(days);
  return parts.map((p) => p.join("\n")).join("\n\n").replace(/\u00a0/g, " ");
}

/** What the Agent is told of a month or a year. */
export function lookFacts(hours: readonly Row[], period: Period, today: string, category = "") {
  const l = look(byDay(hours), period, today, category);
  const brief = (h: Row) => ({ id: h.id, date: h.date, result: cut(resultOf(h), 200), value: scoreOf(h) });
  return {
    from: l.from, to: l.to, closed: l.closed.length, open: l.open.length, averageValue: l.average, withOutput: l.withOutput,
    before: l.before.none ? null : { period: l.before.period, closed: l.before.count, averageValue: l.before.average, sameDaysOnly: !l.before.whole },
    categories: l.went.map((c) => ({ category: c.category, hours: c.hours, before: c.before })),
    longestRun: l.run, daysWithout: l.quiet.days.length, longestPause: l.quiet.longest, best: l.best.map(brief),
  };
}

/** `{ months: "2026-12" }` opens that month, `{ months: "2026" }` that year and `{ months: true }` this month. */
export function periodFromParams(params: unknown): Period | true | undefined {
  const months = params && typeof params === "object" ? (params as { months?: unknown }).months : undefined;
  return months === true || isPeriod(months) ? months : undefined;
}
