// Money that came in: pay, a sale, a gift. It is kept apart from the entries, a month at a time under `income:2026-12`, so nothing
// that adds up what was spent can count it, here, in another app or in an earlier version of this one. It is stored as a month of
// entries is, and read by the same careful reader. What was deleted is kept for a week under `income-trash`. Whoever never writes
// any down has neither key.
import { isStill, leftAs } from "@mini/sdk/undo";
import type { WorkerCtx } from "@mini/sdk/worker";
import { ASIDE } from "./aside";
import { Beside, type Book, bookOver, type Entry, entriesOf, newestFirst, OTHER, readMonth, sum, writeBook, writeMonth } from "./book";
import type { FileRead } from "./csv";
import { addMonths, dayInWords, dayOf, isDay, isMonth, monthName, monthOf, monthTitle } from "./days";
import { oneLine, readEntry, WHAT_MAX } from "./entryText";
import { amountOf, needId, newId, textOf } from "./fields";
import { sameWords } from "./guess";
import { markOf, newOnes, planImport } from "./importPlan";
import { isLink, isTheirs, linkOf, sameCurrency } from "./linked";
import { TRASH_MS } from "./limits";
import { type Cash, plainMoney, toDecimal } from "./money";
import type { Say } from "./month";
import { BOOK, bookFrom, bookPartly, eachMonth, getMany, listKeys, partly, refuse } from "./store";
import type { LinkedOut, LinkedResult, Undo } from "./worker";

export interface IncomeOut { id: string; date: string; amount: number; currency: string; what: string }
export interface IncomeSaved { entry: IncomeOut; message: string; undo: Undo }
/** `already`: another app wrote it here before with the same key, so nothing was added and there is nothing to take back. */
export type IncomeAdded = Omit<IncomeSaved, "undo"> & { undo?: Undo; already?: true };
export interface IncomeFields { amount?: number; what?: string; date?: string }
/** What came in, beside what was spent. `more`: how much more came in than was spent; below 0, how much less. */
export interface IncomeSum { total: number; count: number; more: number }
export interface IncomeMonths { month?: string; year?: number; currency: string; total: number; count: number; spent: number; more: number; entries: IncomeOut[]; /** Left out of `entries`. */ leftOut: number; byMonth?: { month: string; total: number; spent: number }[]; text: string }

const INCOME = "income:", TRASH = "income-trash";
/** The most a month holds, and how many deletes can be taken back. */
export const IN_MONTH_MAX = 500;
const TRASH_MAX = 50, TRIES = 5, LIST_USUAL = 50;
/** Months of an import that go in one write. */
const STEP_MONTHS = 6;
/** Months whose words tell that the same words are money in again. */
const KNOWN_MONTHS = 6;

const keyOf = (month: string): string => INCOME + month;
const isObj = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
interface Trashed { at: number; scale: number; entry: Entry }
const trashIn = (v: unknown): Trashed[] => (isObj(v) && Array.isArray(v.items) ? v.items : []).filter((t): t is Trashed => isObj(t) && typeof t.at === "number" && typeof t.scale === "number" && isObj(t.entry) && typeof t.entry.id === "string");

export const cameIn = (n: number): string => (n === 1 ? "1 payment that came in" : `${n} payments that came in`);
export const incomeOut = (e: Entry, book: Book): IncomeOut => ({ id: e.id, date: e.date, amount: toDecimal(e.amount, book.cash), currency: book.cash.code, what: e.what });
export const sumOf = (income: readonly Entry[], spent: number, cash: Cash): IncomeSum => ({ total: toDecimal(sum(income), cash), count: income.length, more: toDecimal(sum(income) - spent, cash) });
/** "₹50,000 came in, ₹38,000 more than was spent." */
export function moreWords(total: number, more: number, say: Say): string {
  return `${say(total)} came in, ${more === 0 ? "as much as was spent" : `${say(Math.abs(more))} ${more > 0 ? "more" : "less"} than was spent`}`;
}

