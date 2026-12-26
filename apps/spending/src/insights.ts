// What many months say together: a period beside the one before it, its months, categories and shops, the days of a year, two months side
// by side, and the words for each. What stands out has its own file (unusual.ts). A month that is not over is only ever compared
// up to the same day (month.ts does the same for two months). Amounts are whole minor units. Pure.
import { type Book, categoryName, type Entry, OTHER, signed, sum } from "./book";
import { addDays, addMonths, dayCount, dayNumber, daysInMonth, monthName, monthOf } from "./days";
import type { Say } from "./month";

// ---------------------------------------------------------------- periods

export const PERIODS = [
  { id: "3-months", title: "3 months" }, { id: "6-months", title: "6 months" }, { id: "12-months", title: "12 months" }, { id: "this-year", title: "This year" }, { id: "last-year", title: "Last year" },
] as const;
export type PeriodId = (typeof PERIODS)[number]["id"];
export const isPeriod = (v: unknown): v is PeriodId => PERIODS.some((p) => p.id === v);

/** Months, oldest first, and as many before them to compare with. `running`: the last month is not over. */
export interface Period { id: PeriodId; months: string[]; before: string[]; running: boolean }

const monthsFrom = (first: string, count: number): string[] => Array.from({ length: count }, (_, i) => addMonths(first, i));

export function periodOf(id: PeriodId, today: string): Period {
  const now = monthOf(today), year = now.slice(0, 4);
  if (id === "last-year") { const first = addMonths(`${year}-01`, -12); return { id, months: monthsFrom(first, 12), before: monthsFrom(addMonths(first, -12), 12), running: false }; }
  if (id === "this-year") { const n = Number(now.slice(5, 7)); return { id, months: monthsFrom(`${year}-01`, n), before: monthsFrom(addMonths(`${year}-01`, -12), n), running: true }; }
  const n = Number.parseInt(id, 10), first = addMonths(now, 1 - n);
  return { id, months: monthsFrom(first, n), before: monthsFrom(addMonths(first, -n), n), running: true };
}

/** The periods worth offering: each has entries, and a longer one reaches further back than the one before it. `months` are those with entries. */
export function periodsIn(months: readonly string[], today: string): PeriodId[] {
  const now = monthOf(today), has = (from: string, to: string): boolean => months.some((m) => m >= from && m <= to), back = (n: number): string => addMonths(now, 1 - n), year = now.slice(0, 4), last = addMonths(`${year}-01`, -12).slice(0, 4);
  return PERIODS.map((p) => p.id).filter((id) =>
    id === "3-months" ? has(back(3), now) : id === "6-months" ? has(back(6), back(4)) : id === "12-months" ? has(back(12), back(7))
      : id === "this-year" ? now > `${year}-01` && has(`${year}-01`, now) : has(`${last}-01`, `${last}-12`));
}
/** The one to begin with: half a year where there is that much. */
export const firstPeriod = (offered: readonly PeriodId[]): PeriodId | undefined => offered.find((p) => p === "6-months") ?? offered[0];

/** The entries of `months` that count in a comparison: all of them, or up to today's day in the last month of a period that is still running. */
export const fairly = (byMonth: ReadonlyMap<string, readonly Entry[]>, months: readonly string[], running: boolean, today: string): Entry[] =>
  months.flatMap((m, i) => { const all = byMonth.get(m) ?? []; return running && i === months.length - 1 ? all.filter((e) => dayNumber(e.date) <= dayNumber(today)) : [...all]; });

const BEFORE: Record<PeriodId, string> = { "3-months": "the three months before", "6-months": "the six months before", "12-months": "the 12 months before", "this-year": "by this day last year", "last-year": "the year before" };
/** "₹12,400 less than the six months before" */
export function periodWords(id: PeriodId, now: number, then: number, say: Say): string {
  const diff = now - then;
  return diff === 0 ? `The same as ${BEFORE[id]}` : `${say(Math.abs(diff))} ${diff > 0 ? "more" : "less"} than ${BEFORE[id]}`;
}
/** How the two were made alike, where that needs saying. */
export const fairWords = (id: PeriodId, today: string): string => (id === "last-year" || id === "this-year" ? "" : `${monthName(monthOf(today), today)} is not over, so the last month of each counts up to day ${dayNumber(today)}.`);

