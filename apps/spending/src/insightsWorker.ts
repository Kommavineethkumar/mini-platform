// The answers about many months: reads them in one step, lets insights.ts and unusual.ts work on them, and says it in plain numbers and in
// words. The view writes its own words from the same functions, in the person's way of writing amounts.
import type { WorkerCtx } from "@mini/sdk/worker";
import { type CurrencyOut, currencyOut, type EntryOut, entryOut, sayIn } from "./answers";
import { type Book, categoryName, type Entry, findCategory } from "./book";
import { addMonths, dayOf, daysInMonth, isMonth, monthName, monthOf } from "./days";
import { entriesWord } from "./importPlan";
import {
  changeWords, daysWith, fairWords, firstPeriod, isPeriod, lessOrMore, PERIODS, type PeriodId, periodOf, periodsIn, periodSum, periodWords, twoMonths, twoWords,
} from "./insights";
import { toDecimal } from "./money";
import { roughly } from "./month";
import { KEY_SHAPE, readSettled, settle } from "./settled";
import { listMonths, read, refuse } from "./store";
import { type Finding, findingWords, topFindings, unusual } from "./unusual";
import type { Undo } from "./worker";

/** The entries behind a figure, as spending.search.v1 takes them. */
export interface Find { query?: string; from?: string; to?: string; category?: string; shop?: string }
export interface FindingOut {
  key: string; kind: Finding["kind"]; title: string; why: string; name: string; category: string; date: string; amount: number; usual: number | null; times: number;
  find: Find & { from: string; to: string };
  /** The person said that it is not unusual. */
  settled?: true;
}
export interface PeriodOut {
  id: PeriodId; from: string; to: string; total: number; count: number; average: number | null;
  compared: { now: number; before: number } | null; comparison: string | null;
  months: { month: string; total: number; count: number; running: boolean }[];
  byCategory: { name: string; total: number; count: number; share: number; months: number[]; compared: { now: number; before: number } | null }[];
  shops: { name: string; category: string; total: number; count: number; average: number }[]; moreShops: number;
  biggest: EntryOut[];
  unusual: FindingOut[];
  /** How many of what was found the person has settled. */
  settled: number;
}
export interface ComparedOut { until: number | null; a: { month: string; total: number; count: number }; b: { month: string; total: number; count: number }; byCategory: { name: string; a: number; b: number }[] }
export interface InsightsOut {
  currency: CurrencyOut;
  /** The periods that have something to say. */
  periods: { id: PeriodId; title: string }[];
  /** Null where two months were asked for, and before anything is written down. */
  period: PeriodOut | null;
  compared: ComparedOut | null;
  text: string;
}
export interface InsightsIn { period?: PeriodId; category?: string; compare?: string[]; settled?: boolean }
export interface DaysOut { year: number; years: number[]; currency: string; days: { date: string; total: number; count: number }[] }

/** Months read before a period, to know what is usual. */
const LOOK_BACK = 12;
const SHOPS = 15;

const between = (from: string, to: string): string[] => { const out: string[] = []; for (let m = from; m <= to; m = addMonths(m, 1)) out.push(m); return out; };
const list = (title: string, rows: readonly string[]): string => (rows.length ? `${title}\n${rows.map((r) => `- ${r}`).join("\n")}` : "");

/** "July to December", with a year where it is another one. */
export function spanName(months: readonly { month: string }[], today: string): string {
  const [a, z] = [months[0]?.month, months[months.length - 1]?.month];
  return !a || !z ? "" : a === z ? monthName(a, today) : `${monthName(a, today)} to ${monthName(z, today)}`;
}