/** The months in which money came in, newest first. */
export const incomeMonths = async (ctx: WorkerCtx): Promise<string[]> => (await listKeys(ctx, INCOME)).map((k) => k.slice(INCOME.length)).filter(isMonth).sort().reverse();

export async function readIncome(ctx: WorkerCtx, months: readonly string[], cash: Cash): Promise<Map<string, Entry[]>> {
  const values = months.length ? await getMany(ctx, months.map(keyOf)) : {};
  return new Map(months.map((m) => [m, readMonth(values[keyOf(m)], m, cash)]));
}

class Work {
  readonly months = new Map<string, Entry[]>();
  readonly touched = new Set<string>();
  trash: Trashed[];
  /** What a newer version wrote in them. */
  private readonly beside = new Beside();
  constructor(readonly before: Record<string, unknown>, months: readonly string[], readonly book: Book, readonly now: number) {
    for (const m of months) { const list = readMonth(before[keyOf(m)], m, book.cash); this.months.set(m, list); this.beside.noteAll(entriesOf(before[keyOf(m)]), list); }
    this.trash = trashIn(before[TRASH]).filter((t) => t.at > now - TRASH_MS);
  }
  private month(month: string): Entry[] {
    const list = this.months.get(month);
    if (!list) throw refuse("That month was not opened for the change. Try again.", "internal");
    this.touched.add(month);
    return list;
  }
  find(id: string): Entry | undefined { return this.findBy((e) => e.id === id); }
  findBy(fits: (e: Entry) => boolean): Entry | undefined { return [...this.months.values()].flat().find(fits); }
  put(e: Entry): void {
    const month = monthOf(e.date), list = this.month(month);
    if (list.length >= IN_MONTH_MAX) throw refuse(fullWords(month), "conflict");
    list.push(e);
  }
  take(e: Entry): void { const list = this.month(monthOf(e.date)); list.splice(list.indexOf(e), 1); }
  takeWhere(fits: (e: Entry) => boolean): number {
    let n = 0;
    for (const [m, list] of this.months) { const left = list.filter((e) => !fits(e)); if (left.length < list.length) { n += list.length - left.length; this.touched.add(m); this.months.set(m, left); } }
    return n;
  }
  bin(e: Entry): void { this.trash = [{ at: this.now, scale: this.book.cash.scale, entry: e }, ...this.trash].slice(0, TRASH_MAX); }
  fromBin(id: string): Entry | undefined {
    const t = this.trash.find((x) => x.entry.id === id);
    this.trash = this.trash.filter((x) => x !== t);
    const e = t && readMonth({ scale: t.scale, entries: [t.entry] }, monthOf(String(t.entry.date)), this.book.cash)[0];
    if (e) this.beside.note(t.entry, e);
    return e;
  }
  batch(): Record<string, unknown> {
    const checks: Record<string, unknown> = {}, entries: Record<string, unknown> = {}, deleteKeys: string[] = [];
    for (const key of [BOOK, TRASH, ...[...this.months.keys()].map(keyOf)]) checks[key] = Object.hasOwn(this.before, key) ? { present: true, value: this.before[key] } : { present: false };
    // From the first thing written down on, the currency is settled.
    if (!this.book.decided) {
      const lost = bookPartly(this.before[BOOK], this.book);
      entries[BOOK] = lost ? writeBook(this.book) : bookOver(this.before[BOOK], this.book)(this.book);
      if (lost) entries[`${ASIDE}${BOOK}:${this.now}`] = this.before[BOOK];
    }
    const trash = this.trash.length ? { v: 1, items: this.trash.map((t) => ({ ...t, entry: this.beside.whole(t.entry) })) } : undefined;
    if (trash && JSON.stringify(trash) !== JSON.stringify(this.before[TRASH])) entries[TRASH] = trash;
    if (!trash && Object.hasOwn(this.before, TRASH)) deleteKeys.push(TRASH);
    for (const m of this.touched) {
      const key = keyOf(m), list = this.months.get(m) ?? [], was = this.before[key];
      // What could not be read whole is put aside as it was, as store.ts does.
      if (partly(was, "entries", readMonth(was, m, this.book.cash).length)) entries[`${ASIDE}${key}:${this.now}`] = was;
      if (list.length) entries[key] = writeMonth(list.sort(newestFirst).map((e) => this.beside.whole(e)), this.book.cash); else if (Object.hasOwn(this.before, key)) deleteKeys.push(key);
    }
    return { checks, entries, deleteKeys };
  }
}

