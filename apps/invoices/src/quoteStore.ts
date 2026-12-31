// Where quotes are kept: `quotebook` (their own next number, how long one holds, the usual terms), one key per quote (`quote:<id>`) and one
// per year with a short row of each (`quotes:2026`). None of it is among the invoices, so nothing that adds those up can meet a quote. It
// is written through the same `Draft` as an invoice, in the same step and under the same check of `book`, so a quote and the invoice made
// from it change together or not at all, and two presses at the same moment cannot both make one.
import type { WorkerCtx } from "@mini/sdk/worker";
import { yearOf } from "./days";
import { DUE_DAYS_MAX, isObj, listOf } from "./invoice";
import { canCount, freeFrom, nextAfter, numberKey, upcoming } from "./numbers";
import { HOLD_DAYS, type Quote, type QuoteRow, quoteRowOf, readQuote, readQuoteRows } from "./quote";
import { type Draft, getMany, isWhole, many, oddIn, over, refuse, under, whole } from "./store";

const BOOK = "quotebook", QUOTE = "quote:", YEAR = "quotes:";
const YEAR_MAX = 2000;
const FIRST = "Q-0001";

export interface QuoteBook {
  v: 1;
  /** What the next quote gets. Quotes count by themselves: an invoice never takes one of their numbers. */
  next: string;
  /** Numbers of deleted quotes that had gone out: they are never given again. */
  gone: string[];
  /** How many days a quote holds, as the last one did. */
  days: number;
  /** The terms of the last quote, for the next one. */
  terms: string;
  pay: boolean;
}

function readBook(v: unknown): QuoteBook {
  const b = isObj(v) ? v : {}, days = b.days;
  return {
    v: 1, next: typeof b.next === "string" && canCount(b.next) ? b.next : FIRST, gone: Array.isArray(b.gone) ? b.gone.filter((g): g is string => typeof g === "string") : [],
    days: typeof days === "number" && Number.isInteger(days) && days >= 0 && days <= DUE_DAYS_MAX ? days : HOLD_DAYS, terms: typeof b.terms === "string" ? b.terms : "", pay: b.pay === true,
  };
}
const wholeBook = (v: unknown): unknown => whole(v, "How your quotes are numbered", (b) => b.next === undefined || typeof b.next === "string");
const wholeYear = (y: { key: string; value: unknown }): unknown => whole(y.value, `Your list of quotes for ${y.key.slice(YEAR.length)}`, (r) => Array.isArray(r.rows));

/** The quotes for reading: their book and a row of each, in no order. */
export async function readQuotes(ctx: WorkerCtx): Promise<{ book: QuoteBook; rows: QuoteRow[] }> {
  const [values, years] = await Promise.all([getMany(ctx, [BOOK]), under(ctx, YEAR)]);
  return { book: readBook(wholeBook(values[BOOK])), rows: years.flatMap((y) => readQuoteRows(wholeYear(y))) };
}
export const quote = async (ctx: WorkerCtx, id: string): Promise<Quote | null> => readQuote((await getMany(ctx, [QUOTE + id]))[QUOTE + id]);

export const manyQuotes = (ctx: WorkerCtx, ids: readonly string[]): Promise<Quote[]> => many(ctx, QUOTE, ids, readQuote);

/** What the next quote starts with, as the last one had it. */
type Usual = Pick<QuoteBook, "days" | "terms" | "pay">;
const usualOf = ({ days, terms, pay }: Usual): Usual => ({ days, terms, pay });
interface Back { list: { id: string; was: Quote | null; rev: number | null }[]; next: { was: string; now: string }; usual?: { was: Usual; now: Usual } }
export function readBack(v: unknown): Back | null {
  if (!isObj(v) || !isObj(v.next)) return null;
  return { list: listOf(v.list).map((q) => ({ id: String(q.id), was: readQuote(q.was), rev: typeof q.rev === "number" ? q.rev : null })), next: { was: String(v.next.was), now: String(v.next.now) }, ...(isObj(v.usual) ? { usual: { was: usualOf(readBook(v.usual.was)), now: usualOf(readBook(v.usual.now)) } } : {}) };
}

/** The quotes a change works on. `write` puts what changed into the step of the draft it was opened with. */
export class Quotes {
  book: QuoteBook;
  private readonly bookWas: QuoteBook;
  private readonly years = new Map<string, QuoteRow[]>();
  private readonly odd = new Map<string, unknown[]>();
  private readonly touched = new Set<string>();
  private readonly kept = new Map<string, unknown>();
  private readonly was = new Map<string, Quote | null>();
  private readonly now = new Map<string, Quote | null>();

  private constructor(private readonly ctx: WorkerCtx, private readonly draft: Draft, private readonly before: unknown, years: readonly { key: string; value: unknown }[]) {
    this.book = readBook(wholeBook(before));
    this.bookWas = JSON.parse(JSON.stringify(this.book)) as QuoteBook;
    for (const y of years) { this.years.set(y.key, readQuoteRows(wholeYear(y))); this.odd.set(y.key, oddIn(y.value, "rows", readQuoteRows)); }
  }
  /** Read after the draft's own `book`, whose check then covers these keys too: every change of either raises its rev. */
  static async open(ctx: WorkerCtx, draft: Draft): Promise<Quotes> {
    const [values, years] = await Promise.all([getMany(ctx, [BOOK]), under(ctx, YEAR)]);
    return new Quotes(ctx, draft, values[BOOK], years);
  }

