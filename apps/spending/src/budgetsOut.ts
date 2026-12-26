// The answer to "how do my budgets stand": reads the months a budget needs (those that carry over into this one, and the last full ones
// for a suggestion), and puts it in the app's currency with the words for it. Reads only.
import type { WorkerCtx } from "@mini/sdk/worker";
import { type CurrencyOut, currencyOut, sayIn } from "./answers";
import { type Book, bookIn, type Entry } from "./book";
import { about, basisWords, type BudgetState, countsUnder, crossedWords, leftOf, leftWords, paceWords, spentBy, standing, usualMonths } from "./budgets";
import { monthName, monthOf } from "./days";
import { toDecimal } from "./money";
import type { Say } from "./month";
import { carriedInto } from "./plans";
import { listMonths, read } from "./store";

/** What moved into a month, for each category by its id. */
export type Carried = ReadonlyMap<string, number>;
export const NONE: Carried = new Map();

/** `now` is this month; a month that is over keeps the budgets it had, and one to come has those there are now. */
export interface StandingOut { limit: number; carried: number; spent: number; left: number; count: number; state: BudgetState; projected: number | null; note: string }
export interface BudgetOut extends StandingOut { category: string; carryOver: boolean; carriesSince?: string; basis: string; usual: number | null }
export interface BudgetsOut {
  month: string; when: "past" | "now" | "future"; currency: CurrencyOut;
  whole: StandingOut | null;
  budgets: BudgetOut[];
  without: { category: string; spent: number; count: number; usual: number | null }[];
  /** How many full months `usual` is worked out from. */
  usualFrom: number;
  /** What a usual month comes to in all. */
  usual: number | null;
  text: string;
}

/** Reads what the budgets of a month carry over. Nothing is known yet of a month to come. */
export async function carriedFor(ctx: WorkerCtx, book: Book, month: string, today: string, only?: string): Promise<Carried> {
  if (month > monthOf(today)) return NONE;
  const then = bookIn(book, month).categories.filter((c) => c.carry && c.carry < month && (only === undefined || c.id === only));
  if (!then.length) return NONE;
  const from = then.reduce((a, c) => (c.carry && c.carry < a ? c.carry : a), month);
  const { months } = await read(ctx, (await listMonths(ctx)).filter((m) => m >= from && m < month));
  const spent = new Map([...months].map(([m, entries]) => [m, spentBy(entries, book)]));
  return new Map(then.map((c) => [c.id, carriedInto(book.categories.find((x) => x.id === c.id) ?? {}, month, (m) => spent.get(m)?.get(c.id) ?? 0)]));
}

/** What `entries` come to in a usual month. A month with nothing under a category counts, so one large payment is spread. */
function usualOf(months: readonly (readonly Entry[])[], book: Book): { by: Map<string, number>; all: number | null } {
  const sums = new Map<string, number>();
  for (const entries of months) for (const [id, n] of spentBy(entries, book)) sums.set(id, (sums.get(id) ?? 0) + n);
  const each = (n: number): number => about(n / months.length, book.cash);
  const by = new Map([...sums].filter(([, n]) => n > 0).map(([id, n]) => [id, each(n)])), all = [...sums.values()].reduce((a, n) => a + n, 0);
  return { by, all: all > 0 ? each(all) : null };
}

export async function budgets(ctx: WorkerCtx, month: string, today: string): Promise<BudgetsOut> {
  const { book } = await read(ctx), look = usualMonths(await listMonths(ctx), today);
  const [{ months }, carried] = await Promise.all([read(ctx, [...new Set([month, ...look])]), carriedFor(ctx, book, month, today)]);
  return budgetsOut(month, months.get(month) ?? [], look.map((m) => months.get(m) ?? []), book, carried, today);
}