const fullWords = (month: string): string => `${monthTitle(month)} is full: a month holds up to ${IN_MONTH_MAX} payments that came in.`;

/** Runs `work` on the months it needs and writes the result in one step, or starts again when something changed meanwhile. */
async function changeIncome<T>(ctx: WorkerCtx, months: readonly string[], work: (w: Work) => T): Promise<T> {
  const wanted = [...new Set(months)];
  for (let i = 0; i < TRIES; i++) {
    const before = await getMany(ctx, [BOOK, TRASH, ...wanted.map(keyOf)]), w = new Work(before, wanted, bookFrom(before), Date.now()), out = work(w);
    if ((await ctx.cap<{ swapped?: boolean }>("storage.kv", "compareExchangeMany", w.batch())).swapped) return out;
  }
  throw refuse("Your entries were changed from another place at the same moment. Try again.", "conflict");
}

// ------------------------------------------------------------------ the actions

const today = (): string => dayOf(new Date());
const nameOf = (e: Pick<IncomeOut, "what">): string => e.what || "money that came in";
const saying = (verb: string, e: Entry, book: Book): string => `${verb} ${plainMoney(e.amount, book.cash)} that came in${e.what ? ` for ${e.what}` : ""}${e.date === today() ? "" : `, ${dayInWords(e.date, today())}`}.`;

function applyFields(e: Entry, input: IncomeFields, book: Book): Entry {
  const next = { ...e };
  if (input.amount !== undefined) next.amount = amountOf(input.amount, book.cash, false);
  if (input.what !== undefined) next.what = textOf(input.what, "what", WHAT_MAX);
  if (input.date !== undefined) { if (!isDay(input.date)) throw refuse("date must be a real day written like 2026-12-03."); next.date = input.date; }
  return next;
}

export async function addIncome(ctx: WorkerCtx, input: { text?: string; key?: string; currency?: string } & IncomeFields | undefined): Promise<IncomeAdded> {
  if (input?.text !== undefined && typeof input.text !== "string") throw refuse("text must be text, like “50000 salary”.");
  const book = bookFrom(await getMany(ctx, [BOOK])), typed = input?.text === undefined ? null : readEntry(input.text, book.cash, today());
  if (typed && !typed.ok) throw refuse(typed.help);
  if (!typed && input?.amount === undefined) throw refuse("Give text like “50000 salary”, or an amount.");
  const by = input?.key === undefined ? null : linkOf(ctx, input.key), known = by && await linkedMonth(ctx, by);
  const start: Entry = { id: newId("n"), date: typed?.date ?? today(), amount: typed?.minor ?? 0, what: typed?.what ?? "", cat: OTHER, at: Date.now() };
  return changeIncome<IncomeAdded>(ctx, [monthOf(isDay(input?.date) ? input.date : start.date), ...(known ? [known] : [])], (w) => {
    sameCurrency(input?.currency, w.book);
    const there = by && w.findBy(isLink(by));
    if (there) { const kept = incomeOut(there, w.book); return { entry: kept, message: `${nameOf(kept)} is in Spending already.`, already: true }; }
    const e = applyFields(start, input ?? {}, w.book), entry = incomeOut(e, w.book);
    if (by) e.by = { ...by, mark: markOf(e, w.book.cash) };
    w.put(e);
    return { entry, message: saying("Added", e, w.book), undo: { action: "spending.income.delete.v1", input: { id: e.id }, title: `Take back ${nameOf(entry)}`.slice(0, 80) } };
  });
}