  rows(): QuoteRow[] { return [...this.years.values()].flat(); }
  row(id: string): QuoteRow | undefined { return this.rows().find((q) => q.id === id); }

  async get(id: string): Promise<Quote | null> {
    const now = this.now.get(id);
    if (now !== undefined) return now;
    if (this.was.has(id)) return this.was.get(id) ?? null;
    const stored = (await getMany(this.ctx, [QUOTE + id]))[QUOTE + id], kept = readQuote(stored);
    if (kept) whole(stored, `Quote ${kept.number}`, isWhole);
    this.kept.set(id, stored);
    this.was.set(id, kept);
    return kept;
  }

  /** Numbers that may not be given: those of other quotes, and of deleted ones that went out. */
  used(except?: string): Set<string> {
    const strange = [...this.odd.values()].flat().flatMap((r) => (isObj(r) && typeof r.number === "string" ? [numberKey(r.number)] : []));
    return new Set([...this.rows().filter((q) => q.id !== except).map((q) => numberKey(q.number)), ...strange, ...this.book.gone]);
  }

  private unlist(id: string): void {
    for (const [key, rows] of this.years) { const at = rows.findIndex((q) => q.id === id); if (at >= 0) { rows.splice(at, 1); this.touched.add(key); } }
  }
  put(q: Quote, rev = this.draft.rev): Quote {
    const kept = { ...q, rev }, key = YEAR + yearOf(q.date);
    this.unlist(q.id);
    const rows = this.years.get(key) ?? [];
    if (rows.length >= YEAR_MAX) throw refuse(`${yearOf(q.date)} is full: a year holds up to ${YEAR_MAX} quotes.`, "conflict");
    rows.push(quoteRowOf(kept));
    this.years.set(key, rows);
    this.touched.add(key);
    if (!this.was.has(q.id)) this.was.set(q.id, null);
    this.now.set(q.id, kept);
    return kept;
  }
  /** A mark that is no change of the quote: its rev stays. */
  note(q: Quote): void { this.now.set(q.id, q); }

  /** The number of a new one is in use: the next goes on from it. */
  count(q: Quote): void { this.book.next = nextAfter(q.number, this.book.next, this.rows().every((r) => r.id === q.id)); this.settleNext(); }
  /** What the next quote gets today. */
  upcoming(): string { return upcoming(this.book.next, this.draft.today, this.draft.book.currency, this.used()); }
  settleNext(): void { this.book.next = freeFrom(this.book.next, this.used()); }

  /** Takes a quote away and says what becomes of its number, by the same rule as for an invoice. */
  remove(q: Quote): string {
    const before = this.upcoming();
    this.unlist(q.id);
    this.now.set(q.id, null);
    if (q.sent || q.out) { this.book.gone = [...this.book.gone, numberKey(q.number)]; this.settleNext(); return `Its number stays used. The next quote is ${this.upcoming()}.`; }
    const after = nextAfter(q.number, q.number, false), last = after === before;
    if (after === this.book.next) this.book.next = q.number;
    this.settleNext();
    return last ? `The next quote gets ${this.upcoming()}.` : `No quote has ${q.number} now. You can type it on another one.`;
  }

  /** How to take this change back, for `Draft.remember`. */
  back(): Back { return { list: [...this.now].map(([id, q]) => ({ id, was: this.was.get(id) ?? null, rev: q?.rev ?? null })), next: { was: this.bookWas.next, now: this.book.next }, usual: { was: usualOf(this.bookWas), now: usualOf(this.book) } }; }

  /** Puts the quotes of a change back as they were, unless one was changed since. Says so when one could not keep its number. */
  async takeBack(back: Back): Promise<string> {
    const free = this.book.next === back.next.now;
    let renumbered = "";
    for (const { id, was, rev } of back.list) {
      const q = await this.get(id);
      if ((q?.rev ?? null) !== rev) throw refuse(`${q?.number ?? was?.number ?? "The quote"} was changed since, so this can no longer be taken back.`, "conflict");
      if (!was) { if (q) this.remove(q); continue; }
      this.book.gone = this.book.gone.filter((g) => g !== numberKey(was.number));
      const number = this.used(id).has(numberKey(was.number)) ? freeFrom(this.upcoming(), this.used(id)) : was.number;
      if (number !== was.number) renumbered = `${was.number} is in use now, so it came back as ${number}.`;
      this.put({ ...was, number, ...(q?.out || was.out ? { out: true as const } : {}) }, number === was.number ? was.rev : undefined);
    }
    if (free) this.book.next = back.next.was;
    if (back.usual && JSON.stringify(usualOf(this.book)) === JSON.stringify(back.usual.now)) Object.assign(this.book, back.usual.was);
    this.settleNext();
    return renumbered;
  }

  write(): void {
    const { entries, deleteKeys } = this.draft.beside;
    if (JSON.stringify(this.book) !== JSON.stringify(this.bookWas)) entries[BOOK] = over(this.before, this.bookWas, this.book);
    for (const key of this.touched) { const rows = [...(this.years.get(key) ?? []), ...(this.odd.get(key) ?? [])]; if (rows.length) entries[key] = { v: 1, rows }; else deleteKeys.push(key); }
    for (const [id, q] of this.now) {
      if (!q) { deleteKeys.push(QUOTE + id); continue; }
      const kept = this.kept.get(id), was = readQuote(kept);
      entries[QUOTE + id] = was ? over(kept, was, q) : q;
    }
  }
}
