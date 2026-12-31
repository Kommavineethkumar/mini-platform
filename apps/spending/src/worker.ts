// Spending's actions. The one place that writes: the view, the launcher and the Agent all come through here, so they follow
// the same rules. The rules themselves are in the pure modules beside this file; storage is in store.ts.
import { type LinkedItem, linkedItems, mineKey, parseLinkedAsk, whoAsksLinked } from "@mini/sdk/linked";
import { defineWorker, type WorkerCtx } from "@mini/sdk/worker";
import { isStill, leftAs } from "@mini/sdk/undo";
import type { LauncherAnswer, WidgetData } from "@mini/types";
import {
  type CurrencyOut, currencyOut, type EntryOut, entryOut, type MonthOut, monthOut, findScreen, monthScreen, monthWidget, nameOf, previousMonth, savedWords, sayIn,
} from "./answers";
import {
  type Book, type Category, CATEGORIES_MAX, categoryName, type Entry, findCategory, MONTH_MAX, NAME_MAX, newCategory, NOTE_MAX, OTHER, sameName, sum, withCurrency, withNew,
} from "./book";
import { bringBack, copyFile, type CopyOut, deleteCopy, listCopies } from "./copies";
import { FILE_MAX, type FileChoices, type FileRead, readFile, ROWS_MAX, csvOf, csvRows, toCsv } from "./csv";
import { currencyOf, isCurrency } from "@mini/types/currencies";
import { dayOf, dayTitle, isDay, isMonth, monthOf, monthTitle } from "./days";
import { type BudgetsOut, budgets, carriedFor, crossed } from "./budgetsOut";
import { oneLine, readEntry, WHAT_MAX } from "./entryText";
import { amountOf, categoryOf, needId, newId, textOf } from "./fields";
import { chosenBefore, guessCategory, type Learned, learn } from "./guess";
import { addWords, besides, entriesWord, knownWords, leftWords, markOf, monthsOf, newOnes, planImport } from "./importPlan";
import { type Cash, plainMoney, toDecimal } from "./money";
import { matcher } from "./month";
import { overview, type OverviewOut } from "./overview";
import { daysOfYear, type DaysOut, type Find, insights, type InsightsIn, type InsightsOut, settleFinding } from "./insightsWorker";
import { shopKey } from "./insights";
import { planIn, setPlan } from "./plans";
import { asWholes, intact } from "./split";
import { FILE_BYTES, IMPORT_STEP, PART_BYTES } from "./limits";
import { bytesOf } from "./parts";
import { addIncome, cameIn, deleteIncome, fitsIncome, importIncome, type IncomeFields, type IncomeMonths, incomeMonths, type IncomeOut, incomeOut, type IncomeSaved, incomeSetup, listIncome, planIncome, readIncome, restoreIncome, takeBackIncome, updateIncome } from "./income";
import { change, type Draft, eachMonth, listMonths, look, lookFor, read, refuse } from "./store";
import { changeAll, deleteMany, idsOf, joinParts, largeWith, MONTHS_MAX, type PartIn, restoreMany, SOME_MAX, splitEntry, whyOf } from "./tidy";

/** One of this app's own actions that takes a change back, for the launcher's Undo (docs/CONTRACT.md, "Undo from the bar"). */
export interface Undo { action: string; input: Record<string, unknown>; title: string }
export interface Saved { entry: EntryOut; message: string; undo: Undo }

/** `already`: another app wrote it here before with the same key, so nothing was added and there is nothing to take back. */
export interface Added extends Omit<Saved, "undo"> { undo?: Undo; already?: true; /** What it did to a budget, when that is nearly used, used up or over now. It is in `message` too. */ budget?: string }
/** An entry as the app that wrote it sees it. `changed`: the person made it their own since. */
export interface LinkedOut { key: string; id: string; date: string; amount: number; what: string; changed: boolean }
/** changed and removed: done; kept: the person changed the entry since, so it stays as they left it; gone: it is not here any more. */
export type LinkedResult = "changed" | "removed" | "kept" | "gone";

export interface EntryFields { amount?: number; what?: string; category?: string; date?: string; moneyBack?: boolean; note?: string }
export interface CategorySetup { id: string; name: string; hidden: boolean; limit: number | null; /** What is left of its budget moves into the next month. */ carryOver?: true }
export interface SetupOut {
  currency: CurrencyOut & { decided: boolean; keptDecimals: number };
  limit: number | null;
  categories: CategorySetup[];
  months: string[];
  /** The words of recent entries and the category chosen for each, newest first: what a new entry's category is guessed from. */
  learned: Learned;
  lastImport: { id: string; name: string; count: number; at: number } | null;
  /** Where money that came in is written down, newest month first, and the words of the latest. Left out while there is none. */
  moneyIn?: { months: string[]; words: string[] };
}
export interface FileInput { text: string; name?: string; dayFirst?: boolean; spentHasMinus?: boolean; theirCategories?: boolean }
/** `moneyIn`: whether rows of money that came in are added too, apart from the entries. Left out: for a file that Spending made, and where some is written down already. */
/** One file, or several at once in `files`. */
export type FilesInput = (FileInput | { files: FileInput[] }) & { moneyIn?: boolean };
/** What one of the files is, and how it was read where it could be read in two ways. */
export interface FileOut {
  name: string;
  /** The app it came from, like YNAB, when that is known. */
  from?: string;
  rows: number;
  dayFirst: boolean;
  dayExample: { text: string; date: string } | null;
  spentHasMinus: boolean;
  signsMixed: boolean;
}
export interface PreviewOut {
  adds: number;
  message: string;
  alreadyHere: number;
  leftOut: number;
  /** A sentence for each reason rows are left out, and the rows themselves (the first 100). */
  leftReasons: string[];
  leftRows: { line: number; reason: string; text: string; /** Which file, when there are several. */ file?: string }[];
  newCategories: string[];
  /** Categories of another app that find no room here. */
  noRoom: string[];
  /** Whether a file has categories of its own that are not here, so the person can choose to leave them behind. */
  hasTheirCategories: boolean;
  sample: EntryOut[];
  /** How the first file was read. `files` says it for each. */
  dayFirst: boolean;
  dayExample: { text: string; date: string } | null;
  spentHasMinus: boolean;
  signsMixed: boolean;
  files: FileOut[];
  /** Rows of money that came in, only where a file has some: how many are not here yet, what they add up to, and whether they are added. */
  moneyIn?: { adds: number; total: number; alreadyHere: number; taken: boolean };
}

