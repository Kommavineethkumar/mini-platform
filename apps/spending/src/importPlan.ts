// An import before it happens: which rows of a file are new, which are already kept, which are left out and why. The preview
// and the import itself both come from here, so what the person was shown is what is added. Pure.
import { type Book, type Category, CATEGORIES_MAX, type Entry, findCategory, NAME_MAX, newCategory, OTHER, sum } from "./book";
import type { FileRead, FileRow, LeftReason } from "./csv";
import { addMonths, dayInWords, monthOf } from "./days";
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

export interface Plan {
  entries: Omit<Entry, "id" | "at" | "from">[];
  known: number;
  newCategories: Category[];
  /** Categories of theirs there was no room for. */
  noRoom: string[];
}

/**
 * `kept` are the entries of the months the files touch. A row counts as already there when an entry has the same id from the bank
 * and the same amount, or has its mark, now or before the person edited it. Two equal rows need two entries, so two coffees on
 * one day both come in, once. Files whose days overlap are matched with each other in the same way. `allow`: the only names that
 * may become categories, when that was decided for the whole of it before (an import is written in steps).
 */
export function planImport(given: FileRead | readonly FileRead[], kept: readonly Entry[], book: Book, learned: Learned, allow?: ReadonlySet<string>): Plan {
  type Known = Pick<Entry, "date" | "amount" | "back" | "what" | "src" | "ref" | "part" | "from">;
  const files = "rows" in given ? [given] : given;
  let count = 0;
  // `fromFiles`: only those a file brought. An earlier version may have named them by another column of their row, or by none.
  const marks = new Map<string, number[]>(), fromFiles = new Map<string, number[]>(), refs = new Map<string, number[]>();
  const put = (map: Map<string, number[]>, key: string, i: number): void => { const at = map.get(key); if (at) at.push(i); else map.set(key, [i]); };
  // The parts of an entry that was split stand together for the one row it came from, however many of them are left. Only a file Spending
  // made itself, after the split, has the parts as rows: a bank's row of a part's amount is another payment.
  const splits = new Map<string, number>(), parts = new Map<string, number[]>();
  const note = (e: Known): void => {
    const known = e.part && splits.get(e.part.id), i = known ?? count++;
    if (e.part) {
      splits.set(e.part.id, i);
      put(parts, markOf(e, book.cash), count++);
      if (e.part.whole) put(marks, markOf({ date: e.date, amount: e.part.of, back: e.back, what: e.part.whole.what }, book.cash), i);
      if (known !== undefined) return;
    }
    for (const mark of new Set([...(e.part ? [] : [markOf(e, book.cash)]), ...(e.src ? [e.src] : [])])) { put(marks, mark, i); if (e.from || e.src) put(fromFiles, mark, i); }
    if (e.ref) put(refs, `${e.ref}|${e.part?.of ?? e.amount}`, i);
  };
  kept.forEach(note);

  const plan: Plan = { entries: [], known: 0, newCategories: [], noRoom: [] };
  const fresh: { row: FileRow; file: FileRead }[] = [];
  for (const file of files) {
    const used = new Set<number>(), here = new Set<FileRow>();
    const take = (at: readonly number[] | undefined): boolean => { const i = at?.find((x) => !used.has(x)); if (i !== undefined) used.add(i); return i !== undefined; };
    // The bank's ids first, for the whole file: they still fit when the words changed, and then leave the marks to the other rows.
    for (const row of file.rows) if (row.ref && take(refs.get(`${row.ref}|${row.amount}`))) here.add(row);
    for (const row of file.rows) {
      const mark = here.has(row) ? null : markOf({ ...row, back: row.back ? true : undefined }, book.cash);
      if (mark !== null && (take(marks.get(mark)) || (file.own && take(parts.get(mark))))) here.add(row);
    }
    for (const row of file.rows) if (row.others && !here.has(row) && [...row.others, ""].some((what) => take(fromFiles.get(markOf({ ...row, back: row.back ? true : undefined, what }, book.cash))))) here.add(row);
    plan.known += here.size;
    for (const row of file.rows) {
      if (here.has(row)) continue;
      fresh.push({ row, file });
      note({ date: row.date, amount: row.amount, back: row.back ? true : undefined, what: row.what, ref: row.ref });
    }
  }

  const all = (): Category[] => [...book.categories, ...plan.newCategories];
  const find = (name: string | undefined): Category | undefined => { const n = oneLine(name ?? "", NAME_MAX); return n ? findCategory({ ...book, categories: all() }, n) : undefined; };
  const theirs = (row: FileRow): Category | undefined => find(row.category) ?? find(row.wider);
  // The ones they used most come first, as there is only room for so many.
  const wanted = new Map<string, { name: string; times: number }>();
  for (const { row, file } of fresh) {
    const name = oneLine(row.makes ?? row.category, NAME_MAX), key = name.toLowerCase();
    if (!file.makes || !name || theirs(row) || (allow && !allow.has(key))) continue;
    const was = wanted.get(key);
    if (was) was.times++; else wanted.set(key, { name, times: 1 });
  }
  const order = [...wanted.values()], room = Math.max(0, CATEGORIES_MAX - book.categories.length);
  const chosen = order.length > room ? new Set([...order].sort((a, b) => b.times - a.times).slice(0, room)) : new Set(order);
  for (const w of order) if (chosen.has(w)) plan.newCategories.push(newCategory(w.name, all())); else plan.noRoom.push(w.name);

  for (const { row, file } of fresh) {
    const cat = (theirs(row) ?? (file.makes ? find(row.makes) : undefined))?.id ?? (file.own ? OTHER : guessCategory(row.what, learned, book.categories));
    plan.entries.push({ date: row.date, amount: row.amount, what: row.what, cat, ...(row.back ? { back: true as const } : {}), ...(row.note ? { note: row.note } : {}), ...(row.ref ? { ref: row.ref } : {}) });
  }
  return plan;
}

