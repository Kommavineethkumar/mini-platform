// Storage: `book` (the person's details, the next number, the usual tax), `clients`, one key per invoice (`inv:<id>`), one key per
// year with a short row of each of its invoices (`year:2026`) that the list, the totals and the widget read instead of opening
// them, `logo:<id>`, `repeat:<id>` for each repeating invoice
// (repeatStore.ts), those of quotes (quoteStore.ts) and credit notes (creditStore.ts), `moneyin:<payment id>` for a payment that was added to Spending (moneyIn.ts), and `undo:<token>` for what can be taken back. Every write raises `book.rev` and is made in one step only if
// `book` is still what was read, so two changes at the same moment can neither take the same number nor lose each other.
import type { WorkerCtx } from "@mini/sdk/worker";
import { guessCurrency, isCurrency } from "@mini/types/currencies";
import { dayOf, yearOf } from "./days";
import { type Client, type Details, DUE_DAYS_MAX, type Invoice, isObj, listOf, monthEndIn, NO_DETAILS, readClients, readCredited, readDetails, readInvoice, readPayments, readRows, readTaxes, type Row, rowOf } from "./invoice";
import { canCount, freeFrom, numberKey, upcomingFor, upcomingMissed } from "./numbers";
import type { Tax } from "./sums";

const BOOK = "book", CLIENTS = "clients", INVOICE = "inv:", YEAR = "year:", LOGO = "logo:", UNDO = "undo:";
/** Rows of a year stay well under the 1 MB a stored value may have. */
const YEAR_MAX = 2000;
const UNDO_KEPT = 12;
const TRIES = 5;
const DUE_DAYS = 14;

export const refuse = (message: string, code = "invalid_input"): Error => Object.assign(new Error(message), { code });

export interface Book {
  v: 1; rev: number;
  details: Details;
  dueDays: number;
  /** In place of the days. */
  dueEndOfNextMonth?: true;
  currency: string;
  /** The currency was chosen or kept, not guessed. */
  decided: boolean;
  /** What the next invoice gets. */
  next: string;
  /** Numbers of deleted invoices that had gone out: they are never given again. Keys, as `numberKey` makes them. */
  gone: string[];
  taxes: Tax[];
  inclusive: boolean;
}

export type Usual = Pick<Book, "taxes" | "inclusive">;
export const usualOf = ({ taxes, inclusive }: Usual): Usual => ({ taxes, inclusive });

/** A change that can be taken back: each invoice as it was (null: not there), and the rev it has now. */
export interface Undoable { invoices: { id: string; was: Invoice | null; rev: number | null }[]; next: { was: string; now: string }; /** Clients kept for the first time with it. */ newClients: string[]; setup?: Pick<Book, "details" | "dueDays" | "dueEndOfNextMonth" | "currency" | "next">; client?: Client; /** A kept client whose details changed: as it was (null: not kept), and as it is since. */ kept?: { was: Client | null; now: Client }; /** What this change left for the next invoice (what a client had last, the usual tax), as it was and as it is since. */ last?: { clients: { was: Client; now: Client }[]; usual?: { was: Usual; now: Usual } }; /** Repeating invoices, as repeatStore.ts keeps them. */ repeats?: { id: string; was: unknown; rev: number | null }[]; /** Quotes that changed with it, as quoteStore.ts writes and reads them. */ quotes?: unknown; /** Credit notes, as creditStore.ts does. */ credits?: unknown }

/** The worker's `Intl` speaks English only, so without a kept currency its time zone is the best hint it has. */
function firstGuess(): string {
  try { return guessCurrency([], new Intl.DateTimeFormat().resolvedOptions().timeZone); } catch { return guessCurrency([], undefined); }
}