/** The month of what an app wrote with this key, wherever the person moved it. */
async function linkedMonth(ctx: WorkerCtx, by: { app: string; key: string }): Promise<string | undefined> {
  const months = await incomeMonths(ctx), all = await readIncome(ctx, months, bookFrom({}).cash);
  return months.find((m) => all.get(m)?.some(isLink(by)));
}
/** What an app wrote, for itself: those whose key starts with `prefix`. */
export async function linkedIncome(ctx: WorkerCtx, app: string, prefix: string, book: Book): Promise<LinkedOut[]> {
  const all = await readIncome(ctx, await incomeMonths(ctx), book.cash);
  return [...all.values()].flat().flatMap((e) => (e.by?.app === app && e.by.key.startsWith(prefix) ? [{ key: e.by.key, id: e.id, date: e.date, amount: toDecimal(e.amount, book.cash), what: e.what, changed: isTheirs(e, book.cash) }] : []));
}
/** An app changes or takes out what it wrote itself, unless the person changed it since. */
export async function changeLinkedIncome(ctx: WorkerCtx, by: { app: string; key: string }, input: IncomeFields & { currency?: string; remove?: boolean }): Promise<LinkedResult> {
  const { amount, what, date } = input, month = await linkedMonth(ctx, by);
  if (!month) return "gone";
  return changeIncome<LinkedResult>(ctx, [month, ...(isDay(date) ? [monthOf(date)] : [])], (w) => {
    const was = w.findBy(isLink(by));
    if (!was) return "gone";
    if (isTheirs(was, w.book.cash)) return "kept";
    if (input.remove === true) { w.take(was); w.bin(was); return "removed"; }
    sameCurrency(input.currency, w.book);
    const e = applyFields(was, { ...(amount === undefined ? {} : { amount }), ...(what === undefined ? {} : { what }), ...(date === undefined ? {} : { date }) }, w.book);
    w.take(was);
    w.put({ ...e, by: { ...by, mark: markOf(e, w.book.cash) } });
    return "changed";
  });
}

const GONE = "That is not here any more.";
async function monthWith(ctx: WorkerCtx, id: string): Promise<string> {
  const months = await incomeMonths(ctx), all = await readIncome(ctx, months, bookFrom({}).cash), month = months.find((m) => all.get(m)?.some((e) => e.id === id));
  if (!month) throw refuse(GONE, "not_found");
  return month;
}
const needIncome = (v: unknown): string => { try { return needId(v); } catch { throw refuse("id is needed: spending.income.list.v1 gives the id of each payment that came in."); } };

export async function updateIncome(ctx: WorkerCtx, input: { id: string; expected?: Record<string, unknown> } & IncomeFields): Promise<Omit<IncomeSaved, "undo"> & { undo: Undo | null }> {
  const id = needIncome(input?.id), month = await monthWith(ctx, id);
  return changeIncome(ctx, [month, ...(isDay(input.date) ? [monthOf(input.date)] : [])], (w) => {
    const was = w.find(id);
    if (!was) throw refuse(GONE, "not_found");
    const fieldsOf = (x: Entry): IncomeFields => { const { amount, what, date } = incomeOut(x, w.book); return { amount, what, date }; }, all = fieldsOf(was);
    if (!isStill(input.expected, all)) throw refuse(`${nameOf(incomeOut(was, w.book))} was changed again since, so it was left as it is.`, "conflict");
    const e = applyFields(was, input, w.book), now = fieldsOf(e), only = (f: IncomeFields) => Object.fromEntries(Object.entries(f).filter(([k]) => now[k as keyof IncomeFields] !== all[k as keyof IncomeFields])), back = only(all), changed = Object.keys(back).length > 0;
    // One from a file is the person's own once they change it. What its row said stays, so the same file does not bring it again.
    if (was.from && changed) { delete e.from; e.src = was.src ?? markOf(was, w.book.cash); }
    if (changed) { w.take(was); w.put(e); }
    return { entry: incomeOut(e, w.book), message: changed ? saying("Saved", e, w.book) : "Nothing had to change.", undo: changed ? { action: "spending.income.update.v1", input: { id, ...back, expected: leftAs(only(now)) }, title: `Put ${nameOf(incomeOut(was, w.book))} back as it was`.slice(0, 80) } : null };
  });
}

