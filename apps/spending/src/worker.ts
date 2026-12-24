// Spending's actions. The one place that writes: the view, the launcher and the Agent all come through here, so they follow
// the same rules. The rules themselves are in the pure modules beside this file; storage is in store.ts.
import { defineWorker, type WorkerCtx } from "@mini/sdk/worker";
import type { LauncherAnswer, WidgetData } from "@mini/types";
import {
  type CurrencyOut, currencyOut, type EntryOut, entryOut, type MonthOut, monthOut, monthScreen, monthWidget, nameOf, previousMonth, savedWords, sayIn,
} from "./answers";
import {
  type Book, type Category, CATEGORIES_MAX, categoryName, type Entry, findCategory, MONTH_MAX, NAME_MAX, newCategory, NOTE_MAX, OTHER, sameName, sum, visible, withCurrency, withNew,
} from "./book";
import { type FileRead, readFile, toCsv } from "./csv";
import { currencyOf, isCurrency } from "./currencies";
import { dayOf, isDay, isMonth, monthOf, monthTitle } from "./days";
import { oneLine, readEntry, WHAT_MAX } from "./entryText";
import { guessCategory, type Learned, learn } from "./guess";
import { addWords, entriesWord, knownWords, leftWords, markOf, monthsOf, planImport } from "./importPlan";
import { type Cash, fromDecimal, MAX_WHOLE, plainMoney, toDecimal } from "./money";
import { matcher } from "./month";
import { change, type Draft, eachMonth, listMonths, look, read, refuse, whereIs } from "./store";

/** One of this app's own actions that takes a change back, for the launcher's Undo (docs/CONTRACT.md, "Undo from the bar"). */
export interface Undo { action: string; input: Record<string, unknown>; title: string }
export interface Saved { entry: EntryOut; message: string; undo: Undo }

export interface EntryFields { amount?: number; what?: string; category?: string; date?: string; moneyBack?: boolean; note?: string }
export interface CategorySetup { id: string; name: string; hidden: boolean; limit: number | null }
export interface SetupOut {
  currency: CurrencyOut & { decided: boolean; keptDecimals: number };
  limit: number | null;
  categories: CategorySetup[];
  months: string[];
  /** The words of recent entries and the category chosen for each, newest first: what a new entry's category is guessed from. */
  learned: Learned;
  lastImport: { id: string; name: string; count: number; at: number } | null;
}
export interface FileInput { text: string; dayFirst?: boolean; spentHasMinus?: boolean }
export interface PreviewOut {
  adds: number;
  message: string;
  alreadyHere: number;
  leftOut: number;
  /** A sentence for each reason rows are left out, and the rows themselves (the first 100). */
  leftReasons: string[];
  leftRows: { line: number; reason: string; text: string }[];
  newCategories: string[];
  sample: EntryOut[];
  dayFirst: boolean;
  /** Set when 03/12 in this file could be either way round: how one date was read. */
  dayExample: { text: string; date: string } | null;
  spentHasMinus: boolean;
  signsMixed: boolean;
}

export type Actions = {
  "spending.add.v1": { input: { text?: string } & EntryFields; output: Saved };
  "spending.month.v1": { input: { month?: string; limit?: number }; output: MonthOut };
  "spending.search.v1": { input: { query: string; limit?: number }; output: { entries: EntryOut[]; count: number; total: number; currency: string; more: number } };
  "spending.update.v1": { input: { id: string } & EntryFields; output: Saved };
  "spending.delete.v1": { input: { id: string }; output: Saved };
  "spending.restore.v1": { input: { id: string }; output: { entry: EntryOut; message: string } };
  "spending.setup.v1": { input: Record<string, never>; output: SetupOut };
  "spending.limit.set.v1": { input: { limit: number | null; category?: string }; output: { limit: number | null; category?: string; message: string } };
  "spending.currency.set.v1": { input: { currency: string }; output: { currency: CurrencyOut } };
  "spending.category.save.v1": { input: { category?: string; name?: string; hidden?: boolean }; output: { category: CategorySetup } };
  "spending.export.v1": { input: { month?: string }; output: { name: string; csv: string; rows: number } };
  "spending.import.preview.v1": { input: FileInput; output: PreviewOut };
  "spending.import.v1": { input: FileInput & { name?: string }; output: { id: string; added: number; alreadyHere: number; leftOut: number; months: string[]; message: string; undo?: Undo } };
  "spending.import.undo.v1": { input: { id: string }; output: { removed: number; message: string } };
  "spending.launcher.month.v1": { input: Record<string, never>; output: LauncherAnswer };
  "spending.widget.month.v1": { input: Record<string, never>; output: WidgetData };
};