function readBook(v: unknown, today: string): Book {
  const b = isObj(v) ? v : {}, next = typeof b.next === "string" && canCount(b.next) ? b.next : `${yearOf(today)}-001`;
  const days = b.dueDays, known = isCurrency(b.currency);
  return {
    v: 1, rev: typeof b.rev === "number" ? b.rev : 0, details: isObj(b.details) ? readDetails(b.details) : NO_DETAILS,
    dueDays: typeof days === "number" && Number.isInteger(days) && days >= 0 && days <= DUE_DAYS_MAX ? days : DUE_DAYS, ...monthEndIn(b),
    currency: isCurrency(b.currency) ? b.currency : firstGuess(), decided: known, next,
    gone: Array.isArray(b.gone) ? b.gone.filter((g): g is string => typeof g === "string") : [], taxes: readTaxes(b.taxes), inclusive: b.inclusive === true,
  };
}

/** Money papers are never begun again over something that could not be read: it is left as it is, and the person is told. */
export function whole(v: unknown, what: string, fits: (v: Record<string, unknown>) => boolean): unknown {
  if (v === undefined || v === null || (isObj(v) && fits(v))) return v;
  throw refuse(`${what} could not be read. Nothing was changed, and what was kept is still there. An update of Invoices, or a backup, may bring it back.`, "conflict");
}
const wholeBook = (v: unknown): unknown => whole(v, "Your details", (b) => isCurrency(b.currency));
const wholeClients = (v: unknown): unknown => whole(v, "Your clients", (c) => Array.isArray(c.list));
const wholeYear = (y: Pair): unknown => whole(y.value, `Your list of invoices for ${y.key.slice(YEAR.length)}`, (r) => Array.isArray(r.rows));

/** The rows of a stored list that cannot be read: they go along with it as they are. */
export const oddIn = (v: unknown, field: string, reads: (one: Record<string, unknown>) => readonly unknown[]): unknown[] => {
  const list = isObj(v) ? v[field] : undefined;
  return Array.isArray(list) ? list.filter((x) => !reads({ [field]: [x] }).length) : [];
};
/** What a change left alone stays as it stands in storage, whether or not it can be read. */
export function over(kept: unknown, was: object, now: object): Record<string, unknown> {
  const before = was as Record<string, unknown>, out: Record<string, unknown> = { ...now };
  for (const [k, v] of Object.entries(isObj(kept) ? kept : {})) if (v !== undefined && v !== null && JSON.stringify(before[k]) === JSON.stringify(out[k])) out[k] = v;
  return out;
}
/** Each of `now` as it is written over the one with its id in the stored list: what this version does not know of it goes along. */
function eachOver<T extends { id: string }>(stored: unknown, was: readonly T[], now: readonly T[]): unknown[] {
  const kept = new Map(listOf(stored).map((x) => [x.id, x])), read = new Map(was.map((x) => [x.id, x]));
  return now.map((x) => { const old = read.get(x.id); return old ? over(kept.get(x.id), old, x) : x; });
}
/** An invoice as it is written over `kept`. A payment in it that cannot be read goes along. */
function invoiceOver(kept: unknown, now: Invoice): unknown {
  const was = readInvoice(kept);
  if (!was) return now;
  const out = over(kept, was, now), odd = oddIn(kept, "payments", (one) => readInvoice({ ...was, ...one })?.payments ?? []);
  return JSON.stringify(was.payments) === JSON.stringify(now.payments) ? out : { ...out, payments: [...eachOver(isObj(kept) ? kept.payments : undefined, was.payments, now.payments), ...odd] };
}
export const isWhole = (v: Record<string, unknown>): boolean => Array.isArray(v.lines) && (v.payments === undefined || v.payments === null || Array.isArray(v.payments)) && allRead(v.credits, readCredited) && allRead(v.refunds, readPayments);
/** What is owed cannot be known with a credit note, or something given back, that cannot be read. */
const allRead = (v: unknown, reads: (v: unknown) => readonly unknown[]): boolean => v === undefined || v === null || (Array.isArray(v) && reads(v).length === v.length);

export type Pair = { key: string; value: unknown };
export const under = async (ctx: WorkerCtx, prefix: string): Promise<Pair[]> => (await ctx.cap<{ entries?: Pair[] }>("storage.kv", "getPrefix", { prefix, limit: 500 })).entries ?? [];
export async function getMany(ctx: WorkerCtx, keys: string[]): Promise<Record<string, unknown>> {
  return (await ctx.cap<{ values?: Record<string, unknown> }>("storage.kv", "getMany", { keys })).values ?? {};
}