/** "₹1,200 more", "₹300 less", "the same", or that there was nothing before. */
export const changeWords = (now: number, then: number, say: Say): string =>
  now === then ? "the same as before" : then === 0 ? "nothing before" : `${say(Math.abs(now - then))} ${now > then ? "more" : "less"} than before`;

// ---------------------------------------------------------------- shops

/** Letters and digits in turn, as in a payment's own code. "Office365" is a name. */
const CODE = /^(?=(?:.*\d){3})(?=.*\d\p{L})[\p{L}\p{N}-]{6,}$/u;
/** A number at the end that says which branch or which payment, not what the shop is called: "3021", "#12", "US2K4RT90". A short one may be the name ("Studio 54"). */
const isBranch = (word: string): boolean => /^[#*]\d+$/.test(word) || /^[#*]?\d{3,}$/.test(word) || CODE.test(word);

/** What was typed without its branch or payment number, in one line. The whole text where nothing else would be left. */
export function shopName(what: string): string {
  const words = what.normalize("NFC").trim().split(/\s+/).filter(Boolean);
  let end = words.length;
  while (end > 1 && isBranch(words[end - 1] ?? "")) end--;
  while (end > 1 && !/[\p{L}\p{N}]/u.test(words[end - 1] ?? "")) end--;
  return words.slice(0, end).join(" ");
}
/** The same for every spelling of one name: letter case, spaces, marks and Latin accents do not tell two shops apart, words do. */
export function shopKey(what: string): string {
  const known = keys.get(what);
  if (known !== undefined) return known;
  const key = shopName(what).normalize("NFKD").replace(/[\u0300-\u036f'’`]/g, "").normalize("NFC").toLowerCase().replace(/[^\p{L}\p{N}\p{M}]+/gu, " ").trim();
  if (keys.size >= KEYS_MAX) keys.clear();
  keys.set(what, key);
  return key;
}
/** The same words are written down again and again, so what they come to is worked out once. */
const keys = new Map<string, string>(), KEYS_MAX = 5000;
export interface Shop { key: string; name: string; /** The id of the category most of its entries have. */ cat: string; total: number; count: number; /** What one entry comes to, without money back. */ average: number }

const most = <K>(counts: ReadonlyMap<K, number>): K | undefined => [...counts].reduce<[K, number] | undefined>((best, c) => (!best || c[1] > best[1] ? c : best), undefined)?.[0];
const count = <K>(m: Map<K, number>, k: K): void => { m.set(k, (m.get(k) ?? 0) + 1); };

/** Where the most went, the largest first. `entries` newest first, so the latest of two equally common spellings is shown. */
export function shopsOf(entries: readonly Entry[]): Shop[] {
  const all = new Map<string, { names: Map<string, number>; cats: Map<string, number>; total: number; paid: number; count: number }>();
  for (const e of entries) {
    const key = shopKey(e.what);
    if (!key) continue;
    const s = all.get(key) ?? { names: new Map<string, number>(), cats: new Map<string, number>(), total: 0, paid: 0, count: 0 };
    all.set(key, s);
    s.total += signed(e);
    count(s.names, shopName(e.what)); count(s.cats, e.cat);
    if (!e.back) { s.count++; s.paid += e.amount; }
  }
  return [...all].filter(([, s]) => s.count > 0 && s.total > 0)
    .map(([key, s]) => ({ key, name: most(s.names) ?? key, cat: most(s.cats) ?? OTHER, total: s.total, count: s.count, average: Math.round(s.paid / s.count) }))
    .sort((a, b) => b.total - a.total || a.name.localeCompare(b.name));
}

// ---------------------------------------------------------------- the period itself

export interface MonthPart { month: string; total: number; count: number; running: boolean }
export interface CategoryPart { id: string; name: string; total: number; count: number; /** Of all that was spent, in whole percent. */ share: number; /** For each month of the period. */ months: number[]; /** Up to the same day; null without a period before. */ compared: { now: number; before: number } | null }
export interface PeriodSum {
  total: number; count: number;
  /** Of the months that are over. Null before there are two. */
  average: number | null;
  compared: { now: number; before: number } | null;
  months: MonthPart[]; byCategory: CategoryPart[]; shops: Shop[]; biggest: Entry[];
}

const BIGGEST = 5;
const known = (book: Book, cat: string): string => (book.categories.some((c) => c.id === cat) ? cat : OTHER);
export const perCategory = (entries: readonly Entry[], book: Book): Map<string, number> => { const m = new Map<string, number>(); for (const e of entries) { const id = known(book, e.cat); m.set(id, (m.get(id) ?? 0) + signed(e)); } return m; };

/**
 * `first`: the earliest month with any entries. Months before it say nothing, and a period that began before it is not compared with.
 * `whole`: every entry, where `byMonth` has those of one category: whether there is something to compare with is asked of all of them.
 */
export function periodSum(byMonth: ReadonlyMap<string, readonly Entry[]>, p: Period, first: string, book: Book, today: string, whole = byMonth): PeriodSum {
  const shown = p.months.filter((m) => m >= first), lists = shown.map((m) => byMonth.get(m) ?? []), all = [...lists].reverse().flat(), now = monthOf(today);
  const reaches = p.before[0] !== undefined && first <= p.before[0], then = reaches ? fairly(byMonth, p.before, p.running, today) : [], mine = fairly(byMonth, shown, p.running, today);
  const comparing = reaches && sum(whole === byMonth ? then : fairly(whole, p.before, p.running, today)) > 0;
  const over = shown.map((m, i) => ({ month: m, total: sum(lists[i] ?? []) })).filter((m) => m.month < now);
  const nowBy = perCategory(mine, book), thenBy = perCategory(comparing ? then : [], book), monthsBy = lists.map((l) => perCategory(l, book)), allBy = perCategory(all, book), counts = new Map<string, number>();
  for (const e of all) count(counts, known(book, e.cat));
  const spent = [...allBy.values()].reduce((n, v) => n + Math.max(0, v), 0);
  return {
    total: sum(all), count: all.length, average: over.length > 1 ? Math.round(over.reduce((n, m) => n + m.total, 0) / over.length) : null,
    compared: comparing ? { now: sum(mine), before: sum(then) } : null,
    months: shown.map((month, i) => ({ month, total: sum(lists[i] ?? []), count: lists[i]?.length ?? 0, running: month === now })),
    byCategory: book.categories.filter((c) => counts.has(c.id) || (thenBy.get(c.id) ?? 0) > 0).map((c) => ({
      id: c.id, name: categoryName(book, c.id), total: allBy.get(c.id) ?? 0, count: counts.get(c.id) ?? 0, share: spent > 0 ? Math.round((Math.max(0, allBy.get(c.id) ?? 0) / spent) * 100) : 0,
      months: monthsBy.map((m) => m.get(c.id) ?? 0), compared: comparing ? { now: nowBy.get(c.id) ?? 0, before: thenBy.get(c.id) ?? 0 } : null,
    })).sort((a, b) => b.total - a.total || a.name.localeCompare(b.name)),
    shops: shopsOf(all), biggest: all.filter((e) => !e.back).sort((a, b) => b.amount - a.amount).slice(0, BIGGEST),
  };
}

// ---------------------------------------------------------------- two months

export interface TwoMonths {
  /** Up to which day both count, when one of them is not over. */
  until: number | null;
  a: { month: string; total: number; count: number }; b: { month: string; total: number; count: number };
  /** The largest difference first. */
  byCategory: { name: string; a: number; b: number }[];
}
export function twoMonths(byMonth: ReadonlyMap<string, readonly Entry[]>, a: string, b: string, book: Book, today: string): TwoMonths {
  const running = a === monthOf(today) || b === monthOf(today), of = (m: string): Entry[] => fairly(byMonth, [m], running, today), [x, y] = [of(a), of(b)], [ax, by] = [perCategory(x, book), perCategory(y, book)];
  return {
    until: running ? dayNumber(today) : null, a: { month: a, total: sum(x), count: x.length }, b: { month: b, total: sum(y), count: y.length },
    byCategory: book.categories.filter((c) => ax.has(c.id) || by.has(c.id)).map((c) => ({ name: c.name, a: ax.get(c.id) ?? 0, b: by.get(c.id) ?? 0 })).sort((p, q) => Math.abs(q.b - q.a) - Math.abs(p.b - p.a) || p.name.localeCompare(q.name)),
  };
}
/** "₹1,200 more in December than in November", with the day both count up to. */
export function twoWords(t: Pick<TwoMonths, "until"> & { a: { month: string; total: number }; b: { month: string; total: number } }, today: string, say: Say): string {
  const diff = t.b.total - t.a.total, [a, b] = [monthName(t.a.month, today), monthName(t.b.month, today)];
  return `${diff === 0 ? `The same in ${b} as in ${a}` : `${say(Math.abs(diff))} ${diff > 0 ? "more" : "less"} in ${b} than in ${a}`}${t.until === null ? "" : `, both up to day ${t.until}`}`;
}
export const lessOrMore = (a: number, b: number, say: Say): string => (a === b ? "the same" : `${say(Math.abs(b - a))} ${b > a ? "more" : "less"}`);

// ---------------------------------------------------------------- the days of a year

export interface DayPart { date: string; total: number; count: number }
/** The days with entries, the earliest first. */
export function daysWith(entries: readonly Entry[]): DayPart[] {
  const days = new Map<string, DayPart>();
  for (const e of entries) { const d = days.get(e.date) ?? { date: e.date, total: 0, count: 0 }; days.set(e.date, { ...d, total: d.total + signed(e), count: d.count + 1 }); }
  return [...days.values()].sort((a, b) => (a.date < b.date ? -1 : 1));
}

export const SHADES = 5;
/** Where one shade ends and the next begins: a fifth of the days with spending in each, on round amounts. `round` makes them so. At most four, rising. */
export function shadeBounds(totals: readonly number[], round: (minor: number) => number): number[] {
  const sorted = totals.filter((n) => n > 0).sort((a, b) => a - b), bounds: number[] = [];
  for (let i = 1; i < SHADES; i++) {
    const at = round(sorted[Math.floor((sorted.length * i) / SHADES)] ?? 0);
    if (at > (bounds[bounds.length - 1] ?? sorted[0] ?? 0) && at <= (sorted[sorted.length - 1] ?? 0)) bounds.push(at);
  }
  return bounds;
}
/** 0 for a day without spending, else 1 for the lightest shade to 5 at most. */
export const shadeOf = (total: number, bounds: readonly number[]): number => (total <= 0 ? 0 : 1 + bounds.filter((b) => total >= b).length);

/** The place of each day of a year in weeks that begin on `first` (1 Monday to 7 Sunday): column by week, row by weekday. */
export function yearGrid(year: number, first: number): { weeks: number; days: { date: string; week: number; row: number }[] } {
  const start = `${year}-01-01`, length = dayCount(`${year}-12-31`) - dayCount(start) + 1;
  // 1 January 1970 was a Thursday.
  const weekday = ((dayCount(start) - dayCount("1970-01-01") + 3) % 7 + 7) % 7, offset = (weekday - (first - 1) + 7) % 7;
  return { weeks: Math.ceil((offset + length) / 7), days: Array.from({ length }, (_, i) => ({ date: addDays(start, i), week: Math.floor((offset + i) / 7), row: (offset + i) % 7 })) };
}

/** Where a key goes from a day: a day up or down, a week left or right, a month with Page Up and Page Down, or either end. Null for any other key. `rtl`: the weeks run from the right. */
export function dayStep(key: string, day: string, first: string, last: string, rtl = false): string | null {
  const month = (by: number): string => { const m = addMonths(monthOf(day), by); return `${m}-${String(Math.min(dayNumber(day), daysInMonth(m))).padStart(2, "0")}`; };
  const to = key === "ArrowDown" ? addDays(day, 1) : key === "ArrowUp" ? addDays(day, -1) : key === "ArrowRight" ? addDays(day, rtl ? -7 : 7) : key === "ArrowLeft" ? addDays(day, rtl ? 7 : -7)
    : key === "PageDown" ? month(1) : key === "PageUp" ? month(-1) : key === "Home" ? first : key === "End" ? last : null;
  return to === null ? null : to < first || to > last ? day : to;
}