const DAY_HELP = "date must be a real day written like 2026-12-03.";
/** Months of entries the category guess looks back on. */
const LEARN_MONTHS = 6;
const SEARCH_LIMIT = 50;
const MONTH_LIMIT = 50;
const LIST_MAX = MONTH_MAX;
const LEFT_ROWS = 100;
/** Entries one step of an import writes together: with what is there already, well under storage's 4 MB for a step. */
const IMPORT_STEP = 6000;

const today = (): string => dayOf(new Date());
const newId = (kind: string): string => `${kind}_${crypto.randomUUID().replaceAll("-", "").slice(0, 14)}`;
const howMany = (v: unknown, usual: number): number => (typeof v === "number" && Number.isFinite(v) ? Math.min(LIST_MAX, Math.max(1, Math.floor(v))) : usual);

function needId(v: unknown): string {
  if (typeof v !== "string" || !v.trim()) throw refuse("id is needed: spending.search.v1 and spending.month.v1 give each entry's id.");
  return v.trim();
}

function amountOf(v: unknown, cash: Cash): number {
  const { name, digits } = currencyOf(cash.code);
  if (typeof v !== "number" || !Number.isFinite(v) || v <= 0) throw refuse("amount must be a number above 0, like 12.5. For a refund, keep it above 0 and set moneyBack.");
  if (v >= MAX_WHOLE) throw refuse("That amount is too large to keep. Give one below 10 billion.");
  // An amount kept in a currency with more decimals may still have them, so it can be saved again unchanged.
  const minor = fromDecimal(v, cash) ?? (Math.abs(v * 10 ** cash.scale - Math.round(v * 10 ** cash.scale)) < 1e-4 ? Math.round(v * 10 ** cash.scale) : null);
  if (minor === null) throw refuse(`amount has more decimals than ${name} have (${digits}).`);
  if (minor <= 0) throw refuse("amount must be a number above 0, like 12.5.");
  return minor;
}

function textOf(v: unknown, field: string, max: number): string {
  if (typeof v !== "string") throw refuse(`${field} must be text.`);
  const t = oneLine(v, max + 1);
  if (t.length > max) throw refuse(`${field} can be up to ${max} characters.`);
  return t;
}

/** An entry's category by name. Its present one may be hidden; a new one may not. */
function categoryOf(v: unknown, book: Book, present?: string): string {
  const found = typeof v === "string" ? findCategory(book, v) : undefined;
  if (found && (!found.hidden || found.id === present)) return found.id;
  throw refuse(`There is no category “${String(v)}”. Use one of these: ${visible(book).map((c) => c.name).join(", ")}.`);
}

async function learned(ctx: WorkerCtx, months?: readonly string[]): Promise<Learned> {
  const recent = (months ?? await listMonths(ctx)).slice(0, LEARN_MONTHS);
  return learn([...(await read(ctx, recent)).months.values()].flat());
}

