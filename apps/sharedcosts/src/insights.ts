// Where a group's money went: the costs of a period by month, week or day, by kind and by person, and what each balance is made of.
// Every figure names the costs behind it, so it can be opened. Amounts are whole parts of the group's one currency; a cost paid in
// another is counted at the rate typed with it. Payments between people settle costs and are never counted as spending. Pure.
import { addDays, dayCount, dayName, isDay, MONTHS, monthOf } from "./days";
import { dayOfMonth, lastDayOf, sayDaysOf, weekdayOf, WEEKDAYS } from "@mini/sdk/days";
import { effectsOf, type Entry, type Group, isPayment, type Person } from "./group";
import { chosenIn, type Kind, kindOf, KINDS } from "./kinds";

/** Both days are in it. */
export interface Range { from: string; to: string }
export const PERIODS = ["all", "this-month", "last-month", "this-year", "last-year"] as const;
export type Period = (typeof PERIODS)[number];
export const isPeriod = (v: unknown): v is Period => PERIODS.some((p) => p === v);

const min = (a: string, b: string): string => (a < b ? a : b), max = (a: string, b: string): string => (a > b ? a : b);
const lengthOf = ({ from, to }: Range): number => dayCount(to) - dayCount(from) + 1;
const inside = (day: string, r: Range): boolean => day >= r.from && day <= r.to;
const monthRange = (month: string): Range => ({ from: `${month}-01`, to: lastDayOf(month) });
const monthBefore = (month: string): string => monthOf(addDays(`${month}-01`, -1));
const monthAfter = (month: string): string => monthOf(addDays(lastDayOf(month), 1));

/** The first and the last day with a cost, or null without one. */
export function spanOf(costs: readonly { date: string }[]): Range | null {
  let out: Range | null = null;
  for (const { date } of costs) out = out ? { from: min(out.from, date), to: max(out.to, date) } : { from: date, to: date };
  return out;
}

export function rangeOf(period: Period, span: Range | null, today: string): Range {
  if (period === "this-month") return monthRange(monthOf(today));
  if (period === "last-month") return monthRange(monthBefore(monthOf(today)));
  if (period === "this-year") return { from: `${today.slice(0, 4)}-01-01`, to: `${today.slice(0, 4)}-12-31` };
  if (period === "last-year") { const year = Number(today.slice(0, 4)) - 1; return { from: `${year}-01-01`, to: `${year}-12-31` }; }
  return span ?? { from: today, to: today };
}

/** The periods that say something of their own about these costs: one that holds all of them, or none, is left out. */
export function periodsFor(costs: readonly { date: string }[], today: string): Period[] {
  return PERIODS.filter((p) => {
    if (p === "all") return true;
    const r = rangeOf(p, null, today), n = costs.filter((c) => inside(c.date, r)).length;
    return n > 0 && n < costs.length;
  });
}

/** The same stretch of time before a period: only up to the same day while this one is not over. */
interface Earlier { range: Range; /** The days of the period it is held against. */ now: Range; called: string }
/** How much later than its first day a month or a year may begin with the group's first cost and still be held against the next one. */
const LATE_START = 6;
/** What a period is compared with, or null where that would not be fair: all of time, a group that began in the middle of it, days still to come. */
export function earlierThan(period: Period | null, range: Range, span: Range | null, today: string): Earlier | null {
  if (!span || period === "all" || range.from > today) return null;
  const over = range.to < today, now = over ? range : { from: range.from, to: today };
  const make = (before: Range, called: string, slack: number): Earlier | null => (dayCount(span.from) - dayCount(before.from) <= slack && span.from <= before.to ? { range: before, now, called } : null);
  if (period === "this-month" || period === "last-month") {
    const month = monthBefore(monthOf(range.from)), whole = monthRange(month), name = monthName(month, today);
    // On the last day of a month all of the one before counts, also when that is longer.
    return over || today === range.to ? make(whole, name, LATE_START) : make({ from: whole.from, to: min(whole.to, `${month}-${today.slice(8)}`) }, `the same days of ${name}`, LATE_START);
  }
  if (period === "this-year" || period === "last-year") {
    const year = String(Number(range.from.slice(0, 4)) - 1), month = `${year}${today.slice(4, 7)}`, end = min(lastDayOf(month), `${month}${today.slice(7)}`);
    return over || today === range.to ? make({ from: `${year}-01-01`, to: `${year}-12-31` }, year, LATE_START) : make({ from: `${year}-01-01`, to: end }, `the same days of ${year}`, LATE_START);
  }
  const days = lengthOf(now);
  return make({ from: addDays(now.from, -days), to: addDays(now.from, -1) }, days === 1 ? "the day before" : `the ${days} days before`, 0);
}

// ------------------------------------------------------------------ over time

export type Step = "day" | "week" | "month";
export interface Bucket extends Range { label: string; /** It is not over yet. */ open?: true }
/** Up to this many days a bar is one day. */
const DAYS_MOST = 14;
/** Longer than this it is no trip: a bar is a month then, and a usual month says more than a day. */
const TRIP_DAYS = 62;