export type Actions = {
  "spending.add.v1": { input: { text?: string; key?: string; currency?: string } & EntryFields; output: Added };
  "spending.month.v1": { input: { month?: string; limit?: number }; output: MonthOut };
  "spending.budgets.v1": { input: { month?: string }; output: BudgetsOut };
  "spending.overview.v1": { input: { month?: string }; output: OverviewOut };
  "spending.insights.v1": { input: InsightsIn; output: InsightsOut };
  "spending.days.v1": { input: { year?: number }; output: DaysOut };
  "spending.insights.settle.v1": { input: { key: string; settled?: boolean }; output: { message: string; /** Left out where nothing changed. */ undo?: Undo } };
  "spending.search.v1": { input: Find & { limit?: number }; output: { entries: EntryOut[]; count: number; total: number; currency: string; more: number; /** What came in with those words, only where there is some. */ moneyIn?: { entries: IncomeOut[]; count: number; total: number } } };
  "spending.update.v1": { input: { id: string; expected?: Record<string, unknown> } & EntryFields; output: Omit<Saved, "undo"> & { /** Null when nothing changed. */ undo: Undo | null } };
  "spending.split.v1": { input: { id: string; parts: PartIn[] }; output: { entries: EntryOut[]; message: string; undo: Undo } };
  "spending.split.undo.v1": { input: { id: string; expected?: Record<string, unknown> }; output: Saved };
  "spending.categories.set.v1": { input: { entries: { id: string; category: string }[]; onlyFrom?: string }; output: { changed: number; message: string; /** Why only some of them moved. */ stopped?: string; undo?: Undo } };
  "spending.delete.v1": { input: { id: string }; output: Saved };
  "spending.delete.many.v1": { input: { ids: string[] }; output: { deleted: number; total: number; currency: string; message: string; /** Why only some of them went. */ stopped?: string; undo: Undo } };
  "spending.restore.v1": { input: { id?: string; together?: string }; output: { entry: EntryOut; message: string; /** How many came back, where several were deleted together. */ restored?: number; /** Left out where the entry was in Spending already. */ undo?: Undo } };
  "spending.income.add.v1": { input: { text?: string } & IncomeFields; output: IncomeSaved };
  "spending.income.list.v1": { input: { month?: string; year?: number; limit?: number }; output: IncomeMonths };
  "spending.income.update.v1": { input: { id: string; expected?: Record<string, unknown> } & IncomeFields; output: Omit<IncomeSaved, "undo"> & { undo: Undo | null } };
  "spending.income.delete.v1": { input: { id: string }; output: IncomeSaved };
  "spending.income.restore.v1": { input: { id: string }; output: Omit<IncomeSaved, "undo"> & { undo?: Undo } };
  "spending.linked.v1": { input: { prefix?: string }; output: { currency: string; entries: LinkedOut[] } };
  "spending.linked.update.v1": { input: { key: string; currency?: string; amount?: number; what?: string; date?: string; remove?: boolean }; output: { result: LinkedResult } };
  "spending.setup.v1": { input: Record<string, never>; output: SetupOut };
  "spending.limit.set.v1": { input: { limit?: number | null; category?: string; carryOver?: boolean; expected?: Record<string, unknown> }; output: { limit: number | null; category?: string; carryOver?: boolean; message: string; undo: Undo } };
  "spending.currency.set.v1": { input: { currency: string; expected?: Record<string, unknown> }; output: { currency: CurrencyOut; undo: Undo | null } };
  "spending.category.save.v1": { input: { category?: string; name?: string; hidden?: boolean; expected?: Record<string, unknown> }; output: { category: CategorySetup; undo: Undo | null } };
  "spending.export.v1": { input: { month?: string; ids?: string[] }; output: { name: string; csv: string; rows: number } };
  "spending.import.preview.v1": { input: FilesInput; output: PreviewOut };
  "spending.import.v1": { input: FilesInput; output: { id: string; added: number; alreadyHere: number; leftOut: number; months: string[]; message: string; undo?: Undo; /** How many payments that came in were added. */ moneyIn?: number } };
  "spending.import.undo.v1": { input: { id: string }; output: { removed: number; message: string } };
  "spending.linked.items.v1": { input: { keys?: string[]; query?: string; limit?: number }; output: { items: LinkedItem[] } };
  "spending.copy.list.v1": { input: Record<string, never>; output: { copies: CopyOut[] } };
  "spending.copy.restore.v1": { input: { id: string }; output: { added: number; message: string } };
  "spending.copy.file.v1": { input: { id: string }; output: { name: string; text: string } };
  "spending.copy.delete.v1": { input: { id: string }; output: { message: string } };
  "spending.launcher.month.v1": { input: Record<string, never>; output: LauncherAnswer };
  "spending.launcher.find.v1": { input: { query?: string }; output: LauncherAnswer };
  "spending.widget.month.v1": { input: Record<string, never>; output: WidgetData };
};

const DAY_HELP = "date must be a real day written like 2026-12-03.";
/** Months of entries the category guess looks back on. */
const LEARN_MONTHS = 6;
const SEARCH_LIMIT = 50;
const MONTH_LIMIT = 50;
const LIST_MAX = MONTH_MAX;
const LEFT_ROWS = 100;
/** What an entry says beside the words of its row, about. */
const ROW_MORE = 200;

const today = (): string => dayOf(new Date());
const howMany = (v: unknown, usual: number): number => (typeof v === "number" && Number.isFinite(v) ? Math.min(LIST_MAX, Math.max(1, Math.floor(v))) : usual);

async function learned(ctx: WorkerCtx, months?: readonly string[]): Promise<Learned> {
  const recent = (months ?? await listMonths(ctx)).slice(0, LEARN_MONTHS);
  return learn([...(await read(ctx, recent)).months.values()].flat());
}

/** The fields of an entry, checked, over what it is. `before`: it was written before, so a hidden category is no reason to refuse. */
function applyFields(e: Entry, input: EntryFields, book: Book, before = false): Entry {
  const next: Entry = { ...e };
  if (input.amount !== undefined) next.amount = amountOf(input.amount, book.cash);
  if (input.what !== undefined) next.what = textOf(input.what, "what", WHAT_MAX);
  if (input.category !== undefined) next.cat = categoryOf(input.category, book, before);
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
  const fits = (e: Entry): boolean => e.id === id, found = await lookFor(ctx, fits);
  if (!found) throw refuse("That entry is not here any more.", "not_found");
  return change(ctx, [monthOf(found.date), ...more], (d) => {
    const e = d.find(fits);
    if (!e) throw refuse("That entry is not here any more.", "not_found");
    return work(d, e);
  });
}

const KEY_MAX = 120;
/** The app that calls, and its name for an entry. */
function linkOf(ctx: WorkerCtx, key: unknown): { app: string; key: string } {
  if (ctx.actor.kind !== "app") throw refuse("Only an app that writes entries here for the person gives a key. Leave it out.", "forbidden");
  if (typeof key !== "string" || !key || key.length > KEY_MAX) throw refuse(`key is the app's own name for the entry, up to ${KEY_MAX} characters.`);
  return { app: ctx.actor.appId, key };
}
const isLink = (by: { app: string; key: string }) => (e: Entry): boolean => e.by?.app === by.app && e.by.key === by.key;
/** Whether the person changed the day, the amount or the words since the app wrote them. A new category or note is no reason to leave it alone. */
const isTheirs = (e: Entry, cash: Cash): boolean => e.by !== undefined && markOf(e, cash) !== e.by.mark;
/** An amount in another currency is refused: the numbers would be added up as if they were the same. */
function sameCurrency(given: unknown, book: Book): void {
  if (given !== undefined && given !== book.cash.code) throw refuse(`Amounts in Spending are in ${currencyOf(book.cash.code).name}, so one in another currency cannot be added.`, "conflict");
}