/** Of the entries that one step of an import would add, those that are new over all of it (`fresh`): one that the person moved to another
 *  month looks new to a step that does not see that month. */
export function newOnes<T extends Pick<Entry, "date" | "amount" | "back" | "what">>(step: readonly T[], fresh: readonly T[], cash: Cash): T[] {
  const left = new Map<string, number>();
  for (const e of fresh) { const mark = markOf(e, cash); left.set(mark, (left.get(mark) ?? 0) + 1); }
  return step.filter((e) => { const mark = markOf(e, cash), n = left.get(mark) ?? 0; left.set(mark, n - 1); return n > 0; });
}

/** The months and the ones beside them: rent of the 31st that the person moved to the 1st is still known by its row. */
export const besides = (months: readonly string[]): string[] => [...new Set(months.flatMap((m) => [addMonths(m, -1), m, addMonths(m, 1)]))].sort();

export const monthsOf = (rows: readonly { date: string }[]): string[] => [...new Set(rows.map((r) => monthOf(r.date)))].sort();

// ------------------------------------------------------------------ in words

export const entriesWord = (n: number): string => (n === 1 ? "1 entry" : `${n} entries`);

const REASONS: Record<LeftReason, [one: string, many: string]> = {
  in: ["is money coming in", "are money coming in"],
  date: ["has a date that was not understood", "have a date that was not understood"],
  amount: ["has an amount that was not understood", "have an amount that was not understood"],
  zero: ["has an amount of 0", "have an amount of 0"],
  currency: ["is in another currency", "are in another currency"],
  move: ["is money moved between your own accounts", "are money moved between your own accounts"],
  start: ["is what an account began with", "are what an account began with"],
  excluded: ["was marked as not counted", "were marked as not counted"],
  kind: ["does not say whether it was spent", "do not say whether they were spent"],
  failed: ["did not go through", "did not go through"],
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
