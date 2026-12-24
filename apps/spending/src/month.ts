// What a month's entries add up to, and the sentences about it. Every sentence takes a way to write an amount, so the view
// and the worker say the same thing. Pure.
import { appName, type Book, type Entry, categoryName, OTHER, signed, sum } from "./book";
import { addMonths, dayNumber, daysInMonth, monthName, monthOf } from "./days";
import { readMoney } from "./entryText";
import type { Cash } from "./money";

export type Say = (minor: number) => string;

export interface CategorySum { id: string; name: string; total: number; count: number; limit: number | null }

/** Each category with entries (or with a limit, this month), the largest first. */
export function byCategory(entries: readonly Entry[], book: Book, withLimits = false): CategorySum[] {
  const sums = new Map<string, { total: number; count: number }>();
  for (const e of entries) {
    const id = book.categories.some((c) => c.id === e.cat) ? e.cat : OTHER;
    const at = sums.get(id) ?? { total: 0, count: 0 };
    sums.set(id, { total: at.total + signed(e), count: at.count + 1 });
  }
  return book.categories
    .filter((c) => sums.has(c.id) || (withLimits && c.limit && !c.hidden))
    .map((c) => ({ id: c.id, name: categoryName(book, c.id), total: 0, count: 0, ...sums.get(c.id), limit: c.limit ?? null }))
    .sort((a, b) => b.total - a.total || a.name.localeCompare(b.name));
}

export interface DaySum<E> { date: string; total: number; entries: E[] }

/** Entries (newest first) in their days, each with its total. `worth` is what an entry adds to it. */
export function byDay<E extends { date: string }>(entries: readonly E[], worth: (e: E) => number): DaySum<E>[] {
  const days: DaySum<E>[] = [];
  for (const e of entries) {
    const last = days[days.length - 1];
    if (last?.date === e.date) { last.entries.push(e); last.total += worth(e); }
    else days.push({ date: e.date, total: worth(e), entries: [e] });
  }
  return days;
}

/** What was spent up to the same day of the month as today, or in the whole month once it is over. */
export const soFar = (entries: readonly Entry[], running: boolean, today: string): number =>
  sum(running ? entries.filter((e) => dayNumber(e.date) <= dayNumber(today)) : entries);

/**
 * "₹1,200 less than by this day in November" while the month runs, "₹1,200 less than in November" once it is over. `now` and
 * `then` are what `soFar` gives for the month and for the one before it.
 */
export function compareWords(now: number, then: number, month: string, today: string, say: Say): string {
  const when = `${month === monthOf(today) ? "by this day " : ""}in ${monthName(addMonths(month, -1), today)}`;
  const diff = now - then;
  return diff === 0 ? `The same as ${when}` : `${say(Math.abs(diff))} ${diff > 0 ? "more" : "less"} than ${when}`;
}

/** An amount for "about": to the nearest 10 above a hundred, the nearest 100 above ten thousand, whole above ten. */
export function roughly(minor: number, cash: Cash): number {
  const one = 10 ** cash.scale;
  const step = minor >= 10_000 * one ? 100 * one : minor >= 100 * one ? 10 * one : minor >= 10 * one ? one : 1;
  return Math.round(minor / step) * step;
}

/** "₹3,400 left of ₹20,000, about ₹310 a day", or "₹600 over ₹20,000". */
export function limitWords(total: number, limit: number, month: string, today: string, cash: Cash, say: Say): string {
  const left = limit - total;
  if (left < 0) return `${say(-left)} over ${say(limit)}`;
  if (left === 0) return `All of ${say(limit)} is spent`;
  const start = `${say(left)} left of ${say(limit)}`;
  if (month !== monthOf(today)) return start;
  const days = daysInMonth(month) - dayNumber(today) + 1;
  return days === 1 ? `${start} for today` : `${start}, about ${say(roughly(Math.floor(left / days), cash))} a day`;
}

/** The short form beside a category's bar: "₹400 left" or "₹400 over". */
export const limitShort = (total: number, limit: number, say: Say): string =>
  total > limit ? `${say(total - limit)} over` : total === limit ? "Nothing left" : `${say(limit - total)} left`;

/** A test for entries: every word looked for is in the description, the note, the category or the name of the app that wrote it, or is the amount. */
export function matcher(query: string, book: Book): (e: Entry) => boolean {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean).map((word) => {
    const amount = /\d/.test(word) ? readMoney(word, book.cash) : null;
    return { word, minor: amount && "minor" in amount ? amount.minor : null };
  });
  const names = new Map(book.categories.map((c) => [c.id, c.name.toLowerCase()]));
  return (e) => {
    const text = `${e.what} ${e.note ?? ""} ${e.by ? `from ${appName(e.by.app)}` : ""}`.toLowerCase(), category = names.get(e.cat) ?? "";
    return words.every(({ word, minor }) => text.includes(word) || category.includes(word) || minor === e.amount);
  };
}