export async function deleteIncome(ctx: WorkerCtx, input: { id: string }): Promise<IncomeSaved> {
  const id = needIncome(input?.id), month = await monthWith(ctx, id);
  return changeIncome(ctx, [month], (w) => {
    const e = w.find(id);
    if (!e) throw refuse(GONE, "not_found");
    w.take(e);
    w.bin(e);
    const entry = incomeOut(e, w.book);
    return { entry, message: saying("Deleted", e, w.book), undo: { action: "spending.income.restore.v1", input: { id }, title: `Bring back ${nameOf(entry)}`.slice(0, 80) } };
  });
}

export async function restoreIncome(ctx: WorkerCtx, input: { id: string }): Promise<Omit<IncomeSaved, "undo"> & { undo?: Undo }> {
  const id = needIncome(input?.id), kept = trashIn((await getMany(ctx, [TRASH]))[TRASH]).find((t) => t.entry.id === id);
  if (!kept || !isDay(kept.entry.date)) {
    const month = await monthWith(ctx, id).catch(() => { throw refuse("That can no longer be brought back.", "not_found"); });
    const book = bookFrom(await getMany(ctx, [BOOK])), there = (await readIncome(ctx, [month], book.cash)).get(month)?.find((e) => e.id === id);
    if (!there) throw refuse("That can no longer be brought back.", "not_found");
    return { entry: incomeOut(there, book), message: `${nameOf(there)} is in Spending already.` };
  }
  // An app may have written the same payment again since: it does not come back beside that one.
  const link = kept.entry.by, again = link && await linkedMonth(ctx, link);
  return changeIncome(ctx, [monthOf(kept.entry.date), ...(again ? [again] : [])], (w) => {
    const there = w.find(id) ?? (link && w.findBy(isLink(link))), e = w.fromBin(id);
    if (there) return { entry: incomeOut(there, w.book), message: `${nameOf(there)} is in Spending already.` };
    if (!e) throw refuse("That can no longer be brought back.", "not_found");
    w.put(e);
    const entry = incomeOut(e, w.book);
    return { entry, message: saying("Brought back", e, w.book), undo: { action: "spending.income.delete.v1", input: { id }, title: `Delete ${nameOf(entry)} again`.slice(0, 80) } };
  });
}

export async function listIncome(ctx: WorkerCtx, input: { month?: string; year?: number; limit?: number } | undefined): Promise<IncomeMonths> {
  const { month, year, limit } = input ?? {}, now = today();
  if (month !== undefined && !isMonth(month)) throw refuse("month must be written like 2026-12.");
  if (year !== undefined && !(Number.isInteger(year) && isMonth(`${year}-01`))) throw refuse("year must be a year like 2026.");
  if (month !== undefined && year !== undefined) throw refuse("Give a month or a year, not both.");
  if (limit !== undefined && !(Number.isInteger(limit) && limit >= 1)) throw refuse("limit must be a whole number of at least 1.");
  const months = year === undefined ? [month ?? monthOf(now)] : Array.from({ length: 12 }, (_x, i) => addMonths(`${year}-01`, 11 - i));
  const book = bookFrom(await getMany(ctx, [BOOK])), income = await readIncome(ctx, months, book.cash), spent = new Map<string, number>();
  await eachMonth(ctx, (m, entries) => { spent.set(m, sum(entries)); }, (m) => months.includes(m));
  const all = months.flatMap((m) => income.get(m) ?? []), total = sum(all), out = [...spent.values()].reduce((a, b) => a + b, 0), dec = (n: number): number => toDecimal(n, book.cash);
  const most = Math.min(limit ?? LIST_USUAL, months.length * IN_MONTH_MAX), name = year === undefined ? monthName(months[0] ?? "", now) : String(year);
  return {
    ...(year === undefined ? { month: months[0] ?? "" } : { year }), currency: book.cash.code, total: dec(total), count: all.length, spent: dec(out), more: dec(total - out),
    entries: all.slice(0, most).map((e) => incomeOut(e, book)), leftOut: Math.max(0, all.length - most),
    ...(year === undefined ? {} : { byMonth: months.filter((m) => income.get(m)?.length || spent.has(m)).map((m) => ({ month: m, total: dec(sum(income.get(m) ?? [])), spent: dec(spent.get(m) ?? 0) })) }),
    text: all.length ? `${name}: ${moreWords(total, total - out, (n) => plainMoney(n, book.cash))}.` : `No money that came in is written down for ${name}.`,
  };
}