export interface Shelf { book: Book; rows: Row[] }

/** The book and a row of every invoice, in no order. */
export async function read(ctx: WorkerCtx, today: string): Promise<Shelf> {
  const [values, years] = await Promise.all([getMany(ctx, [BOOK]), under(ctx, YEAR)]);
  return { book: readBook(wholeBook(values[BOOK]), today), rows: years.flatMap((y) => readRows(wholeYear(y))) };
}
export const clients = async (ctx: WorkerCtx): Promise<Client[]> => readClients(wholeClients((await getMany(ctx, [CLIENTS]))[CLIENTS]));
/** How many keys one read may name. */
const AT_ONCE = 500;
/** The records with these ids. One that cannot be read is left out. */
export async function many<T>(ctx: WorkerCtx, prefix: string, ids: readonly string[], reads: (v: unknown) => T | null): Promise<T[]> {
  const out: T[] = [];
  for (let i = 0; i < ids.length; i += AT_ONCE) {
    const part = ids.slice(i, i + AT_ONCE), values = await getMany(ctx, part.map((id) => prefix + id));
    for (const id of part) { const one = reads(values[prefix + id]); if (one) out.push(one); }
  }
  return out;
}
export const manyInvoices = (ctx: WorkerCtx, ids: readonly string[]): Promise<Invoice[]> => many(ctx, INVOICE, ids, readInvoice);
export const invoice = async (ctx: WorkerCtx, id: string): Promise<Invoice | null> => readInvoice((await getMany(ctx, [INVOICE + id]))[INVOICE + id]);
export const logo = async (ctx: WorkerCtx, id: string): Promise<string | null> => { const v = (await getMany(ctx, [LOGO + id]))[LOGO + id]; return typeof v === "string" ? v : null; };
/** A logo is kept by itself and never replaced: an invoice that went out keeps the one that was on it. */
export const keepLogo = (ctx: WorkerCtx, id: string, data: string): Promise<unknown> => ctx.cap("storage.kv", "set", { key: LOGO + id, value: data });

/** What a change works on. */
export class Draft {
  readonly rev: number;
  book: Book;
  clients: Client[];
  private readonly years = new Map<string, Row[]>();
  private readonly touched = new Set<string>();
  private readonly was = new Map<string, Invoice | null>();
  /** The invoices of this change as they are stored. */
  private readonly kept = new Map<string, unknown>();
  private readonly oddRows = new Map<string, unknown[]>();
  private readonly now = new Map<string, Invoice | null>();
  private readonly nextWas: string;
  private readonly bookWas: Book;
  private readonly clientsWas: ReadonlyMap<string, Client>;
  private undo: { token: string; value: unknown } | null = null;
  spent: string | null = null;
  /** What else is written in the same step: records with keys of their own, as quotes and repeating invoices have. */
  readonly beside: { entries: Record<string, unknown>; deleteKeys: string[] } = { entries: {}, deleteKeys: [] };

  constructor(private readonly ctx: WorkerCtx, private readonly before: Record<string, unknown>, years: readonly Pair[], readonly today: string) {
    this.book = readBook(wholeBook(before[BOOK]), today);
    this.bookWas = JSON.parse(JSON.stringify(this.book)) as Book;
    this.rev = this.book.rev + 1;
    this.nextWas = this.book.next;
    this.clients = readClients(wholeClients(before[CLIENTS]));
    this.clientsWas = new Map(this.clients.map((c) => [c.id, c]));
    for (const y of years) { this.years.set(y.key, readRows(wholeYear(y))); this.oddRows.set(y.key, oddIn(y.value, "rows", readRows)); }
  }

  /** Records of another kind as they are stored. A change in between is seen, since every write also changes the book. */
  under(prefix: string): Promise<Pair[]> { return under(this.ctx, prefix); }

  rows(): Row[] { return [...this.years.values()].flat(); }

