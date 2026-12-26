// Storage: `book` (currency, budgets and what they were, categories), one key per month of entries (`month:2026-12`), `trash` (what was deleted
// lately, for undo) and `imports` (the last files, for undo). The list of `month:` keys is the index of months: it is read
// without opening one, and can never disagree with them. Every change reads what it touches, works on it, and is written in
// one step only if nothing else changed it meanwhile; otherwise it starts again.
import type { WorkerCtx } from "@mini/sdk/worker";
import { ASIDE } from "./aside";
import { type Book, type Entry, readBook, readMonth, writeBook, writeMonth, MONTH_MAX, newestFirst } from "./book";
import { guessCurrency, isCurrency } from "@mini/types/currencies";
import { isMonth, monthOf, monthTitle } from "./days";

const BOOK = "book";
const TRASH = "trash";
const IMPORTS = "imports";
const MONTH = "month:";

/** How many deletes can be taken back, several at once counting as one, and the room they have together, well under the 1 MB of a stored value. */
const TRASH_MAX = 100, TRASH_BYTES = 640_000;
const TRASH_MS = 7 * 86_400_000;
const IMPORTS_MAX = 5;
const TRIES = 5;

export const refuse = (message: string, code = "invalid_input"): Error => Object.assign(new Error(message), { code });

type Values = Record<string, unknown>;

/** How much room a value takes in storage. */
export const bytesOf = (v: unknown): number => new TextEncoder().encode(JSON.stringify(v) ?? "").byteLength;

async function getMany(ctx: WorkerCtx, keys: string[]): Promise<Values> {
  const r = await ctx.cap<{ values?: Values }>("storage.kv", "getMany", { keys });
  return r.values ?? {};
}

/** The worker's `Intl` speaks English only, so without a kept currency its time zone is the best hint it has. */
function firstGuess(): string {
  try { return guessCurrency([], new Intl.DateTimeFormat().resolvedOptions().timeZone); } catch { return guessCurrency([], undefined); }
}

/** The months that have entries, newest first. */
export async function listMonths(ctx: WorkerCtx): Promise<string[]> {
  const r = await ctx.cap<{ keys?: string[] }>("storage.kv", "list", { prefix: MONTH });
  return (r.keys ?? []).map((k) => k.slice(MONTH.length)).filter(isMonth).sort().reverse();
}

/** The book, and the entries of the months asked for. */
export async function read(ctx: WorkerCtx, months: readonly string[] = []): Promise<{ book: Book; months: Map<string, Entry[]> }> {
  const values = await getMany(ctx, [BOOK, ...months.map((m) => MONTH + m)]);
  const book = readBook(values[BOOK], firstGuess());
  return { book, months: new Map(months.map((m) => [m, readMonth(values[MONTH + m], m, book.cash)])) };
}

export interface Imported {
  id: string; name: string; at: number; count: number; months: string[];
  /** Categories it brought, to take back with it while nothing else uses them. */
  made?: { id: string; name: string }[];
}
/** `set`: the same for all that were deleted together. */
interface Trashed { at: number; scale: number; entry: Entry; set?: string }

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const listIn = (v: unknown, key: string): unknown[] => { const l = isObj(v) ? v[key] : undefined; return Array.isArray(l) ? l : []; };

/** Something is kept here, and not all of the list in it was read. */
const partly = (v: unknown, key: string, read: number): boolean => v !== undefined && v !== null && !(isObj(v) && Array.isArray(v[key]) && v[key].length === read);
/** The same of the book, where a list of categories may be missing: then it has the built-in ones. */
function bookPartly(v: unknown, book: Book): boolean {
  if (v === undefined || v === null) return false;
  if (!isObj(v) || !isCurrency(v.currency)) return true;
  return v.categories !== undefined && !(Array.isArray(v.categories) && v.categories.every((c) => isObj(c) && book.categories.some((k) => k.id === c.id)));
}

