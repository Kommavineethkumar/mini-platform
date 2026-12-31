// What the actions answer with: entries and months as plain numbers in the app's currency, the widget, and the launcher's
// screen. Pure.
import type { LauncherAnswer, LauncherItem, WidgetData, WidgetDays } from "@mini/types";
import { appName, type Book, bookIn, categoryName, type Entry, signed, sum } from "./book";
import { currencyOf } from "@mini/types/currencies";
import { addMonths, beginsWithDate, dayInWords, dayNumber, daysInMonth, dayTitle, monthName, monthOf, monthTitle } from "./days";
import { monthText } from "./forNote";
import { entriesWord } from "./importPlan";
import { type IncomeSum, moreWords, sumOf } from "./income";
import { example, plainMoney, toDecimal } from "./money";
import { type BudgetState, countsUnder, shortWords, type Standing, standing } from "./budgets";
import { intact } from "./split";
import { byCategory, type CategorySum, compareWords, limitWords, type Say, soFar } from "./month";

export interface CurrencyOut { code: string; name: string; symbol: string; decimals: number }
export interface EntryOut { id: string; date: string; amount: number; currency: string; what: string; category: string; moneyBack: boolean; note?: string; /** The app that wrote it, by name. */ addedBy?: string;
  /** For one part of an entry that was split: the amount of the whole, and whether all its parts are there, so it can be put back together. */
  partOf?: number; allParts?: true }
/** `carried` and `state` are there beside a budget: what moved in from the month before, and how it stands (budgets.ts). */
export interface CategoryOut { name: string; total: number; count: number; limit: number | null; carried?: number; state?: BudgetState }

export interface MonthOut {
  month: string;
  currency: CurrencyOut;
  total: number;
  count: number;
  limit: number | null;
  /** The two sentences under the total, for whoever reads the answer; the view writes its own in the person's locale. */
  comparison: string | null;
  limitNote: string | null;
  /** This month and the one before up to the same day (whole months once this one is over); null without entries before. */
  compared: { now: number; before: number } | null;
  byCategory: CategoryOut[];
  entries: EntryOut[];
  /** How many entries were left out by `limit`. */
  more: number;
  /** The total, the comparison and the categories in words; empty for a month without entries. */
  text: string;
  /** What came in, only in a month where some is written down. It is in none of the sums above. */
  moneyIn?: IncomeSum;
}

export const sayIn = (book: Book): Say => (minor) => plainMoney(minor, book.cash);

export function currencyOut(book: Book): CurrencyOut {
  const { code, name, symbol, digits } = currencyOf(book.cash.code);
  return { code, name, symbol, decimals: digits };
}

/** `whole`: the split entries whose parts are all there (split.ts), where the caller has looked. */
export const entryOut = (e: Entry, book: Book, whole?: ReadonlySet<string>): EntryOut => ({
  id: e.id, date: e.date, amount: toDecimal(e.amount, book.cash), currency: book.cash.code, what: e.what, category: categoryName(book, e.cat), moneyBack: !!e.back,
  ...(e.note ? { note: e.note } : {}), ...(e.by ? { addedBy: appName(e.by.app) } : {}),
  ...(e.part ? { partOf: toDecimal(e.part.of, book.cash), ...(whole?.has(e.part.id) ? { allParts: true as const } : {}) } : {}),
});

/** What to call an entry: its words, or its category when it has none. */
export const nameOf = (e: Pick<EntryOut, "what" | "category">): string => e.what || e.category;

/** "Added ₹120 for lunch to Food, yesterday." */
export function savedWords(verb: string, e: EntryOut, today: string, say: string): string {
  const day = e.date === today ? "" : `, ${dayInWords(e.date, today)}`;
  return `${verb} ${say}${e.moneyBack ? " back" : ""}${e.what ? ` for ${e.what}` : ""} ${verb === "Added" ? "to" : "in"} ${e.category}${day}.`;
}

const limitedFor = (month: string, today: string): boolean => month >= monthOf(today);
/** How a category's budget stands. `carried`: what moved into the month, by the category's id. */
const standsIn = (c: CategorySum, entries: readonly Entry[], book: Book, carried: ReadonlyMap<string, number>, month: string, today: string): Standing | null =>
  c.limit === null ? null : standing(entries.filter((e) => countsUnder(e, book) === c.id), c.limit, carried.get(c.id) ?? 0, month, today);