export const monthName = (month: string, today: string): string => { const name = MONTHS[Number(month.slice(5)) - 1] ?? ""; return month.slice(0, 4) === today.slice(0, 4) ? name : `${name} ${month.slice(0, 4)}`; };
/** "3 December", "1 to 7 December", "28 November to 4 December". */
export function daysName({ from, to }: Range, today: string): string {
  if (from === to) return dayName(from, today);
  const year = to.slice(0, 4) === today.slice(0, 4) ? undefined : to.slice(0, 4);
  return monthOf(from) === monthOf(to) ? sayDaysOf(dayOfMonth(from), dayOfMonth(to), MONTHS[Number(to.slice(5, 7)) - 1] ?? "", year) : `${dayName(from, today)} to ${dayName(to, today)}`;
}

/** The bars for a period: every day, week or month of it in order, also one without a cost, from the first cost to today or the last one.
 *  `all`: the period is the group's whole life, so its first and last bar are never said to be cut. */
export function bucketsOf(range: Range, span: Range | null, today: string, all: boolean, weekStart = 1): { by: Step; buckets: Bucket[] } {
  const shown = span && livedIn(range, span, today, all);
  if (!shown || shown.from > shown.to) return { by: "day", buckets: [] };
  const days = lengthOf(shown), by: Step = days <= DAYS_MOST ? "day" : days <= TRIP_DAYS ? "week" : "month", buckets: Bucket[] = [];
  for (let day = shown.from; day <= shown.to;) {
    const back = (WEEKDAYS.indexOf(weekdayOf(day) as (typeof WEEKDAYS)[number]) - weekStart + 7) % 7;
    const whole: Range = by === "day" ? { from: day, to: day } : by === "week" ? { from: addDays(day, -back), to: addDays(day, 6 - back) } : monthRange(monthOf(day));
    const open = day <= today && whole.to >= today && (all || range.to >= today);
    // A week or a month at an edge of the period is cut there, and says so.
    const cut: Range = { from: max(whole.from, all ? shown.from : range.from), to: all ? (open ? whole.to : min(whole.to, shown.to)) : min(whole.to, range.to) };
    const isWhole = by === "month" && (all || (cut.from === whole.from && cut.to === whole.to));
    buckets.push({ ...cut, label: isWhole ? monthName(monthOf(day), today) : daysName(cut, today), ...(open ? { open: true as const } : {}) });
    day = addDays(whole.to, 1);
  }
  return { by, buckets };
}
/** The days of a period in which the group was there: from its first cost to the last one, or to today while the period goes on. */
function livedIn(range: Range, span: Range, today: string, all: boolean): Range {
  const last = all ? span.to : range.to < today ? min(range.to, span.to) : min(range.to, max(today, span.to));
  return { from: max(range.from, span.from), to: last };
}

// ------------------------------------------------------------------ all of it

export interface Figure { total: number; /** The costs behind it, newest first. */ ids: string[] }
export interface OverTime extends Bucket, Figure {}
export interface KindSum extends Figure { kind: Kind; /** Whole percent of all; together 100. */ percent: number }
export interface PersonSum { person: Person; paid: number; part: number; ids: string[] }
/** What a balance is made of, from the first entry on: paid - part + gave - got. */
export interface Made { person: Person; paid: number; part: number; gave: number; got: number; balance: number }
/** A usual month (the middle one of the months that are over), or what a day came to over a short time. */
export interface Usual { unit: "month" | "day"; amount: number; of: number }
export interface Insights {
  range: Range; total: number; ids: string[];
  /** The part of the person who asks, where the group knows who that is. */
  mine?: number;
  usual?: Usual; before?: { range: Range; called: string; total: number; now: number; costs: number };
  by: Step; over: OverTime[]; kinds: KindSum[]; people: PersonSum[]; made: Made[];
  /** Payments between them in the period. */
  payments: Figure;
}

function usualOf(range: Range, span: Range | null, costs: readonly Fact[], today: string, all: boolean): Usual | undefined {
  if (!span || !costs.length) return undefined;
  const lived = livedIn(range, span, today, all), days = lengthOf(lived);
  if (days <= TRIP_DAYS) return days > 1 ? { unit: "day", amount: Math.round(costs.reduce((n, c) => n + c.value, 0) / days), of: days } : undefined;
  const months = new Map<string, number>();
  for (let m = monthOf(lived.from); m <= monthOf(lived.to); m = monthAfter(m)) { const r = monthRange(m); if (r.to < today && (all || (r.from >= range.from && r.to <= range.to))) months.set(m, 0); }
  for (const c of costs) { const m = monthOf(c.date), was = months.get(m); if (was !== undefined) months.set(m, was + c.value); }
  const sums = [...months.values()].sort((a, b) => a - b), mid = sums.length >> 1;
  const amount = Math.round(sums.length % 2 ? sums[mid] ?? 0 : ((sums[mid - 1] ?? 0) + (sums[mid] ?? 0)) / 2);
  // With no cost in most months there is no usual one: "about €0 in a usual month" would be true and say nothing.
  return sums.length > 1 && amount ? { unit: "month", amount, of: sums.length } : undefined;
}