function readTrash(v: unknown): Trashed[] {
  return listIn(v, "items").filter((t): t is Trashed => isObj(t) && typeof t.at === "number" && typeof t.scale === "number" && isObj(t.entry) && typeof t.entry.id === "string");
}
function readImports(v: unknown): Imported[] {
  return listIn(v, "files").filter((f): f is Imported => isObj(f) && typeof f.id === "string" && typeof f.name === "string" && typeof f.at === "number" && typeof f.count === "number" && Array.isArray(f.months) && f.months.every(isMonth)
    && (f.made === undefined || (Array.isArray(f.made) && f.made.every((c) => isObj(c) && typeof c.id === "string" && typeof c.name === "string"))));
}

/** What a change works on. Entries put into a month that was not asked for are refused, so nothing is written unread. */
export class Draft {
  book: Book;
  trash: Trashed[];
  imports: Imported[];
  readonly months = new Map<string, Entry[]>();
  private readonly touched = new Set<string>();
  /** The keys that would lose something when they are written. */
  private readonly unread = new Set<string>();

  constructor(private readonly before: Values, months: readonly string[], readonly now: number) {
    this.book = readBook(before[BOOK], firstGuess());
    for (const m of months) this.months.set(m, readMonth(before[MONTH + m], m, this.book.cash));
    if (bookPartly(before[BOOK], this.book)) this.unread.add(BOOK);
    for (const [m, entries] of this.months) if (partly(before[MONTH + m], "entries", entries.length)) this.unread.add(MONTH + m);
    this.trash = readTrash(before[TRASH]);
    this.imports = readImports(before[IMPORTS]);
  }

  private month(month: string): Entry[] {
    const entries = this.months.get(month);
    if (!entries) throw refuse("That month was not opened for the change. Try again.", "internal");
    this.touched.add(month);
    return entries;
  }

  find(fits: (e: Entry) => boolean): Entry | undefined {
    for (const entries of this.months.values()) { const e = entries.find(fits); if (e) return e; }
    return undefined;
  }

  put(e: Entry): void {
    const entries = this.month(monthOf(e.date));
    if (entries.length >= MONTH_MAX) throw refuse(`${monthTitle(monthOf(e.date))} is full: a month holds up to ${MONTH_MAX} entries.`, "conflict");
    entries.push(e);
  }

  take(e: Entry): void {
    const entries = this.month(monthOf(e.date));
    entries.splice(entries.findIndex((x) => x.id === e.id), 1);
  }

  /** Keeps a deleted entry for a while, so it can come back. */
  bin(e: Entry): void { this.keep([{ at: this.now, scale: this.book.cash.scale, entry: e }]); }

  /** The same for several that were deleted together: they are kept, and leave the trash, as one. */
  binAll(entries: readonly Entry[], set: string): void {
    if (!this.keep(entries.map((entry) => ({ at: this.now, scale: this.book.cash.scale, entry, set })))) throw refuse("These are too many to delete at once, as they could not all be brought back. Choose fewer.");
  }

  /** Puts them on top and lets the oldest deletes go, each of them whole. False when even the new ones have no room. */
  private keep(fresh: readonly Trashed[]): boolean {
    const deletes: Trashed[][] = [];
    for (const t of [...fresh, ...this.trash]) {
      if (t.at <= this.now - TRASH_MS) continue;
      const last = deletes[deletes.length - 1];
      if (t.set !== undefined && last?.[0]?.set === t.set) last.push(t); else deletes.push([t]);
    }
    let room = TRASH_BYTES;
    const kept = deletes.slice(0, TRASH_MAX), end = kept.findIndex((d) => { room -= bytesOf(d); return room < 0; });
    this.trash = (end < 0 ? kept : kept.slice(0, end)).flat();
    return end !== 0;
  }

  /** The ids of all that were deleted together. */
  inTrash(set: string): string[] { return this.trash.flatMap((t) => (t.set === set ? [t.entry.id] : [])); }