const FILES_MAX = 24;
interface Given { name: string; read: FileRead }

/** Reads what the window sent, one file or several. One that cannot be read stops all of them, by its name. */
function filesOf(input: FilesInput | undefined, cash: Cash): Given[] {
  const list: unknown = input && "files" in input ? input.files : [input];
  if (!Array.isArray(list) || !list.length) throw refuse("files must be a list of files, each with its text.");
  if (list.length > FILES_MAX) throw refuse(`Up to ${FILES_MAX} files can be imported at once.`);
  const some = list as (Partial<FileInput> | null | undefined)[];
  let size = 0, rows = 0;
  const given = some.map((f, i): Given & { again: (dayFirst: boolean) => FileRead } => {
    if (typeof f?.text !== "string") throw refuse("text must be the content of the file.");
    size += f.text.length;
    if (some.length > 1 && size > FILE_MAX + 1_000_000) throw refuse("These files are too large to read together. Import them a few at a time.");
    const name = oneLine(typeof f.name === "string" ? f.name.slice(0, 1000) : "", 120) || (some.length > 1 ? `File ${i + 1}` : "a file");
    const choice = (key: "dayFirst" | "spentHasMinus" | "theirCategories"): Partial<Record<typeof key, boolean>> => (f[key] === undefined ? {} : { [key]: f[key] === true });
    const text = f.text, open = (more: FileChoices): FileRead => {
      const read = readFile(text, cash, { ...more, ...choice("dayFirst"), ...choice("spentHasMinus"), ...choice("theirCategories") });
      if ("help" in read) throw refuse(some.length > 1 ? `${name}: ${read.help}` : read.help);
      return read;
    }, read = open({});
    rows += read.rows.length;
    if (rows > 2 * ROWS_MAX) throw refuse(`These files have more than ${2 * ROWS_MAX} rows together. Import them a few at a time.`);
    return { name, read, again: (dayFirst) => open({ dayFirst }) };
  });
  // Months of one account often come as a file each, and only some of them have a day above 12 to go by: those speak for the rest.
  const told = new Set(given.filter((g) => g.read.daySettled).map((g) => g.read.dayFirst)), [dayFirst] = told;
  return given.map(({ name, read, again }) => ({ name, read: told.size === 1 && dayFirst !== undefined && read.dayFirstUnclear ? again(dayFirst) : read }));
}
/** What came in, by the files, and whether it is added too. Null where they have none. */
async function incomeOf(ctx: WorkerCtx, input: FilesInput, files: readonly FileRead[], book: Book): Promise<{ taken: boolean; months: string[]; kept: Map<string, Entry[]>; plan: ReturnType<typeof planIncome> } | null> {
  if (input.moneyIn !== undefined && typeof input.moneyIn !== "boolean") throw refuse("moneyIn must be true or false.");
  const rows = files.flatMap((f) => f.came);
  if (!rows.length) return null;
  const months = monthsOf(rows), kept = await readIncome(ctx, besides(months), book.cash);
  return { taken: input.moneyIn ?? (files.some((f) => f.own) || (await incomeMonths(ctx)).length > 0), months, kept, plan: planIncome(files, [...kept.values()].flat(), book) };
}
/** The rows left out: those of money that came in are not, when that is added. */
const leftOf = (files: readonly Given[], taken = false): (FileRead["left"][number] & { file: string })[] => files.flatMap((f) => f.read.left.filter((l) => !(taken && l.reason === "in")).map((l) => ({ ...l, file: f.name })));
const allRows = (files: readonly Given[]): FileRead["rows"] => files.flatMap((f) => f.read.rows);
const onDays = (files: readonly Given[], days: ReadonlySet<string>): FileRead[] => files.map(({ read: f }) => ({ ...f, rows: f.rows.filter((r) => days.has(r.date)) }));

/** The days each step of an import writes: as many as storage takes in one go, with what is in their months already. A day stays whole, as equal rows are told apart within it. */
function importSteps(rows: FileRead["rows"], kept: ReadonlyMap<string, readonly Entry[]>): string[][] {
  const sizes = new Map<string, number>(), steps: string[][] = [];
  for (const r of rows) sizes.set(r.date, (sizes.get(r.date) ?? 0) + bytesOf(r.what) + bytesOf(r.note) + ROW_MORE);
  // A month is sent as it was and as it is now: at most the value that is filled up, both ways, and its first one.
  const held = new Map([...kept].map(([m, entries]) => [m, bytesOf(entries)])), sent = (m: string): number => Math.min(2 * (held.get(m) ?? 0), 3 * PART_BYTES);
  let step: string[] = [], months = new Set<string>(), size = 0;
  for (const [day, of] of [...sizes].sort(([a], [b]) => (a < b ? -1 : 1))) {
    const m = monthOf(day);
    if (step.length && (size + of + (months.has(m) ? 0 : sent(m)) > IMPORT_STEP || months.size >= MONTHS_MAX)) { steps.push(step); step = []; months = new Set(); size = 0; }
    size += of + (months.has(m) ? 0 : sent(m));
    held.set(m, (held.get(m) ?? 0) + of);
    months.add(m);
    step.push(day);
  }
  return step.length ? [...steps, step] : steps;
}

const categorySetup = (c: Category, cash: Cash): CategorySetup => ({ id: c.id, name: c.name, hidden: !!c.hidden, limit: c.limit ? toDecimal(c.limit, cash) : null, ...(c.carry ? { carryOver: true as const } : {}) });