interface Fact { id: string; date: string; value: number; kind: Kind; effects: ReturnType<typeof effectsOf> }

/** Whole percents that add up to 100, for amounts from the largest down. */
function percents(totals: readonly number[]): number[] {
  const all = totals.reduce((n, x) => n + x, 0);
  if (!all) return totals.map(() => 0);
  const exact = totals.map((n) => (n / all) * 100), out = exact.map(Math.floor);
  const rest = 100 - out.reduce((n, x) => n + x, 0), order = exact.map((x, i) => ({ i, left: x - Math.floor(x) })).sort((a, b) => b.left - a.left || a.i - b.i);
  for (const { i } of order.slice(0, rest)) out[i] = (out[i] ?? 0) + 1;
  return out;
}

/** What each balance is made of. The same parts in the same order as `tally` (group.ts), so it ends in the balance the group page shows. */
export function madeOf(group: Pick<Group, "people" | "currency">, entries: readonly Entry[]): Made[] {
  const out = new Map(group.people.map((person) => [person.id, { person, paid: 0, part: 0, gave: 0, got: 0, balance: 0 }]));
  for (const e of entries) for (const x of effectsOf(e, group.currency)) {
    const m = out.get(x.person);
    if (!m) continue;
    if (isPayment(e)) { m.gave += x.paid; m.got += x.part; } else { m.paid += x.paid; m.part += x.part; }
    m.balance += x.paid - x.part;
  }
  return [...out.values()];
}

/** `entries`: all of the group's, newest first. */
export function insightsOf(group: Pick<Group, "people" | "currency">, entries: readonly Entry[], asked: { period: Period } | Range, today: string, weekStart?: number): Insights {
  const bills = entries.flatMap((e) => (isPayment(e) ? [] : [e])), chosen = chosenIn(bills), span = spanOf(bills), period = "period" in asked ? asked.period : null, all = period === "all";
  const range = "period" in asked ? rangeOf(asked.period, span, today) : { from: asked.from, to: asked.to };
  const facts = bills.map((c): Fact => { const effects = effectsOf(c, group.currency); return { id: c.id, date: c.date, value: effects.reduce((n, x) => n + x.part, 0), kind: kindOf(c, chosen), effects }; });
  const within = (r: Range): Fact[] => facts.filter((f) => inside(f.date, r)), sum = (list: readonly Fact[]): number => list.reduce((n, f) => n + f.value, 0), ids = (list: readonly Fact[]): string[] => list.map((f) => f.id);
  const its = within(range), total = sum(its), me = group.people.find((p) => p.me);
  const { by, buckets } = bucketsOf(range, span, today, all, weekStart);
  const kinds = KINDS.map((kind) => { const list = its.filter((f) => f.kind === kind); return { kind, total: sum(list), ids: ids(list) }; }).filter((k) => k.ids.length)
    .sort((a, b) => Number(a.kind === "other") - Number(b.kind === "other") || b.total - a.total), share = percents(kinds.map((k) => k.total));
  const people = group.people.map((person): PersonSum => {
    const list = its.flatMap((f) => { const x = f.effects.find((y) => y.person === person.id); return x ? [{ id: f.id, x }] : []; });
    return { person, paid: list.reduce((n, l) => n + l.x.paid, 0), part: list.reduce((n, l) => n + l.x.part, 0), ids: list.map((l) => l.id) };
  });
  const before = earlierThan(period, range, span, today), usual = usualOf(range, span, its, today, all);
  const gave = entries.flatMap((e) => (isPayment(e) && (all || inside(e.date, range)) ? [e] : []));
  return {
    range, total, ids: ids(its), ...(me ? { mine: people.find((p) => p.person === me)?.part ?? 0 } : {}), ...(usual ? { usual } : {}),
    ...(before ? { before: { range: before.range, called: before.called, total: sum(within(before.range)), now: sum(within(before.now)), costs: within(before.range).length } } : {}),
    by, over: buckets.map((b) => { const list = within(b); return { ...b, total: sum(list), ids: ids(list) }; }),
    kinds: kinds.map((k, i) => ({ ...k, percent: share[i] ?? 0 })), people, made: madeOf(group, entries), payments: { total: gave.reduce((n, p) => n + p.amount, 0), ids: gave.map((p) => p.id) },
  };
}

/** The two days a person chose, in order, or a sentence that says what to change. */
export function rangeFrom(from: unknown, to: unknown): Range | string {
  if (!isDay(from) || !isDay(to)) return "from and to are days written like 2026-12-03. Give both.";
  return from > to ? "from is after to." : { from, to };
}