export function budgetsOut(month: string, entries: readonly Entry[], before: readonly (readonly Entry[])[], now: Book, carried: Carried, today: string): BudgetsOut {
  const book = bookIn(now, month), say = sayIn(book), dec = (n: number): number => toDecimal(n, book.cash), usual = usualOf(before, book);
  const stand = (list: readonly Entry[], limit: number, more: number): StandingOut => {
    const s = standing(list, limit, more, month, today);
    return { limit: dec(limit), carried: dec(more), spent: dec(s.spent), left: dec(leftOf(s)), count: list.length, state: s.state, projected: s.projected === null ? null : dec(s.projected), note: `${leftWords(s, say)}${limit + more > 0 ? ` of ${say(limit + more)}` : ""}. ${paceWords(s, month, book.cash, say)}.` };
  };
  const under = new Map<string, Entry[]>();
  for (const e of entries) { const id = countsUnder(e, book), list = under.get(id); if (list) list.push(e); else under.set(id, [e]); }
  const usually = (id: string): number | null => { const n = usual.by.get(id); return n ? dec(n) : null; };
  const all = book.categories.flatMap((c): BudgetOut[] => {
    const list = under.get(c.id) ?? [];
    if (!c.limit || (c.hidden && !list.length)) return [];
    const more = carried.get(c.id) ?? 0;
    return [{ category: c.name, ...stand(list, c.limit, more), carryOver: !!c.carry, ...(c.carry ? { carriesSince: c.carry } : {}), basis: basisWords(c.limit, more, !!c.carry, month, today, say), usual: usually(c.id) }];
  });
  // The fullest first: what needs a look is on top.
  const full = (b: StandingOut): number => (b.limit + b.carried > 0 ? b.spent / (b.limit + b.carried) : b.left < 0 ? Number.MAX_VALUE : 1);
  all.sort((a, b) => full(b) - full(a) || a.category.localeCompare(b.category));
  const without = book.categories.filter((c) => !c.limit && (under.has(c.id) || (!c.hidden && usual.by.has(c.id))))
    .map((c) => { const list = under.get(c.id) ?? []; return { category: c.name, spent: dec(spentBy(list, book).get(c.id) ?? 0), count: list.length, usual: usually(c.id) }; })
    .sort((a, b) => b.spent - a.spent || (b.usual ?? 0) - (a.usual ?? 0) || a.category.localeCompare(b.category));
  const whole = book.limit === null ? null : stand(entries, book.limit, 0), when = month < monthOf(today) ? "past" as const : month > monthOf(today) ? "future" as const : "now" as const;
  const text = !whole && !all.length ? `There are no budgets for ${monthName(month, today)}.` : [
    `Budgets for ${monthName(month, today)}:`, ...(whole ? [`- Everything: ${whole.note}`] : []), ...all.map((b) => `- ${b.category}: ${b.note}${b.carryOver ? ` ${b.basis}.` : ""}`),
  ].join("\n");
  return { month, when, currency: currencyOut(book), whole, budgets: all, without, usualFrom: before.length, usual: usual.all === null ? null : dec(usual.all), text };
}

/** After an entry was added: what to say when it took a budget of this month into being nearly used, used up or over. The category's
 *  comes before the whole month's. */
export async function crossed(ctx: WorkerCtx, e: Entry, today: string): Promise<string | null> {
  const month = monthOf(e.date);
  if (month !== monthOf(today) || e.back) return null;
  const { book, months } = await read(ctx, [month]), entries = months.get(month) ?? [], cat = book.categories.find((c) => c.id === countsUnder(e, book)), say: Say = sayIn(book);
  const words = (name: string, list: readonly Entry[], limit: number, more: number): string | null =>
    crossedWords(name, standing(list.filter((x) => x.id !== e.id), limit, more, month, today), standing(list, limit, more, month, today), say);
  return (cat?.limit ? words(`The ${cat.name} budget`, entries.filter((x) => countsUnder(x, book) === cat.id), cat.limit, (await carriedFor(ctx, book, month, today, cat.id)).get(cat.id) ?? 0) : null)
    ?? (book.limit ? words(`The budget for ${monthName(month, today)}`, entries, book.limit, 0) : null);
}