export function monthOut(month: string, entries: readonly Entry[], before: readonly Entry[], now: Book, today: string, limit: number, carried: ReadonlyMap<string, number> = new Map(), income: readonly Entry[] = []): MonthOut {
  const book = bookIn(now, month), say = sayIn(book), total = sum(entries), running = month === monthOf(today), whole = intact(entries);
  // With nothing before to compare with, the sentence would only say the total again.
  const both = before.length && entries.length && month <= monthOf(today) ? { now: soFar(entries, running, today), before: soFar(before, running, today) } : null, compared = both?.before ? both : null;
  const dec = (n: number): number => toDecimal(n, book.cash);
  const comparison = compared ? compareWords(compared.now, compared.before, month, today, say) : null, limitNote = book.limit === null ? null : limitWords(total, book.limit, month, today, book.cash, say);
  return {
    month, currency: currencyOut(book), total: dec(total), count: entries.length, limit: book.limit === null ? null : dec(book.limit),
    comparison, limitNote,
    compared: compared ? { now: dec(compared.now), before: dec(compared.before) } : null,
    byCategory: byCategory(entries, book, limitedFor(month, today)).map((c) => {
      const s = standsIn(c, entries, book, carried, month, today);
      return { name: c.name, total: dec(c.total), count: c.count, limit: c.limit === null ? null : dec(c.limit), ...(s ? { ...(s.carried ? { carried: dec(s.carried) } : {}), state: s.state } : {}) };
    }),
    entries: entries.slice(0, limit).map((e) => entryOut(e, book, whole)), more: Math.max(0, entries.length - limit),
    text: income.length ? [monthText(month, entries, book, today, [comparison, limitNote], say), `${moreWords(sum(income), sum(income) - total, say)}.`].filter(Boolean).join("\n\n") : monthText(month, entries, book, today, [comparison, limitNote], say),
    ...(income.length ? { moneyIn: sumOf(income, total, book.cash) } : {}),
  };
}

// ------------------------------------------------------------------ the widget

/**
 * What was spent on each day of the month, and how it compares with the same day of the month before, or which day had the most when
 * there is nothing to compare with. A day with more money back than spent is empty. Two days have to have something on them.
 */
export function monthDays(entries: readonly Entry[], before: readonly Entry[], book: Book, today: string): WidgetDays | undefined {
  const month = monthOf(today), say = sayIn(book), minor = Array.from({ length: daysInMonth(month) }, () => 0);
  for (const e of entries) minor[dayNumber(e.date) - 1] = (minor[dayNumber(e.date) - 1] ?? 0) + signed(e);
  const spent = minor.map((n) => Math.max(0, n)), most = Math.max(...spent);
  if (spent.filter((n) => n > 0).length < 2) return undefined;
  const then = soFar(before, true, today), top = `${month}-${String(spent.indexOf(most) + 1).padStart(2, "0")}`, when = dayInWords(top, today);
  const text = then ? compareWords(soFar(entries, true, today), then, month, today, say) : `Most ${beginsWithDate(when) ? `on ${when}` : when}: ${say(most)}`;
  return { text, from: `${month}-01`, bars: spent.map((n) => toDecimal(n, book.cash)), today: dayNumber(today) - 1,
    values: spent.map((n, i) => (i < dayNumber(today) || n ? say(n) : "")) };
}

export function monthWidget(entries: readonly Entry[], book: Book, today: string, before: readonly Entry[] = []): WidgetData {
  const month = monthOf(today), say = sayIn(book);
  const written = entries.filter((e) => e.date === today).length;
  const glance = { text: written ? `${entriesWord(written)} today` : "Nothing today", icon: "chart" };
  const title = "Spending";
  // The line the app itself reads: an amount, what it was for, and perhaps a day.
  const add = { id: "spending.add.v1", label: "Add spending", field: "text", placeholder: `${example(book.cash)} lunch`, done: "Written down" };
  if (!entries.length) return { kind: "empty", title, glance, add, empty: { text: `Nothing written down in ${monthName(month, today)} yet.` } };
  const total = sum(entries), days = monthDays(entries, before, book, today);
  const top = byCategory(entries, book).filter((c) => c.total > 0).slice(0, 3).map((c) => `${c.name} ${say(c.total)}`);
  return {
    kind: "metric", title, glance, add, value: say(total),
    caption: book.limit === null ? `in ${monthName(month, today)}` : limitWords(total, book.limit, month, today, book.cash, say),
    ...(days ? { days } : {}),
    ...(top.length ? { footer: { text: top.join(" · ") } } : {}),
  };
}

