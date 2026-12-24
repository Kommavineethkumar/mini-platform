// An import before it happens: which rows of a file are new, which are already kept, which are left out and why. The preview
// and the import itself both come from here, so what the person was shown is what is added. Pure.
import { type Book, type Category, CATEGORIES_MAX, type Entry, findCategory, NAME_MAX, newCategory, OTHER, sum } from "./book";
import type { FileRead, FileRow, LeftReason } from "./csv";
import { dayInWords, monthOf } from "./days";
import { oneLine } from "./entryText";
import { guessCategory, type Learned } from "./guess";
import { type Cash, toDecimal } from "./money";
import type { Say } from "./month";

/** A row as it stands in a file: the day, the amount and the words. The same row again has the same mark. */
export function markOf(e: Pick<Entry, "date" | "amount" | "back" | "what">, cash: Cash): string {
  const text = `${e.date}|${e.back ? "-" : ""}${toDecimal(e.amount, cash)}|${e.what.toLowerCase()}`;
  const hash = (seed: number): string => {
    let h = seed;
    for (let i = 0; i < text.length; i++) h = Math.imul(h ^ text.charCodeAt(i), 0x01000193);
    return (h >>> 0).toString(36);
  };
  return `${hash(0x811c9dc5)}.${hash(0x2f0b4a17)}`;
}

export interface Plan { entries: Omit<Entry, "id" | "at" | "from">[]; known: number; newCategories: Category[] }

/**
 * `kept` are the entries of the months the file touches. A row counts as already there when an entry has its mark, now or
 * before the person edited it; two equal rows need two entries, so two coffees on one day both come in, once.
 */
export function planImport(file: FileRead, kept: readonly Entry[], book: Book, learned: Learned): Plan {
  const pool = new Map<string, number[]>();
  kept.forEach((e, i) => {
    for (const mark of new Set([markOf(e, book.cash), ...(e.src ? [e.src] : [])])) pool.set(mark, [...(pool.get(mark) ?? []), i]);
  });
  const used = new Set<number>();
  const plan: Plan = { entries: [], known: 0, newCategories: [] };
  for (const row of file.rows) {
    const mark = markOf({ ...row, ...(row.back ? { back: true as const } : { back: undefined }) }, book.cash);
    const same = pool.get(mark)?.find((i) => !used.has(i));
    if (same !== undefined) { used.add(same); plan.known++; continue; }
    plan.entries.push({
      date: row.date, amount: row.amount, what: row.what, cat: categoryFor(row, file.own, book, learned, plan.newCategories),
      ...(row.back ? { back: true as const } : {}), ...(row.note ? { note: row.note } : {}),
    });
  }
  return plan;
}

function categoryFor(row: FileRow, own: boolean, book: Book, learned: Learned, fresh: Category[]): string {
  const name = oneLine(row.category, NAME_MAX);
  if (name) {
    const known = findCategory({ ...book, categories: [...book.categories, ...fresh] }, name);
    if (known) return known.id;
    // Only this app's own files make categories: a bank's names ("POS 0042") are not the person's.
    if (own && book.categories.length + fresh.length < CATEGORIES_MAX) {
      const made = newCategory(name, [...book.categories, ...fresh]);
      fresh.push(made);
      return made.id;
    }
  }
  return own ? OTHER : guessCategory(row.what, learned, book.categories);
}

export const monthsOf = (rows: readonly { date: string }[]): string[] => [...new Set(rows.map((r) => monthOf(r.date)))].sort();

// ------------------------------------------------------------------ in words

export const entriesWord = (n: number): string => (n === 1 ? "1 entry" : `${n} entries`);

const REASONS: Record<LeftReason, [one: string, many: string]> = {
  in: ["is money coming in", "are money coming in"],
  date: ["has a date that was not understood", "have a date that was not understood"],
  amount: ["has an amount that was not understood", "have an amount that was not understood"],
  zero: ["has an amount of 0", "have an amount of 0"],
  currency: ["is in another currency", "are in another currency"],
};

/** "43 entries to add, from 1 March to 30 April, ₹32,400 in all." */
export function addWords(plan: Plan, today: string, say: Say): string {
  if (!plan.entries.length) return "Nothing to add.";
  const days = plan.entries.map((e) => e.date).sort();
  const first = days[0] ?? today, last = days[days.length - 1] ?? today;
  const span = first === last ? (first === today ? "today" : `on ${dayInWords(first, today)}`) : `from ${dayInWords(first, today)} to ${dayInWords(last, today)}`;
  return `${entriesWord(plan.entries.length)} to add, ${span}, ${say(sum(plan.entries))} in all.`;
}

export const knownWords = (known: number): string | null =>
  known === 0 ? null : known === 1 ? "1 row is already here, so it is not added again." : `${known} rows are already here, so they are not added again.`;

/** "3 rows are money coming in." for each reason, the most rows first. */
export function leftWords(left: readonly { reason: LeftReason }[]): string[] {
  const counts = new Map<LeftReason, number>();
  for (const l of left) counts.set(l.reason, (counts.get(l.reason) ?? 0) + 1);
  return [...counts].sort((a, b) => b[1] - a[1]).map(([reason, n]) => `${n} ${n === 1 ? "row" : "rows"} ${REASONS[reason][n === 1 ? 0 : 1]}.`);
}