/** The fields of an entry, checked, over what it was before. */
function applyFields(e: Entry, input: EntryFields, book: Book): Entry {
  const next: Entry = { ...e };
  if (input.amount !== undefined) next.amount = amountOf(input.amount, book.cash);
  if (input.what !== undefined) next.what = textOf(input.what, "what", WHAT_MAX);
  if (input.category !== undefined) next.cat = categoryOf(input.category, book, e.cat);
  if (input.date !== undefined) {
    if (!isDay(input.date)) throw refuse(DAY_HELP);
    next.date = input.date;
  }
  if (input.moneyBack !== undefined) { if (input.moneyBack === true) next.back = true; else delete next.back; }
  if (input.note !== undefined) { const note = textOf(input.note, "note", NOTE_MAX); if (note) next.note = note; else delete next.note; }
  return next;
}

const saying = (verb: string, e: EntryOut, minor: number, book: Book): string => savedWords(verb, e, today(), plainMoney(minor, book.cash));

/** Finds the entry, changes it, and answers with what `work` makes of it. */
async function onEntry<T>(ctx: WorkerCtx, id: string, more: readonly string[], work: (d: Draft, e: Entry) => T): Promise<T> {
  const month = await whereIs(ctx, id);
  if (!month) throw refuse("That entry is not here any more.", "not_found");
  return change(ctx, [month, ...more], (d) => {
    const e = d.find(id);
    if (!e) throw refuse("That entry is not here any more.", "not_found");
    return work(d, e);
  });
}

function fileOf(input: FileInput | undefined, cash: Cash): FileRead {
  if (typeof input?.text !== "string") throw refuse("text must be the content of a CSV file.");
  const file = readFile(input.text, cash, { ...(input.dayFirst === undefined ? {} : { dayFirst: input.dayFirst === true }), ...(input.spentHasMinus === undefined ? {} : { spentHasMinus: input.spentHasMinus === true }) });
  if ("help" in file) throw refuse(file.help);
  return file;
}

const categorySetup = (c: Category, cash: Cash): CategorySetup => ({ id: c.id, name: c.name, hidden: !!c.hidden, limit: c.limit ? toDecimal(c.limit, cash) : null });