export default defineWorker<Actions>({
  async "spending.add.v1"(input, ctx) {
    const { book } = await read(ctx);
    if (input?.text !== undefined && typeof input.text !== "string") throw refuse("text must be text, like “12.50 lunch”.");
    const typed = input?.text === undefined ? null : readEntry(input.text, book.cash, today());
    if (typed && !typed.ok) throw refuse(typed.help);
    if (!typed && input?.amount === undefined) throw refuse("Give text like “12.50 lunch”, or an amount.");
    const by = input.key === undefined ? null : linkOf(ctx, input.key);
    const what = input.what === undefined ? typed?.what ?? "" : textOf(input.what, "what", WHAT_MAX);
    let { category } = input, cat = OTHER;
    // Another app does not know the person's categories: the one they chose for the same words before comes first, and one that
    // is renamed away or hidden is no reason to refuse.
    if (by || category === undefined) {
      const words = await learned(ctx), given = category === undefined ? undefined : findCategory(book, category);
      cat = (by && chosenBefore(what, words, book.categories)) ?? (given && !given.hidden ? given.id : guessCategory(what, words, book.categories));
      category = undefined;
    }
    const start: Entry = { id: newId("e"), date: typed?.date ?? today(), amount: typed?.minor ?? 0, what, cat, at: Date.now() };
    const month = monthOf(input.date !== undefined && isDay(input.date) ? input.date : start.date);
    const known = by && await lookFor(ctx, isLink(by));
    const out = await change(ctx, known ? [month, monthOf(known.date)] : [month], (d): { saved: Added; e?: Entry } => {
      sameCurrency(input.currency, d.book);
      const there = by && d.find(isLink(by));
      if (there) { const entry = entryOut(there, d.book); return { saved: { entry, message: `${nameOf(entry)} is in Spending already.`, already: true as const } }; }
      const e = applyFields(start, { moneyBack: typed?.back, ...input, category }, d.book);
      if (by) e.by = { ...by, mark: markOf(e, d.book.cash) };
      d.put(e);
      const entry = entryOut(e, d.book);
      return { e, saved: { entry, message: saying("Added", entry, e.amount, d.book), undo: { action: "spending.delete.v1", input: { id: e.id }, title: `Take back ${nameOf(entry)}` } } };
    });
    // The entry is kept by now: what it did to a budget is only a help, and never a reason to say that it was not.
    const budget = out.e && await crossed(ctx, out.e, today()).catch(() => null);
    return budget ? { ...out.saved, message: `${out.saved.message} ${budget}`, budget } : out.saved;
  },

  async "spending.month.v1"(input, ctx) {
    const now = today(), month = input?.month ?? monthOf(now);
    if (!isMonth(month)) throw refuse("month must be written like 2026-12.");
    const { book, months } = await read(ctx, [month, previousMonth(month)]), income = (await readIncome(ctx, [month], book.cash)).get(month);
    return monthOut(month, months.get(month) ?? [], months.get(previousMonth(month)) ?? [], book, now, howMany(input?.limit, MONTH_LIMIT), await carriedFor(ctx, book, month, now), income);
  },

  async "spending.budgets.v1"(input, ctx) {
    const now = today(), month = input?.month ?? monthOf(now);
    if (!isMonth(month)) throw refuse("month must be written like 2026-12.");
    return budgets(ctx, month, now);
  },

  async "spending.overview.v1"(input, ctx) {
    if (input?.month !== undefined && !isMonth(input.month)) throw refuse("month must be written like 2026-12.");
    return overview(ctx, input?.month);
  },

  "spending.insights.v1": (input, ctx) => insights(ctx, input),
  "spending.days.v1": (input, ctx) => daysOfYear(ctx, input?.year),
  "spending.insights.settle.v1": (input, ctx) => settleFinding(ctx, input),

  async "spending.search.v1"(input, ctx) {
    const { from, to, category, shop } = input ?? {}, narrowed = [from, to, category, shop].some((v) => v !== undefined);
    const query = narrowed && input?.query === undefined ? "" : textOf(input?.query, "query", 200), limit = howMany(input?.limit, SEARCH_LIMIT);
    if (!query && !narrowed) throw refuse("query needs a word to look for, like coffee.");
    for (const [name, day] of [["from", from], ["to", to]]) if (day !== undefined && !isDay(day)) throw refuse(`${name} must be a real day written like 2026-12-03.`);
    if (from !== undefined && to !== undefined && to < from) throw refuse("to is before from. Give a later last day.");
    const { book } = await read(ctx), words = matcher(query, book), cat = category === undefined ? null : categoryOf(category, book, true), key = shop === undefined ? null : shopKey(textOf(shop, "shop", WHAT_MAX));
    if (key === "") throw refuse("shop needs a name, like Tesco.");
    const known = new Set(book.categories.map((c) => c.id));
    const fits = (e: Entry): boolean => (from === undefined || e.date >= from) && (to === undefined || e.date <= to) && (cat === null || (known.has(e.cat) ? e.cat : OTHER) === cat) && (key === null || shopKey(e.what) === key) && words(e);
    const found: Entry[] = [];
    let count = 0, total = 0;
    const whole = new Set<string>();
    await eachMonth(ctx, (_month, entries) => {
      const hits = entries.filter(fits);
      if (hits.some((e) => e.part)) for (const id of intact(entries)) whole.add(id);
      count += hits.length;
      total += sum(hits);
      found.push(...hits.slice(0, Math.max(0, limit - found.length)));
    }, (m) => (from === undefined || m >= monthOf(from)) && (to === undefined || m <= monthOf(to)));
    // What came in has no category and no shop, so a search for one of those is for spending alone.
    const inMonths = category !== undefined || shop !== undefined ? [] : (await incomeMonths(ctx)).filter((m) => (from === undefined || m >= monthOf(from)) && (to === undefined || m <= monthOf(to)));
    const came = [...(await readIncome(ctx, inMonths, book.cash)).values()].flat().map((e) => ({ ...e, cat: "" })).filter((e) => (from === undefined || e.date >= from) && (to === undefined || e.date <= to) && words(e));
    return { entries: found.map((e) => entryOut(e, book, whole)), count, total: toDecimal(total, book.cash), currency: book.cash.code, more: count - found.length, ...(came.length ? { moneyIn: { entries: came.slice(0, limit).map((e) => incomeOut(e, book)), count: came.length, total: toDecimal(sum(came), book.cash) } } : {}) };
  },

  async "spending.update.v1"(input, ctx) {
    const id = needId(input?.id);
    const move = input.date !== undefined && isDay(input.date) ? [monthOf(input.date)] : [];
    return onEntry(ctx, id, move, (d, was) => {
      /** Its fields as `spending.update.v1` takes them. */
      const fieldsOf = (x: Entry): EntryFields => { const o = entryOut(x, d.book); return { amount: o.amount, what: o.what, category: o.category, date: o.date, moneyBack: o.moneyBack, note: o.note ?? "" }; }, all = fieldsOf(was);
      if (!isStill(input.expected, all)) throw refuse(`${nameOf(entryOut(was, d.book))} was changed again since, so it was left as it is.`, "conflict");
      const e = applyFields(was, input, d.book, true);
      // An imported entry that was edited is the person's own: undoing the import leaves it. What its row said is kept, so the
      // same file does not bring it in again.
      if (was.from) { delete e.from; e.src = was.src ?? markOf(was, d.book.cash); }
      d.take(was);
      d.put(e);
      const before = entryOut(was, d.book), entry = entryOut(e, d.book);
      // Only what this changed, so what else is changed later stays.
      const now = fieldsOf(e), only = (f: EntryFields) => Object.fromEntries(Object.entries(f).filter(([k]) => now[k as keyof EntryFields] !== all[k as keyof EntryFields])), back = only(all);
      return { entry, message: saying("Saved", entry, e.amount, d.book), undo: !Object.keys(back).length ? null : { action: "spending.update.v1", input: { id, ...back, expected: leftAs(only(now)) }, title: `Put ${nameOf(before)} back as it was` } };
    });
  },

  async "spending.categories.set.v1"(input, ctx) {
    const list: unknown = input?.entries;
    if (!Array.isArray(list) || !list.length) throw refuse("entries must be a list, each with the id of an entry and its new category.");
    if (list.length > SOME_MAX) throw refuse(`Up to ${SOME_MAX} entries can change at once.`);
    const { book } = await read(ctx), onlyFrom = input.onlyFrom === undefined ? null : categoryOf(input.onlyFrom, book, true);
    const wanted = new Map((list as ({ id?: unknown; category?: unknown } | null)[]).map((e) => [needId(e?.id), categoryOf(e?.category, book, true)]));
    const { out: steps, stopped } = await changeAll(ctx, (e) => (wanted.get(e.id) ?? e.cat) !== e.cat && (onlyFrom === null || e.cat === onlyFrom), (d, some) => {
      const step: { id: string; category: string }[] = [], names: string[] = [], fresh: Entry[] = [];
      for (const e of some) {
        const cat = wanted.get(e.id) ?? e.cat;
        step.push({ id: e.id, category: entryOut(e, d.book).category });
        const next: Entry = { ...e, cat };
        // As with one entry: what the person changed is theirs, and stays when its import is taken back.
        if (e.from) { delete next.from; next.src = e.src ?? markOf(e, d.book.cash); }
        fresh.push(next);
        names.push(entryOut(next, d.book).category);
      }
      d.takeAll(some);
      for (const e of fresh) d.put(e);
      return { step, names };
    });
    const was = steps.flatMap((x) => x.step), into = new Set(steps.flatMap((x) => x.names));
    const [only] = into;
    return {
      changed: was.length, message: was.length ? `Moved ${entriesWord(was.length)}${into.size === 1 ? ` to ${only}` : ""}${stopped ? `, then it stopped. ${stopped}` : "."}` : "Nothing had to change.", ...(stopped ? { stopped } : {}),
      ...(was.length ? { undo: { action: "spending.categories.set.v1", input: { entries: was, ...(into.size === 1 && only ? { onlyFrom: only } : {}) }, title: `Put ${entriesWord(was.length)} back in ${was.length === 1 ? "its category" : "their categories"}` } } : {}),
    };
  },

  "spending.split.v1": (input, ctx) => splitEntry(ctx, input),
  "spending.split.undo.v1": (input, ctx) => joinParts(ctx, input, today()),
  "spending.delete.many.v1": (input, ctx) => deleteMany(ctx, input?.ids),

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
    if (input?.together !== undefined) return restoreMany(ctx, needId(input.together));
    const id = needId(input?.id);
    const months = await look(ctx, (d) => d.trash.filter((t) => t.entry.id === id).map((t) => monthOf(t.entry.date)));
    const gone = refuse("That entry can no longer be brought back.", "not_found");
    if (!months.length) {
      const set = await largeWith(ctx, id);
      if (!set) throw gone;
      const { entry, restored } = await restoreMany(ctx, set, id);
      return restored ? { entry, message: `Brought back ${nameOf(entry)}.`, undo: { action: "spending.delete.v1", input: { id }, title: `Delete ${nameOf(entry)} again` } } : { entry, message: `${nameOf(entry)} is in Spending already.` };
    }
    // The app that wrote it may have written it again since: then it is here, and a second one would count twice.
    const by = await look(ctx, (d) => d.trash.find((t) => t.entry.id === id)?.entry.by), again = by && await lookFor(ctx, isLink(by));
    return change(ctx, again ? [...months, monthOf(again.date)] : months, (d) => {
      const e = d.fromTrash(id), link = e?.by, there = link && d.find((x) => isLink(link)(x) && (!x.part || x.part.id !== e.part?.id));
      if (!e) throw gone;
      if (there) { const entry = entryOut(there, d.book); return { entry, message: `${nameOf(entry)} is in Spending already.` }; }
      d.put(e);
      const entry = entryOut(e, d.book);
      return { entry, message: saying("Brought back", entry, e.amount, d.book), undo: { action: "spending.delete.v1", input: { id }, title: `Delete ${nameOf(entry)} again` } };
    });
  },

  "spending.income.add.v1": (input, ctx) => addIncome(ctx, input),
  "spending.income.list.v1": (input, ctx) => listIncome(ctx, input),
  "spending.income.update.v1": (input, ctx) => updateIncome(ctx, input),
  "spending.income.delete.v1": (input, ctx) => deleteIncome(ctx, input),
  "spending.income.restore.v1": (input, ctx) => restoreIncome(ctx, input),

  async "spending.linked.v1"(input, ctx) {
    if (ctx.actor.kind !== "app") throw refuse("This is for an app that writes entries here. spending.search.v1 finds any entry.", "forbidden");
    const { book } = await read(ctx), app = ctx.actor.appId, prefix = input?.prefix, entries: LinkedOut[] = [];
    if (typeof prefix !== "string") return { currency: book.cash.code, entries };
    await eachMonth(ctx, (_month, list) => {
      // The parts of one that was split are one payment to the app that wrote it, and the person's own.
      for (const e of asWholes(list)) if (e.by?.app === app && e.by.key.startsWith(prefix)) entries.push({ key: e.by.key, id: e.id, date: e.date, amount: toDecimal(e.amount, book.cash), what: e.what, changed: list.some((x) => x.id === e.id && !!x.part) || isTheirs(e, book.cash) });
    });
    return { currency: book.cash.code, entries };
  },

  async "spending.linked.update.v1"(input, ctx) {
    const by = linkOf(ctx, input?.key), found = await lookFor(ctx, isLink(by));
    if (!found) return { result: "gone" };
    const { amount, what, date } = input, move = date !== undefined && isDay(date) ? [monthOf(date)] : [];
    return change(ctx, [monthOf(found.date), ...move], (d): { result: LinkedResult } => {
      const was = d.find(isLink(by));
      if (!was) return { result: "gone" };
      if (isTheirs(was, d.book.cash)) return { result: "kept" };
      if (input.remove === true) { d.take(was); d.bin(was); return { result: "removed" }; }
      sameCurrency(input.currency, d.book);
      const e = applyFields(was, { amount, what, date }, d.book);
      d.take(was);
      d.put({ ...e, by: { ...by, mark: markOf(e, d.book.cash) } });
      return { result: "changed" };
    });
  },

  async "spending.setup.v1"(_input, ctx) {
    const months = await listMonths(ctx);
    const [{ book }, words, last] = await Promise.all([read(ctx), learned(ctx, months), look(ctx, (d) => d.imports[0] ?? null)]), moneyIn = await incomeSetup(ctx, book.cash);
    return {
      currency: { ...currencyOut(book), decided: book.decided, keptDecimals: book.cash.scale }, limit: book.limit === null ? null : toDecimal(book.limit, book.cash),
      categories: book.categories.map((c) => categorySetup(c, book.cash)), months, learned: words,
      lastImport: last && { id: last.id, name: last.name, count: last.count + (last.came ?? 0), at: last.at }, ...(moneyIn ? { moneyIn } : {}),
    };
  },

  async "spending.limit.set.v1"(input, ctx) {
    const { category: named, carryOver } = input ?? {};
    if (carryOver !== undefined && typeof carryOver !== "boolean") throw refuse("carryOver must be true or false.");
    if (input?.limit === undefined && carryOver === undefined) throw refuse("limit must be a number above 0, or null to have no budget.");
    if (carryOver !== undefined && named === undefined) throw refuse("Only the budget of a category carries over. Give the category too.");
    if (carryOver && input.limit === null) throw refuse("Without a budget there is nothing to carry over.");
    const month = monthOf(today());
    return change(ctx, [], (d) => {
      // A hidden category gets no new budget, but one that it has can change or go.
      const { cash } = d.book, cat = named === undefined ? undefined : categoryOf(named, d.book, input.limit === null || !!input.expected || !!findCategory(d.book, named)?.limit), at = d.book.categories.find((c) => c.id === cat);
      const was = planIn(at ?? d.book, month), limit = input.limit === undefined ? was.limit : input.limit === null ? null : amountOf(input.limit, cash), carries = limit !== null && (carryOver ?? !!was.carry);
      if (limit === null && input.limit === undefined) throw refuse(`${at?.name} has no budget yet. Give its limit too.`);
      const out = (n: number | null): number | null => (n === null ? null : toDecimal(n, cash)), carryChanged = carries !== !!was.carry;
      // Only what this changes, so that Undo leaves the rest as it is.
      if (!isStill(input.expected, { limit: out(was.limit), carryOver: !!was.carry })) throw refuse("The budget was changed again since, so it was left as it is.", "conflict");
      const { limit: next, carry, past } = setPlan(at ?? d.book, limit, carries, month), kept = past ? { past } : {};
      if (!at) { const { past: _past, ...rest } = d.book; d.book = { ...rest, limit: next ?? null, ...kept }; }
      else d.book = { ...d.book, categories: d.book.categories.map((c) => { if (c !== at) return c; const { limit: _limit, carry: _carry, past: _past, ...rest } = c; return { ...rest, ...(next ? { limit: next } : {}), ...(carry ? { carry } : {}), ...kept }; }) };
      const category = at && categoryName(d.book, at.id), move = !carryChanged ? "" : carries ? " What is left at the end of a month moves into the next one." : limit === null ? "" : " What is left no longer moves into the next month.";
      return {
        limit: out(limit), ...(category ? { category, carryOver: carries } : {}),
        message: `${limit === null ? "No budget" : `A budget of ${plainMoney(limit, cash)} a month`}${category ? ` for ${category}` : ""}.${move}`,
        undo: { action: "spending.limit.set.v1", input: { limit: out(was.limit), ...(category ? { category } : {}), ...(carryChanged && was.limit !== null ? { carryOver: !!was.carry } : {}), expected: { limit: out(limit), ...(carryChanged ? { carryOver: carries } : {}) } }, title: `Put back the budget${category ? ` for ${category}` : ""}` },
      };
    });
  },

  async "spending.currency.set.v1"(input, ctx) {
    const code = typeof input?.currency === "string" ? input.currency.trim().toUpperCase() : "";
    if (!isCurrency(code)) throw refuse("currency must be a three-letter code in use today, like INR, EUR or USD.");
    return change(ctx, [], (d) => {
      const was = d.book.cash.code;
      if (!isStill(input.expected, { currency: was })) throw refuse("The currency was changed again since, so it was left as it is.", "conflict");
      d.book = withCurrency(d.book, code);
      return { currency: currencyOut(d.book), undo: was === code ? null : { action: "spending.currency.set.v1", input: { currency: was, expected: { currency: code } }, title: `Back to ${currencyOf(was).name}` } };
    });
  },

  async "spending.category.save.v1"(input, ctx) {
    const name = input?.name === undefined ? undefined : textOf(input.name, "name", NAME_MAX);
    if (name === "") throw refuse("Give the category a name.");
    if (input?.category !== undefined && typeof input.category !== "string") throw refuse("category must be the name of a category. Leave it out for a new one.");
    return change(ctx, [], (d) => {
      const was = input?.category === undefined ? undefined : findCategory(d.book, input.category);
      if (input?.category !== undefined && !was) throw refuse(`There is no category “${input.category}”.`, "not_found");
      if (was && !isStill(input.expected, { name: was.name, hidden: !!was.hidden })) throw refuse(`“${was.name}” was changed again since, so it was left as it is.`, "conflict");
      const taken = name === undefined ? undefined : d.book.categories.find((c) => c.id !== was?.id && sameName(c.name, name));
      if (taken) throw refuse(taken.hidden ? `“${taken.name}” is there already, but hidden. Show it instead.` : `“${taken.name}” is there already.`, "conflict");
      if (!was && name === undefined) throw refuse("Give the new category a name.");
      if (was?.id === OTHER && input?.hidden) throw refuse(`“${was.name}” cannot be hidden: it takes what fits nowhere else.`);
      if (!was && d.book.categories.length >= CATEGORIES_MAX) throw refuse(`There can be up to ${CATEGORIES_MAX} categories. Rename one that is not used.`, "conflict");
      const next: Category = { ...(was ?? newCategory(name ?? "", d.book.categories)), ...(name === undefined ? {} : { name }) };
      if (input?.hidden === true) next.hidden = true;
      if (input?.hidden === false) delete next.hidden;
      d.book = { ...d.book, categories: was ? d.book.categories.map((c) => (c.id === was.id ? next : c)) : withNew(d.book.categories, [next]) };
      const named = !!was && was.name !== next.name, hid = !!was && !!was.hidden !== !!next.hidden;
      // Only what this changed goes back, and only while it is as this left it.
      const undo = !was ? { input: { category: next.name, hidden: true }, title: `Hide “${next.name}” again` } : !named && !hid ? null
        : { input: { category: next.name, ...(named ? { name: was.name } : {}), ...(hid ? { hidden: !!was.hidden } : {}), expected: { ...(named ? { name: next.name } : {}), ...(hid ? { hidden: !!next.hidden } : {}) } }, title: `Put the category “${was.name}” back as it was` };
      return { category: categorySetup(next, d.book.cash), undo: undo && { action: "spending.category.save.v1", ...undo } };
    });
  },

  async "spending.export.v1"(input, ctx) {
    if (input?.month !== undefined && !isMonth(input.month)) throw refuse("month must be written like 2026-12. Leave it out for everything.");
    if (input?.ids !== undefined) {
      const wanted = new Set(idsOf(input.ids)), { book } = await read(ctx), some: Entry[] = [];
      await eachMonth(ctx, (_m, list) => { some.push(...list.filter((e) => wanted.has(e.id))); return some.length >= wanted.size; });
      if (!some.length) throw refuse("Those entries are not here any more.", "not_found");
      return { name: "spending-selected.csv", csv: toCsv(some, book), rows: some.length };
    }
    // Written month by month, the newest read first: all entries of many years at once would be more than a script has room for.
    const { book } = await read(ctx), months: { m: string; csv: string }[] = [], inMonths = await incomeMonths(ctx), withIncome = inMonths.length > 0;
    const income = await readIncome(ctx, inMonths.filter((m) => input?.month === undefined || m === input.month), book.cash);
    let rows = 0, size = 0;
    const add = (m: string, list: readonly Entry[]): void => {
      const came = income.get(m) ?? [], csv = csvRows(list, book, withIncome ? came : undefined);
      income.delete(m);
      rows += list.length + came.length;
      months.push({ m, csv });
      size += csv.length;
      if (size > FILE_BYTES) throw refuse("That is more than fits one file. Export it a month at a time.", "conflict");
    };
    await eachMonth(ctx, add, (m) => input?.month === undefined || m === input.month);
    // The months in which only money came in.
    for (const m of [...income.keys()]) if (income.get(m)?.length) add(m, []);
    return { name: input?.month === undefined ? "spending.csv" : `spending-${input.month}.csv`, csv: csvOf(months.sort((a, b) => (a.m < b.m ? -1 : 1)).map((x) => x.csv), withIncome), rows };
  },

  async "spending.import.preview.v1"(input, ctx) {
    const { book } = await read(ctx);
    const files = filesOf(input, book.cash), reads = files.map((f) => f.read);
    const [{ months }, words] = await Promise.all([read(ctx, besides(monthsOf(allRows(files)))), learned(ctx)]);
    const plan = planImport(reads, [...months.values()].flat(), book, words);
    const shown: Book = { ...book, categories: withNew(book.categories, plan.newCategories) };
    const about = files.map(({ name, read: f }): FileOut => ({ name, ...(f.from ? { from: f.from } : {}), rows: f.rows.length + f.left.length, dayFirst: f.dayFirst, dayExample: f.dayFirstUnclear, spentHasMinus: f.spentHasMinus, signsMixed: f.signsMixed }));
    const [first] = about;
    const came = await incomeOf(ctx, input, reads, book), left = leftOf(files, came?.taken);
    return {
      adds: plan.entries.length, message: came?.taken && came.plan.entries.length ? [plan.entries.length ? addWords(plan, today(), sayIn(book)) : "", `${cameIn(came.plan.entries.length)}, ${sayIn(book)(sum(came.plan.entries))} in all, to add too.`].filter(Boolean).join(" ") : addWords(plan, today(), sayIn(book)), alreadyHere: plan.known, leftOut: left.length,
      leftReasons: leftWords(left), leftRows: left.slice(0, LEFT_ROWS).map(({ file, ...l }) => ({ ...l, reason: leftWords([l])[0]?.slice(6) ?? "", ...(files.length > 1 ? { file } : {}) })),
      newCategories: plan.newCategories.map((c) => c.name), noRoom: plan.noRoom,
      hasTheirCategories: reads.some((f) => f.from !== undefined && !f.own) && (!!plan.newCategories.length || !!plan.noRoom.length || reads.some((f) => f.from !== undefined && !f.makes)),
      sample: plan.entries.slice(0, 5).map((e) => entryOut({ ...e, id: "", at: 0 }, shown)),
      dayFirst: first?.dayFirst ?? true, dayExample: first?.dayExample ?? null, spentHasMinus: first?.spentHasMinus ?? false, signsMixed: first?.signsMixed ?? false, files: about,
      ...(came ? { moneyIn: { adds: came.plan.entries.length, total: toDecimal(sum(came.plan.entries), book.cash), alreadyHere: came.plan.known, taken: came.taken } } : {}),
    };
  },

  async "spending.import.v1"(input, ctx) {
    const { book } = await read(ctx);
    const files = filesOf(input, book.cash), all = allRows(files);
    const months = monthsOf(all), words = await learned(ctx);
    const { months: kept } = await read(ctx, besides(months));
    // Which categories are made is settled for all of it, as in the preview: the steps below each see only some of the rows.
    const whole = planImport(files.map((f) => f.read), [...kept.values()].flat(), book, words), allow = new Set(whole.newCategories.map((c) => c.name.toLowerCase()));
    const full = months.find((m) => whole.entries.filter((e) => monthOf(e.date) === m).length + (kept.get(m)?.length ?? 0) > MONTH_MAX);
    if (full) throw refuse(`${monthTitle(full)} would have more than ${MONTH_MAX} entries, the most a month holds. Nothing was added.`, "conflict");
    const came = await incomeOf(ctx, input, files.map((f) => f.read), book), comes = came?.taken ? came.plan.entries.length : 0;
    if (came && comes) fitsIncome(came.plan.entries, came.kept);

    const id = newId("i"), at = Date.now(), name = files.length === 1 ? files[0]?.name ?? "a file" : `${files.length} files`;
    const made: { id: string; name: string }[] = [];
    let added = 0, alreadyHere = 0;
    const touched: string[] = [];
    let stopped = "";
    for (const days of importSteps(all, kept)) try {
      const part = [...new Set(days.map(monthOf))], some = onDays(files, new Set(days));
      const before = { added, months: touched, made: [...made] };
      // Planned again on what is there at the moment of writing, so an entry added meanwhile is not doubled.
      const done = await change(ctx, part, (d) => {
        const plan = planImport(some, [...d.months.values()].flat(), d.book, words, allow), news = newOnes(plan.entries, whole.entries, d.book.cash);
        if (plan.newCategories.length) d.book = { ...d.book, categories: withNew(d.book.categories, plan.newCategories) };
        // The rows' order in the file is kept inside a day.
        news.forEach((e, i) => { d.put({ ...e, id: newId("e"), at: at + i / 1000, from: id }); });
        const total = before.added + news.length, fresh = [...before.made, ...plan.newCategories.map((c) => ({ id: c.id, name: c.name }))];
        if (total) d.imported({ id, name, at, count: total, months: [...new Set([...before.months, ...monthsOf(news)])], ...(fresh.length ? { made: fresh } : {}) });
        return { added: news.length, known: plan.known + plan.entries.length - news.length, months: monthsOf(news), made: fresh };
      });
      added += done.added;
      alreadyHere += done.known;
      touched.push(...done.months.filter((m) => !touched.includes(m)));
      made.splice(0, made.length, ...done.made);
    } catch (e) {
      if (!added) throw e;
      stopped = whyOf(e);
      break;
    }
    let cameHere = 0;
    const noteCame = (n: number): Promise<void> => change(ctx, [], (d) => {
      const was = d.imports.find((f) => f.id === id) ?? { id, name, at, count: 0, months: [] };
      if (n || was.count) d.imported({ ...was, came: n }); else d.imports = d.imports.filter((f) => f.id !== id);
    });
    // What came in goes in after the entries, noted first with the import, so that taking the import back takes it too.
    if (came && comes && !stopped) {
      let failed: unknown;
      try { await noteCame(comes); await importIncome(ctx, files.map((f) => f.read), came.plan.entries, came.months, id, at, (n) => { cameHere += n; }); } catch (e) { failed = e; stopped = whyOf(e); }
      // Fewer than was noted: those that are missing were not changed or deleted by the person.
      if (cameHere !== comes) await noteCame(cameHere).catch(() => { /* What was added is there, and can be taken back. */ });
      if (failed && !added && !cameHere) throw failed;
    }
    const what = [added || !cameHere ? entriesWord(added) : "", cameHere ? cameIn(cameHere) : ""].filter(Boolean).join(" and ");
    const part = [whole.entries.length ? `${added} of ${entriesWord(whole.entries.length)}` : "", comes ? `${cameHere} of ${cameIn(comes)}` : ""].filter(Boolean).join(" and ");
    const message = [stopped ? `Added ${part} from ${name}, then it stopped. ${stopped} Import it again for the rest.` : added || cameHere ? `Added ${what} from ${name}.` : "Nothing was added.", knownWords(alreadyHere + (came?.taken ? came.plan.known : 0))].filter(Boolean).join(" ");
    return { id, added, alreadyHere, leftOut: leftOf(files, came?.taken).length, months: cameHere ? [...new Set([...touched, ...monthsOf(came?.plan.entries ?? [])])].sort() : touched, message, ...(cameHere ? { moneyIn: cameHere } : {}), ...(added || cameHere ? { undo: { action: "spending.import.undo.v1", input: { id }, title: `Take back the ${what} from ${name}`.slice(0, 80) } } : {}) };
  },

  async "spending.import.undo.v1"(input, ctx) {
    const id = needId(input?.id);
    const file = await look(ctx, (d) => d.imports.find((f) => f.id === id));
    if (!file) throw refuse("That import can no longer be taken back.", "not_found");
    // What is taken back is counted off in the same write, so that a second try knows what is left.
    const { out, stopped } = await changeAll(ctx, (e) => e.from === id, (d, gone) => { d.takeAll(gone); d.imports = d.imports.map((f) => (f.id === id ? { ...f, count: Math.max(0, f.count - gone.length) } : f)); return gone.length; }), removed = out.reduce((n, x) => n + x, 0);
    if (stopped) throw refuse(`Took back ${removed} of ${entriesWord(file.count)} from ${file.name}, then it stopped. ${stopped} Take it back again for the rest.`, "conflict");
    // While some of it cannot be taken back the import stays known, and is taken back again for the rest.
    let cameBack = 0;
    if (file.came) try { await takeBackIncome(ctx, id, (n) => { cameBack += n; }); } catch (e) {
      const came = Math.max(0, file.came - cameBack);
      if (cameBack) await change(ctx, [], (d) => { d.imports = d.imports.map((f) => (f.id === id ? { ...f, came } : f)); }).catch(() => { /* Only the count is off then. */ });
      throw refuse(`Took back ${[removed ? entriesWord(removed) : "", `${cameBack} of ${cameIn(file.came)}`].filter(Boolean).join(" and ")} from ${file.name}, then it stopped. ${whyOf(e)} Take it back again for the rest.`, "conflict");
    }
    let categories = 0;
    // Its categories go too, but only those nothing uses any more and the person did not rename, hide or give a budget.
    if (!file.made?.length) await change(ctx, [], (d) => { d.imports = d.imports.filter((f) => f.id !== id); });
    else {
      const used = new Set<string>();
      await eachMonth(ctx, (_month, entries) => { for (const e of entries) { used.add(e.cat); if (e.part?.whole) used.add(e.part.whole.cat); } });
      categories = await change(ctx, [], (d) => {
        const binned = d.binnedCats();
        const gone = d.book.categories.filter((c) => file.made?.some((m) => m.id === c.id && m.name === c.name) && !used.has(c.id) && !binned.has(c.id) && !c.hidden && c.limit === undefined).map((c) => c.id);
        d.book = { ...d.book, categories: d.book.categories.filter((c) => !gone.includes(c.id)) };
        d.imports = d.imports.filter((f) => f.id !== id);
        return gone.length;
      });
    }
    const stayed = file.count + (file.came ?? 0) - removed - cameBack;
    return { removed: removed + cameBack, message: `Took back ${[removed || !cameBack ? entriesWord(removed) : "", cameBack ? cameIn(cameBack) : ""].filter(Boolean).join(" and ")} from ${file.name}.${stayed > 0 ? ` ${stayed === 1 ? "1 you changed or deleted since was" : `${stayed} you changed or deleted since were`} left as ${stayed === 1 ? "it is" : "they are"}.` : ""}${categories ? ` ${categories === 1 ? "A category" : `${categories} categories`} it brought went too.` : ""}` };
  },

  async "spending.linked.items.v1"(input, ctx) {
    whoAsksLinked(ctx.actor, ctx.task);
    const ask = parseLinkedAsk(input), most = "keys" in ask ? ask.keys.length : ask.limit, now = today(), { book } = await read(ctx), found: LinkedItem[] = [];
    await eachMonth(ctx, (_month, entries) => {
      found.push(...linkedItems(input, entries.map((e) => { const category = categoryName(book, e.cat); return { key: mineKey(e.id), title: e.what || category, kind: e.back ? "Refund" : "Payment", detail: `${dayTitle(e.date, now)}, ${category}` }; })).items);
      return found.length >= most;
    });
    return { items: found.slice(0, most) };
  },
  async "spending.copy.list.v1"(_input, ctx) { return { copies: await listCopies(ctx) }; },
  async "spending.copy.restore.v1"(input, ctx) { return bringBack(ctx, input?.id); },
  async "spending.copy.file.v1"(input, ctx) { return copyFile(ctx, input?.id); },
  async "spending.copy.delete.v1"(input, ctx) { return deleteCopy(ctx, input?.id); },

  async "spending.launcher.month.v1"(_input, ctx) {
    const now = today(), month = monthOf(now);
    const { book, months } = await read(ctx, [month]);
    return monthScreen(months.get(month) ?? [], book, now, await carriedFor(ctx, book, month, now), (await readIncome(ctx, [month], book.cash)).get(month));
  },

  async "spending.launcher.find.v1"(input, ctx) {
    const query = typeof input?.query === "string" ? input.query.slice(0, 200).trim() : "", { book } = await read(ctx);
    const found: Entry[] = [], fits = matcher(query, book);
    if (query) await eachMonth(ctx, (_month, entries) => { found.push(...entries.filter(fits).slice(0, SEARCH_LIMIT - found.length)); return found.length >= SEARCH_LIMIT; });
    const came = query ? [...(await readIncome(ctx, await incomeMonths(ctx), book.cash)).values()].flat().map((e) => ({ ...e, cat: "" })).filter(fits).slice(0, SEARCH_LIMIT) : [];
    return findScreen(found, book, today(), came);
  },

  async "spending.widget.month.v1"(_input, ctx) {
    const now = today(), month = monthOf(now);
    const last = previousMonth(month), { book, months } = await read(ctx, [month, last]);
    return monthWidget(months.get(month) ?? [], book, now, months.get(last) ?? []);
  },
});