// ------------------------------------------------------------------ the launcher

/** Entries on the launcher's screen; the rest are in the app. */
const LAUNCHER_ENTRIES = 60;

function entryItem(e: Entry, book: Book, today: string): LauncherItem {
  const out = entryOut(e, book), hidden = book.categories.some((c) => c.hidden && c.id === e.cat);
  return {
    id: e.id, title: nameOf(out), subtitle: `${dayTitle(e.date, today)} · ${out.category}`, icon: "note", tags: [{ text: sayIn(book)(signed(e)) }],
    actions: [
      { do: "open", title: "Open entry", icon: "edit", view: "main", params: { month: monthOf(e.date), entry: e.id } },
      { do: "run", title: "Add the same today", icon: "copy", action: "spending.add.v1", input: { amount: out.amount, what: e.what, ...(hidden ? {} : { category: out.category }), ...(e.back ? { moneyBack: true } : {}) }, after: "refresh" },
      { do: "run", title: "Delete entry", icon: "trash", tone: "danger", action: "spending.delete.v1", input: { id: e.id }, after: "refresh" },
    ],
  };
}

function incomeItem(e: Entry, book: Book, today: string): LauncherItem {
  return { id: e.id, title: e.what || "Money in", subtitle: `${dayTitle(e.date, today)} · Money in`, icon: "download", tags: [{ text: sayIn(book)(e.amount) }], actions: [{ do: "open", title: "Open money in", icon: "edit", view: "main", params: { month: monthOf(e.date), moneyIn: e.id } }] };
}

/** The entries that have the words typed in the launcher, newest first, and then what came in with those words. */
export function findScreen(entries: readonly Entry[], book: Book, today: string, income: readonly Entry[] = []): LauncherAnswer {
  return { screen: "list", search: "app", placeholder: "Search spending", items: [...entries.map((e) => entryItem(e, book, today)), ...income.map((e) => incomeItem(e, book, today))], empty: { title: "Nothing has those words", text: "Try a shop, a category or part of a note." } };
}

export function monthScreen(entries: readonly Entry[], book: Book, today: string, carried: ReadonlyMap<string, number> = new Map(), income: readonly Entry[] = []): LauncherAnswer {
  const month = monthOf(today), say = sayIn(book), total = sum(entries), came = sum(income);
  const inItems: LauncherItem[] = !income.length ? [] : [{ id: "money-in", title: "Money in", subtitle: moreWords(came, came - total, say).split(", ")[1] ?? "", icon: "download", tags: [{ text: say(came) }], actions: [{ do: "open", title: "Show money in", icon: "list", view: "main", params: { month, moneyIn: true } }] }];
  if (!entries.length && inItems.length) return { screen: "list", title: monthTitle(month), items: inItems };
  if (!entries.length) {
    return { screen: "list", items: [], empty: { title: `Nothing written down in ${monthName(month, today)} yet`, text: "Use “Add spending” and type an amount and what it was for, like 12.50 lunch." } };
  }
  const sums: LauncherItem[] = byCategory(entries, book, true).map((c) => ({ c, s: standsIn(c, entries, book, carried, month, today) })).map(({ c, s }) => ({
    id: `category:${c.id}`, title: c.name, subtitle: entriesWord(c.count), icon: "tag", tags: [{ text: say(c.total) }, ...(s ? [{ text: shortWords(s, say) }] : [])],
    actions: [{ do: "open", title: "Show these entries", icon: "list", view: "main", params: { month, category: c.name } }],
  }));
  const rows = entries.slice(0, LAUNCHER_ENTRIES).map((e) => entryItem(e, book, today));
  const note = book.limit === null ? "" : `, ${limitWords(total, book.limit, month, today, book.cash, say)}`;
  return { screen: "list", title: monthTitle(month), placeholder: "Search this month", sections: [{ title: shorten(`${say(total)} spent${note}`), items: [...sums, ...inItems] }, { title: "Entries, newest first", items: rows }] };
}

/** A section title holds 60 characters: the budget's daily part is the first to go. */
const shorten = (text: string): string => (text.length <= 60 ? text : (text.split(", about ")[0] ?? "").slice(0, 60));

export const previousMonth = (month: string): string => addMonths(month, -1);