export default defineWorker<Actions>({
  async "spending.add.v1"(input, ctx) {
    const { book } = await read(ctx);
    if (input?.text !== undefined && typeof input.text !== "string") throw refuse("text must be text, like “12.50 lunch”.");
    const typed = input?.text === undefined ? null : readEntry(input.text, book.cash, today());
    if (typed && !typed.ok) throw refuse(typed.help);
    if (!typed && input?.amount === undefined) throw refuse("Give text like “12.50 lunch”, or an amount.");
    const what = input.what === undefined ? typed?.what ?? "" : textOf(input.what, "what", WHAT_MAX);
    const fromWords = input.category === undefined ? guessCategory(what, await learned(ctx), book.categories) : undefined;
    const start: Entry = { id: newId("e"), date: typed?.date ?? today(), amount: typed?.minor ?? 0, what, cat: fromWords ?? OTHER, at: Date.now() };
    const month = monthOf(input.date !== undefined && isDay(input.date) ? input.date : start.date);
    return change(ctx, [month], (d) => {
      const e = applyFields(start, input, d.book);
      d.put(e);
      const entry = entryOut(e, d.book);
      return { entry, message: saying("Added", entry, e.amount, d.book), undo: { action: "spending.delete.v1", input: { id: e.id }, title: `Take back ${nameOf(entry)}` } };
    });
  },

  async "spending.month.v1"(input, ctx) {
    const now = today(), month = input?.month ?? monthOf(now);
    if (!isMonth(month)) throw refuse("month must be written like 2026-12.");
    const { book, months } = await read(ctx, [month, previousMonth(month)]);
    return monthOut(month, months.get(month) ?? [], months.get(previousMonth(month)) ?? [], book, now, howMany(input?.limit, MONTH_LIMIT));
  },

  async "spending.search.v1"(input, ctx) {
    const query = textOf(input?.query, "query", 200), limit = howMany(input?.limit, SEARCH_LIMIT);
    if (!query) throw refuse("query needs a word to look for, like coffee.");
    const { book } = await read(ctx), fits = matcher(query, book);
    const found: Entry[] = [];
    let count = 0, total = 0;
    await eachMonth(ctx, (_month, entries) => {
      const hits = entries.filter(fits);
      count += hits.length;
      total += sum(hits);
      found.push(...hits.slice(0, Math.max(0, limit - found.length)));
    });
    return { entries: found.map((e) => entryOut(e, book)), count, total: toDecimal(total, book.cash), currency: book.cash.code, more: count - found.length };
  },

  async "spending.update.v1"(input, ctx) {
    const id = needId(input?.id);
    const move = input.date !== undefined && isDay(input.date) ? [monthOf(input.date)] : [];
    return onEntry(ctx, id, move, (d, was) => {
      const e = applyFields(was, input, d.book);
      // An imported entry that was edited is the person's own: undoing the import leaves it. What its row said is kept, so the
      // same file does not bring it in again.
      if (was.from) { delete e.from; e.src = was.src ?? markOf(was, d.book.cash); }
      d.take(was);
      d.put(e);
      const before = entryOut(was, d.book), entry = entryOut(e, d.book);
      const back: EntryFields = { amount: before.amount, what: before.what, category: before.category, date: before.date, moneyBack: before.moneyBack, note: before.note ?? "" };
      return { entry, message: saying("Saved", entry, e.amount, d.book), undo: { action: "spending.update.v1", input: { id, ...back }, title: `Put ${nameOf(before)} back as it was` } };
    });
  },

  async "spending.delete.v1"(input, ctx) {
    const id = needId(input?.id);
    return onEntry(ctx, id, [], (d, e) => {
      d.take(e);
      d.bin(e);
      const entry = entryOut(e, d.book);
      return { entry, message: saying("Deleted", entry, e.amount, d.book), undo: { action: "spending.restore.v1", input: { id }, title: `Bring back ${nameOf(entry)}` } };
    });
  },

  async "spending.restore.v1"(input, ctx) {
    const id = needId(input?.id);
    const months = await look(ctx, (d) => d.trash.filter((t) => t.entry.id === id).map((t) => monthOf(t.entry.date)));
    const gone = refuse("That entry can no longer be brought back.", "not_found");
    if (!months.length) throw gone;
    return change(ctx, months, (d) => {
      const e = d.fromTrash(id);
      if (!e) throw gone;
      d.put(e);
      const entry = entryOut(e, d.book);
      return { entry, message: saying("Brought back", entry, e.amount, d.book) };
    });
  },

  async "spending.setup.v1"(_input, ctx) {
    const months = await listMonths(ctx);
    const [{ book }, words, last] = await Promise.all([read(ctx), learned(ctx, months), look(ctx, (d) => d.imports[0] ?? null)]);
    return {
      currency: { ...currencyOut(book), decided: book.decided, keptDecimals: book.cash.scale }, limit: book.limit === null ? null : toDecimal(book.limit, book.cash),
      categories: book.categories.map((c) => categorySetup(c, book.cash)), months, learned: words,
      lastImport: last && { id: last.id, name: last.name, count: last.count, at: last.at },
    };
  },

  async "spending.limit.set.v1"(input, ctx) {
    if (input?.limit === undefined) throw refuse("limit must be a number above 0, or null to have no limit.");
    return change(ctx, [], (d) => {
      const limit = input.limit === null ? null : amountOf(input.limit, d.book.cash);
      const say = limit === null ? "No limit" : `A limit of ${plainMoney(limit, d.book.cash)} a month`;
      if (input.category === undefined) {
        d.book = { ...d.book, limit };
        return { limit: input.limit, message: `${say}.` };
      }
      const cat = categoryOf(input.category, d.book);
      d.book = { ...d.book, categories: d.book.categories.map((c) => { if (c.id !== cat) return c; const { limit: _was, ...rest } = c; return limit === null ? rest : { ...rest, limit }; }) };
      const category = categoryName(d.book, cat);
      return { limit: input.limit, category, message: `${say} for ${category}.` };
    });
  },

  async "spending.currency.set.v1"(input, ctx) {
    const code = typeof input?.currency === "string" ? input.currency.trim().toUpperCase() : "";
    if (!isCurrency(code)) throw refuse("currency must be a three-letter code in use today, like INR, EUR or USD.");
    return change(ctx, [], (d) => { d.book = withCurrency(d.book, code); return { currency: currencyOut(d.book) }; });
  },

  async "spending.category.save.v1"(input, ctx) {
    const name = input?.name === undefined ? undefined : textOf(input.name, "name", NAME_MAX);
    if (name === "") throw refuse("Give the category a name.");
    return change(ctx, [], (d) => {
      const was = input?.category === undefined ? undefined : findCategory(d.book, input.category);
      if (input?.category !== undefined && !was) throw refuse(`There is no category “${input.category}”.`, "not_found");
      const taken = name === undefined ? undefined : d.book.categories.find((c) => c.id !== was?.id && sameName(c.name, name));
      if (taken) throw refuse(taken.hidden ? `“${taken.name}” is there already, but hidden. Show it instead.` : `“${taken.name}” is there already.`, "conflict");
      if (!was && name === undefined) throw refuse("Give the new category a name.");
      if (was?.id === OTHER && input?.hidden) throw refuse(`“${was.name}” cannot be hidden: it takes what fits nowhere else.`);
      if (!was && d.book.categories.length >= CATEGORIES_MAX) throw refuse(`There can be up to ${CATEGORIES_MAX} categories. Rename one that is not used.`, "conflict");
      const next: Category = { ...(was ?? newCategory(name ?? "", d.book.categories)), ...(name === undefined ? {} : { name }) };
      if (input?.hidden === true) next.hidden = true;
      if (input?.hidden === false) delete next.hidden;
      d.book = { ...d.book, categories: was ? d.book.categories.map((c) => (c.id === was.id ? next : c)) : withNew(d.book.categories, [next]) };
      return { category: categorySetup(next, d.book.cash) };
    });
  },

  async "spending.export.v1"(input, ctx) {
    if (input?.month !== undefined && !isMonth(input.month)) throw refuse("month must be written like 2026-12. Leave it out for everything.");
    const { book, months } = await read(ctx, input?.month === undefined ? [] : [input.month]);
    const entries = [...(months.get(input?.month ?? "") ?? [])];
    if (input?.month === undefined) await eachMonth(ctx, (_m, list) => { entries.push(...list); });
    return { name: input?.month === undefined ? "spending.csv" : `spending-${input.month}.csv`, csv: toCsv(entries, book), rows: entries.length };
  },

  async "spending.import.preview.v1"(input, ctx) {
    const { book } = await read(ctx);
    const file = fileOf(input, book.cash);
    const [{ months }, words] = await Promise.all([read(ctx, monthsOf(file.rows)), learned(ctx)]);
    const plan = planImport(file, [...months.values()].flat(), book, words);
    const shown: Book = { ...book, categories: withNew(book.categories, plan.newCategories) };
    return {
      adds: plan.entries.length, message: addWords(plan, today(), sayIn(book)), alreadyHere: plan.known, leftOut: file.left.length,
      leftReasons: leftWords(file.left), leftRows: file.left.slice(0, LEFT_ROWS).map((l) => ({ ...l, reason: leftWords([l])[0]?.slice(6) ?? "" })),
      newCategories: plan.newCategories.map((c) => c.name), sample: plan.entries.slice(0, 5).map((e) => entryOut({ ...e, id: "", at: 0 }, shown)),
      dayFirst: file.dayFirst, dayExample: file.dayFirstUnclear, spentHasMinus: file.spentHasMinus, signsMixed: file.signsMixed,
    };
  },

  async "spending.import.v1"(input, ctx) {
    const { book } = await read(ctx);
    const file = fileOf(input, book.cash);
    const months = monthsOf(file.rows), words = await learned(ctx);
    const { months: kept } = await read(ctx, months);
    const sizes = months.map((m) => ({ month: m, rows: file.rows.filter((r) => monthOf(r.date) === m).length, kept: kept.get(m)?.length ?? 0 }));
    const full = sizes.find((s) => planImport({ ...file, rows: file.rows.filter((r) => monthOf(r.date) === s.month) }, kept.get(s.month) ?? [], book, words).entries.length + s.kept > MONTH_MAX);
    if (full) throw refuse(`${monthTitle(full.month)} would have more than ${MONTH_MAX} entries, the most a month holds. Nothing was added.`, "conflict");

    const id = newId("i"), at = Date.now(), name = oneLine(typeof input.name === "string" ? input.name : "", 120) || "a file";
    let added = 0, alreadyHere = 0;
    const touched: string[] = [];
    while (sizes.length) {
      const step = [sizes.shift()].flatMap((s) => (s ? [s] : []));
      let size = step.reduce((n, s) => n + s.rows + 2 * s.kept, 0);
      while (sizes[0] && size + sizes[0].rows + 2 * sizes[0].kept <= IMPORT_STEP) { size += sizes[0].rows + 2 * sizes[0].kept; step.push(...sizes.splice(0, 1)); }
      const part = step.map((s) => s.month), rows = file.rows.filter((r) => part.includes(monthOf(r.date)));
      const before = { added, months: touched };
      // Planned again on what is there at the moment of writing, so an entry added meanwhile is not doubled.
      const done = await change(ctx, part, (d) => {
        const plan = planImport({ ...file, rows }, [...d.months.values()].flat(), d.book, words);
        if (plan.newCategories.length) d.book = { ...d.book, categories: withNew(d.book.categories, plan.newCategories) };
        // The rows' order in the file is kept inside a day.
        plan.entries.forEach((e, i) => { d.put({ ...e, id: newId("e"), at: at + i / 1000, from: id }); });
        const total = before.added + plan.entries.length;
        if (total) d.imported({ id, name, at, count: total, months: [...before.months, ...monthsOf(plan.entries)] });
        return { added: plan.entries.length, known: plan.known, months: monthsOf(plan.entries) };
      });
      added += done.added;
      alreadyHere += done.known;
      touched.push(...done.months);
    }
    const message = [added ? `Added ${entriesWord(added)} from ${name}.` : "Nothing was added.", knownWords(alreadyHere)].filter(Boolean).join(" ");
    return { id, added, alreadyHere, leftOut: file.left.length, months: touched, message, ...(added ? { undo: { action: "spending.import.undo.v1", input: { id }, title: `Take back the ${entriesWord(added)} from ${name}`.slice(0, 80) } } : {}) };
  },

  async "spending.import.undo.v1"(input, ctx) {
    const id = needId(input?.id);
    const file = await look(ctx, (d) => d.imports.find((f) => f.id === id));
    if (!file) throw refuse("That import can no longer be taken back.", "not_found");
    let removed = 0;
    for (let i = 0; i < file.months.length; i += 6) {
      const months = file.months.slice(i, i + 6), last = i + 6 >= file.months.length;
      removed += await change(ctx, months, (d) => {
        const gone = [...d.months.values()].flat().filter((e) => e.from === id);
        for (const e of gone) d.take(e);
        if (last) d.imports = d.imports.filter((f) => f.id !== id);
        return gone.length;
      });
    }
    const stayed = file.count - removed;
    return { removed, message: `Took back ${entriesWord(removed)} from ${file.name}.${stayed > 0 ? ` ${stayed === 1 ? "1 you changed or deleted since was" : `${stayed} you changed or deleted since were`} left as ${stayed === 1 ? "it is" : "they are"}.` : ""}` };
  },

  async "spending.launcher.month.v1"(_input, ctx) {
    const now = today(), month = monthOf(now);
    const { book, months } = await read(ctx, [month]);
    return monthScreen(months.get(month) ?? [], book, now);
  },

  async "spending.widget.month.v1"(_input, ctx) {
    const now = today(), month = monthOf(now);
    const { book, months } = await read(ctx, [month]);
    return monthWidget(months.get(month) ?? [], book, now);
  },
});