  fromTrash(id: string): Entry | undefined {
    const t = this.trash.find((x) => x.entry.id === id);
    if (!t) return undefined;
    this.trash = this.trash.filter((x) => x !== t);
    const [entry] = readMonth({ scale: t.scale, entries: [t.entry] }, monthOf(String(t.entry.date)), this.book.cash);
    return entry;
  }

  imported(f: Imported): void { this.imports = [f, ...this.imports.filter((x) => x.id !== f.id)].slice(0, IMPORTS_MAX); }

  /** The write, holding only what changed. */
  batch(): Values {
    const checks: Values = {}, entries: Values = {}, deleteKeys: string[] = [];
    const set = (key: string, value: unknown): void => {
      if (JSON.stringify(this.before[key]) !== JSON.stringify(value)) entries[key] = value;
    };
    for (const key of [BOOK, TRASH, IMPORTS, ...[...this.months.keys()].map((m) => MONTH + m)]) {
      checks[key] = Object.hasOwn(this.before, key) ? { present: true, value: this.before[key] } : { present: false };
    }
    set(BOOK, writeBook({ ...this.book, decided: true }));
    if (this.trash.length || this.before[TRASH]) set(TRASH, { v: 1, items: this.trash });
    if (this.imports.length || this.before[IMPORTS]) set(IMPORTS, { v: 1, files: this.imports });
    for (const m of this.touched) {
      const list = this.months.get(m) ?? [];
      if (list.length) set(MONTH + m, writeMonth(list.sort(newestFirst), this.book.cash));
      else if (Object.hasOwn(this.before, MONTH + m)) deleteKeys.push(MONTH + m);
    }
    // What could not be read whole is put aside as it was, in the same step that writes over it.
    for (const key of this.unread) if (Object.hasOwn(entries, key) || deleteKeys.includes(key)) entries[`${ASIDE}${key}:${this.now}`] = this.before[key];
    return { checks, entries, deleteKeys };
  }
}

/** What was deleted and imported lately, without changing anything. */
export async function look<T>(ctx: WorkerCtx, work: (d: Pick<Draft, "trash" | "imports">) => T): Promise<T> {
  return work(new Draft(await getMany(ctx, [BOOK, TRASH, IMPORTS]), [], Date.now()));
}

/** Runs `work` on the months it needs and writes the result in one step. `work` may run again, so it must not keep anything outside. */
export async function change<T>(ctx: WorkerCtx, months: readonly string[], work: (d: Draft) => T): Promise<T> {
  const wanted = [...new Set(months)];
  for (let i = 0; i < TRIES; i++) {
    const draft = new Draft(await getMany(ctx, [BOOK, TRASH, IMPORTS, ...wanted.map((m) => MONTH + m)]), wanted, Date.now());
    const out = work(draft);
    const r = await ctx.cap<{ swapped?: boolean }>("storage.kv", "compareExchangeMany", draft.batch());
    if (r.swapped) return out;
  }
  throw refuse("Your entries were changed from another place at the same moment. Try again.", "conflict");
}

/** How many months are read at a time when all of them are looked through. */
const STEP = 24;

/** Goes through all months, or those `wanted`, newest first, until `see` answers true: "done". */
export async function eachMonth(ctx: WorkerCtx, see: (month: string, entries: Entry[]) => unknown, wanted: (month: string) => boolean = () => true): Promise<void> {
  const all = (await listMonths(ctx)).filter(wanted);
  for (let i = 0; i < all.length; i += STEP) {
    const { months } = await read(ctx, all.slice(i, i + STEP));
    for (const [m, entries] of months) if (see(m, entries) === true) return;
  }
}

/** The entry that fits, wherever it is. */
export async function lookFor(ctx: WorkerCtx, fits: (e: Entry) => boolean): Promise<Entry | undefined> {
  let found: Entry | undefined;
  await eachMonth(ctx, (_m, entries) => { found = entries.find(fits); return !!found; });
  return found;
}