  async get(id: string): Promise<Invoice | null> {
    const now = this.now.get(id);
    if (now !== undefined) return now;
    const known = this.was.get(id);
    if (known) return known;
    const stored = (await getMany(this.ctx, [INVOICE + id]))[INVOICE + id], kept = readInvoice(stored);
    if (kept) whole(stored, `Invoice ${kept.number}`, isWhole);
    this.kept.set(id, stored);
    this.was.set(id, kept);
    return kept;
  }

  /** Every number that may not be given: those on other invoices, and those that went out and were deleted. */
  used(except?: string): Set<string> { return new Set([...this.rows().filter((r) => r.id !== except).map((r) => numberKey(r.number)), ...[...this.oddRows.values()].flat().flatMap((r) => (isObj(r) && typeof r.number === "string" ? [numberKey(r.number)] : [])), ...this.book.gone]); }

  private unlist(id: string): void {
    for (const [key, rows] of this.years) {
      const at = rows.findIndex((r) => r.id === id);
      if (at >= 0) { rows.splice(at, 1); this.touched.add(key); }
    }
  }

  /** `rev`: its own number again, for one that is as it was then. No number is given twice, so the change before can be taken back next. */
  put(inv: Invoice, rev = this.rev): Invoice {
    const kept = { ...inv, rev }, key = YEAR + yearOf(inv.date);
    this.unlist(inv.id);
    const rows = this.years.get(key) ?? [];
    if (rows.length >= YEAR_MAX) throw refuse(`${yearOf(inv.date)} is full: a year holds up to ${YEAR_MAX} invoices.`, "conflict");
    rows.push(rowOf(kept));
    this.years.set(key, rows);
    this.touched.add(key);
    if (!this.was.has(inv.id)) this.was.set(inv.id, null);
    this.now.set(inv.id, kept);
    return kept;
  }

  /** Keeps a mark on it that is no change of the invoice: its rev stays. */
  note(inv: Invoice): void { this.now.set(inv.id, inv); }

  drop(inv: Invoice): void { this.unlist(inv.id); this.now.set(inv.id, null); }

  /** What the next invoice gets when it is of this day. */
  upcoming(day = this.today): string { return upcomingFor(this.book.next, day, this.today, this.book.currency, this.used()); }

  /** What a draft that repeats gets for `day`, which may have gone by. */
  upcomingMissed(day: string): string { return upcomingMissed(this.book.next, day, this.today, this.book.currency, this.used()); }

  /** The next number is one that nothing has. */
  settleNext(): void { this.book.next = freeFrom(this.book.next, this.used()); }

  private lastBack(): Pick<Undoable, "last"> {
    const list = this.clients.flatMap((now) => { const was = this.clientsWas.get(now.id); return was && JSON.stringify(was) !== JSON.stringify(now) ? [{ was, now }] : []; }), was = usualOf(this.bookWas), now = usualOf(this.book), other = JSON.stringify(was) !== JSON.stringify(now);
    return list.length || other ? { last: { clients: list, ...(other ? { usual: { was, now } } : {}) } } : {};
  }

  /** Keeps how to take this change back, and answers with the token. Called once the change is made. */
  remember(more: Pick<Undoable, "setup" | "client" | "kept" | "repeats" | "quotes" | "credits"> = {}): string {
    const token = `${Date.now().toString(36).padStart(9, "0")}${crypto.randomUUID().slice(0, 6)}`;
    const value: Undoable = { invoices: [...this.now].map(([id, inv]) => ({ id, was: this.was.get(id) ?? null, rev: inv?.rev ?? null })), next: { was: this.nextWas, now: this.book.next }, newClients: this.clients.filter((c) => !this.clientsWas.has(c.id)).map((c) => c.name), ...this.lastBack(), ...more };
    this.undo = { token, value };
    return token;
  }