/** Whether there is any, in which months, and the words of the latest: what a typed line is compared with. */
export async function incomeSetup(ctx: WorkerCtx, cash: Cash): Promise<{ months: string[]; words: string[] } | null> {
  const months = await incomeMonths(ctx);
  if (!months.length) return null;
  const words: string[] = [];
  for (const { what } of [...(await readIncome(ctx, months.slice(0, KNOWN_MONTHS), cash)).values()].flat()) if (what && !words.some((w) => sameWords(w, what))) words.push(what);
  return { months, words: words.slice(0, 100) };
}

// ------------------------------------------------------------------ from a file

/** The payments of the files that came in and are not here yet. Rows are matched as those of entries are. */
export function planIncome(files: readonly FileRead[], kept: readonly Entry[], book: Book): { entries: Omit<Entry, "id" | "at" | "from">[]; known: number } {
  const { entries, known } = planImport(files.map((f) => ({ ...f, own: false, makes: false, rows: f.came })), kept, book, []);
  // A bank's long note is not kept with it: a month then always fits one value.
  return { entries: entries.map(({ note: _note, ...e }) => ({ ...e, cat: OTHER })), known };
}
/** Refuses a file with more for a month than it holds, before anything is written. */
export function fitsIncome(entries: readonly { date: string }[], kept: ReadonlyMap<string, readonly Entry[]>): void {
  for (const [m, list] of kept) if (list.length + entries.filter((e) => monthOf(e.date) === m).length > IN_MONTH_MAX) throw refuse(`${fullWords(m)} Import the file without the money that came in. Nothing was added.`, "conflict");
}
/** `fresh`: what of the files is new, seen over all their months. A write sees only its own, and one that the person moved to another
 *  month would look new to it. `done` hears of what each write added, so that it is known when a later one fails. */
export async function importIncome(ctx: WorkerCtx, files: readonly FileRead[], fresh: readonly Omit<Entry, "id" | "at" | "from">[], months: readonly string[], id: string, at: number, done: (n: number) => void): Promise<void> {
  for (let i = 0; i < months.length; i += STEP_MONTHS) {
    const some = months.slice(i, i + STEP_MONTHS);
    done(await changeIncome(ctx, some, (w) => {
      const plan = planIncome(files.map((f) => ({ ...f, came: f.came.filter((r) => some.includes(monthOf(r.date))) })), [...w.months.values()].flat(), w.book);
      const news = newOnes(plan.entries, fresh, w.book.cash);
      news.forEach((e, n) => { w.put({ ...e, what: oneLine(e.what, WHAT_MAX), id: newId("n"), at: at + n / 1000, from: id }); });
      return news.length;
    }));
  }
}
export async function takeBackIncome(ctx: WorkerCtx, id: string, done: (n: number) => void): Promise<void> {
  const months = await incomeMonths(ctx);
  for (let i = 0; i < months.length; i += STEP_MONTHS) done(await changeIncome(ctx, months.slice(i, i + STEP_MONTHS), (w) => w.takeWhere((e) => e.from === id)));
}