export async function insights(ctx: WorkerCtx, input: InsightsIn | undefined): Promise<InsightsOut> {
  const today = dayOf(new Date()), asked = input?.period, pair: unknown = input?.compare;
  if (asked !== undefined && !isPeriod(asked)) throw refuse(`period must be one of ${PERIODS.map((p) => p.id).join(", ")}.`);
  if (pair !== undefined && !(Array.isArray(pair) && pair.length === 2 && pair.every(isMonth) && pair[0] !== pair[1])) throw refuse("compare must be two different months, like 2026-11 and 2026-12.");
  const kept = await listMonths(ctx), offered = periodsIn(kept, today), periods = PERIODS.filter((p) => offered.includes(p.id)).map((p) => ({ ...p })), first = kept[kept.length - 1];
  if (pair !== undefined) {
    const [a = "", b = ""] = [...(pair as string[])].sort(), { book, months } = await read(ctx, [a, b]);
    return { currency: currencyOut(book), periods, period: null, ...comparedOut(months, a, b, book, today) };
  }
  const id = asked ?? firstPeriod(offered);
  if (!first || !id) {
    const { book } = await read(ctx);
    if (input?.category !== undefined) categoryIn(book, input.category);
    return { currency: currencyOut(book), periods, period: null, compared: null, text: "Nothing was written down in the last two years." };
  }
  const p = periodOf(id, today), begin = p.months[0] ?? monthOf(today);
  const { book, months: whole } = await read(ctx, between(addMonths(begin, -LOOK_BACK), p.months[p.months.length - 1] ?? begin));
  const only = input?.category === undefined ? null : categoryIn(book, input.category);
  const months = only === null ? whole : new Map([...whole].map(([m, l]) => [m, l.filter((e) => categoryName(book, e.cat) === categoryName(book, only))]));
  const s = periodSum(months, p, first, book, today, whole), say = sayIn(book), dec = (n: number): number => toDecimal(n, book.cash), both = (c: { now: number; before: number } | null) => c && { now: dec(c.now), before: dec(c.before) };
  // What stands out is judged against everything; for one category it is told where all of it is.
  const found = only === null ? unusual(whole, p.months, first, book, today) : [], known = found.length ? await readSettled(ctx) : new Set<string>(), open = found.filter((f) => !known.has(f.key));
  const told: FindingOut[] = [...topFindings(open), ...(input?.settled === true ? found.filter((f) => known.has(f.key)) : [])].map((f) => ({
    key: f.key, kind: f.kind, ...findingWords(f, today, book.cash, say), name: f.name, category: f.category, date: f.date, amount: dec(f.amount), usual: f.usual === null ? null : dec(f.usual), times: f.times,
    find: { from: f.from, to: f.to, ...(f.shop ? { shop: f.shop } : { category: f.category }) }, ...(known.has(f.key) ? { settled: true as const } : {}),
  }));
  const last = p.months[p.months.length - 1] ?? begin, comparison = s.compared ? periodWords(id, s.compared.now, s.compared.before, say) : null;
  const period: PeriodOut = {
    id, from: `${s.months[0]?.month ?? begin}-01`, to: `${last}-${daysInMonth(last)}`, total: dec(s.total), count: s.count, average: s.average === null ? null : dec(s.average), compared: both(s.compared), comparison,
    months: s.months.map((m) => ({ ...m, total: dec(m.total) })),
    byCategory: s.byCategory.map((c) => ({ name: c.name, total: dec(c.total), count: c.count, share: c.share, months: c.months.map(dec), compared: both(c.compared) })),
    shops: s.shops.slice(0, SHOPS).map((x) => ({ name: x.name, category: categoryName(book, x.cat), total: dec(x.total), count: x.count, average: dec(x.average) })), moreShops: Math.max(0, s.shops.length - SHOPS),
    biggest: s.biggest.map((e) => entryOut(e, book)), unusual: told, settled: found.length - open.length,
  };
  const name = only === null ? "" : `${categoryName(book, only)}, `, average = s.average === null ? "" : `, about ${say(roughly(s.average, book.cash))} in a month that is over`;
  const text = [
    `${name}${spanName(s.months, today)}: ${s.count ? `${say(s.total)} in ${entriesWord(s.count)}${average}` : "nothing written down"}.${comparison ? ` ${comparison}. ${fairWords(id, today)}`.trimEnd() : ""}`,
    list("Months:", s.months.map((m) => `${monthName(m.month, today)}: ${say(m.total)}${m.running ? " so far" : ""}`)),
    only === null ? list("Categories:", s.byCategory.map((c) => `${c.name}: ${say(c.total)}, ${c.share}%${c.compared ? `, ${changeWords(c.compared.now, c.compared.before, say)}` : ""}`)) : "",
    list("Where most went:", s.shops.slice(0, 8).map((x) => `${x.name}: ${say(x.total)} in ${entriesWord(x.count)}`)),
    list("Stands out:", told.filter((f) => !f.settled).map((f) => `${f.title}. ${f.why}`)),
  ].filter(Boolean).join("\n\n");
  return { currency: currencyOut(book), periods, period, compared: null, text };
}

function categoryIn(book: Book, name: unknown): string {
  const c = typeof name === "string" ? findCategory(book, name) : undefined;
  if (!c) throw refuse(`There is no category “${String(name)}”. Use one of these: ${book.categories.map((x) => x.name).join(", ")}.`);
  return c.id;
}

function comparedOut(months: ReadonlyMap<string, readonly Entry[]>, a: string, b: string, book: Book, today: string): { compared: ComparedOut; text: string } {
  const t = twoMonths(months, a, b, book, today), say = sayIn(book), dec = (n: number): number => toDecimal(n, book.cash), side = (x: typeof t.a) => ({ ...x, total: dec(x.total) });
  return {
    compared: { until: t.until, a: side(t.a), b: side(t.b), byCategory: t.byCategory.map((c) => ({ name: c.name, a: dec(c.a), b: dec(c.b) })) },
    text: [`${twoWords(t, today, say)}: ${say(t.a.total)}, then ${say(t.b.total)}.`, list("Categories, the largest difference first:", t.byCategory.map((c) => `${c.name}: ${say(c.a)}, then ${say(c.b)}, ${lessOrMore(c.a, c.b, say)}`))].filter(Boolean).join("\n\n"),
  };
}

export async function daysOfYear(ctx: WorkerCtx, asked: unknown): Promise<DaysOut> {
  const now = Number(dayOf(new Date()).slice(0, 4)), year = asked ?? now;
  if (typeof year !== "number" || !isMonth(`${year}-01`)) throw refuse("year must be a year in numbers, like 2026.");
  const all = await listMonths(ctx), years = [...new Set([now, ...all.map((m) => Number(m.slice(0, 4)))])].sort((x, y) => y - x);
  const { book, months } = await read(ctx, all.filter((m) => m.startsWith(`${year}-`)));
  return { year, years, currency: book.cash.code, days: daysWith([...months.values()].flat()).map((d) => ({ ...d, total: toDecimal(d.total, book.cash) })) };
}

/** One of what stands out is not unusual, or is after all. */
export async function settleFinding(ctx: WorkerCtx, input: { key?: unknown; settled?: unknown } | undefined): Promise<{ message: string; undo?: Undo }> {
  const key = input?.key, on = input?.settled !== false;
  if (typeof key !== "string" || !KEY_SHAPE.test(key)) throw refuse("key is needed: spending.insights.v1 gives one with each thing that stands out.");
  if (!await settle(ctx, key, on, Date.now())) return { message: on ? "Marked as not unusual already." : "It is among what stands out already." };
  return { message: on ? "Marked as not unusual." : "It is among what stands out again.", undo: { action: "spending.insights.settle.v1", input: { key, settled: !on }, title: on ? "Show it as unusual again" : "Mark it as not unusual again" } };
}