  async batch(): Promise<Record<string, unknown>> {
    const entries: Record<string, unknown> = { [BOOK]: { ...over(this.before[BOOK], this.bookWas, this.book), rev: this.rev }, ...this.beside.entries }, deleteKeys: string[] = [...this.beside.deleteKeys];
    const list = { v: 1, list: [...eachOver(isObj(this.before[CLIENTS]) ? this.before[CLIENTS].list : undefined, readClients(this.before[CLIENTS]), this.clients), ...oddIn(this.before[CLIENTS], "list", readClients)] };
    if (this.clients.length || this.before[CLIENTS]) entries[CLIENTS] = list;
    for (const key of this.touched) { const rows = [...(this.years.get(key) ?? []), ...(this.oddRows.get(key) ?? [])]; if (rows.length) entries[key] = { v: 1, rows }; else deleteKeys.push(key); }
    for (const [id, inv] of this.now) if (inv) entries[INVOICE + id] = invoiceOver(this.kept.get(id), inv); else deleteKeys.push(INVOICE + id);
    if (this.spent) deleteKeys.push(UNDO + this.spent);
    if (this.undo) {
      entries[UNDO + this.undo.token] = this.undo.value;
      // Tokens begin with the time, so the oldest come first.
      const { keys = [] } = await this.ctx.cap<{ keys?: string[] }>("storage.kv", "list", { prefix: UNDO });
      deleteKeys.push(...[...keys].sort().slice(0, Math.max(0, keys.length + 1 - UNDO_KEPT)));
    }
    return { checks: { [BOOK]: Object.hasOwn(this.before, BOOK) ? { present: true, value: this.before[BOOK] } : { present: false } }, entries, deleteKeys: [...new Set(deleteKeys)] };
  }

  async undoable(token: string): Promise<Undoable | null> {
    const v = (await getMany(this.ctx, [UNDO + token]))[UNDO + token];
    if (!isObj(v) || !isObj(v.next)) return null;
    const setup = isObj(v.setup) ? v.setup : null, [client] = readClients({ list: [v.client] }), kept = isObj(v.kept) ? v.kept : {}, [now] = readClients({ list: [kept.now] }), [was = null] = readClients({ list: [kept.was] });
    const last = isObj(v.last) ? v.last : null, usual = last && isObj(last.usual) ? last.usual : null, usualIn = (u: unknown): Usual => (isObj(u) ? { taxes: readTaxes(u.taxes), inclusive: u.inclusive === true } : { taxes: [], inclusive: false });
    const keptBook = setup && readBook(setup, dayOf(new Date()));
    return {
      invoices: listOf(v.invoices).map((i) => ({ id: String(i.id), was: readInvoice(i.was), rev: typeof i.rev === "number" ? i.rev : null })),
      next: { was: String(v.next.was), now: String(v.next.now) }, newClients: Array.isArray(v.newClients) ? v.newClients.filter((n): n is string => typeof n === "string") : [],
      ...(keptBook ? { setup: { details: keptBook.details, dueDays: keptBook.dueDays, ...monthEndIn({ ...keptBook }), currency: keptBook.currency, next: keptBook.next } } : {}), ...(client ? { client } : {}), ...(now ? { kept: { was, now } } : {}),
      ...(last ? { last: { clients: listOf(last.clients).flatMap((c) => { const [a] = readClients({ list: [c.was] }), [b] = readClients({ list: [c.now] }); return a && b ? [{ was: a, now: b }] : []; }), ...(usual ? { usual: { was: usualIn(usual.was), now: usualIn(usual.now) } } : {}) } } : {}), ...(v.quotes === undefined ? {} : { quotes: v.quotes }), ...(v.credits === undefined ? {} : { credits: v.credits }),
      ...(Array.isArray(v.repeats) ? { repeats: listOf(v.repeats).map((r) => ({ id: String(r.id), was: r.was ?? null, rev: typeof r.rev === "number" ? r.rev : null })) } : {}),
    };
  }
}

/** Runs `work` and writes the result in one step. `work` may run again, so it must not keep anything outside. */
export async function change<T>(ctx: WorkerCtx, today: string, work: (d: Draft) => Promise<T> | T): Promise<T> {
  for (let i = 0; i < TRIES; i++) {
    const before = await getMany(ctx, [BOOK, CLIENTS]), d = new Draft(ctx, before, await under(ctx, YEAR), today);
    const out = await work(d);
    const r = await ctx.cap<{ swapped?: boolean }>("storage.kv", "compareExchangeMany", await d.batch());
    if (r.swapped) return out;
  }
  throw refuse("Your invoices were changed from another place at the same moment. Try again.", "conflict");
}
