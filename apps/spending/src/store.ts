// Storage: `book` (currency, budgets and what they were, categories), one key per month of entries (`month:2026-12`, and
// more beside it where a month is very large: parts.ts), `trash` (what was deleted
// lately, for undo), `bins` (the deletes too large for that; what each of their steps took out is under `bin:`) and `imports`
// (the last files, for undo). The list of `month:` keys is the index of months: it is read
// without opening one, and can never disagree with them. Every change reads what it touches, works on it, and is written in
// one step only if nothing else changed it meanwhile; otherwise it starts again.
import type { WorkerCtx } from "@mini/sdk/worker";
import { ASIDE } from "./aside";
import { Beside, type Book, bookOver, type Entry, entriesOf, readBook, readMonth, writeBook, writeMonth, MONTH_MAX, newestFirst } from "./book";
import { guessCurrency, isCurrency } from "@mini/types/currencies";
import { isMonth, monthOf, monthTitle } from "./days";
import { BINS_MAX, STEP_BYTES, TRASH_BYTES, TRASH_MAX, TRASH_MS } from "./limits";
import { bytesOf, MONTH, moreKeys, partKey, readParts, spread } from "./parts";

export const BOOK = "book";
const TRASH = "trash";
const IMPORTS = "imports";
const BINS = "bins", BIN = "bin:";
/** The most keys storage reads in one go. */
const KEYS_MAX = 500;

const IMPORTS_MAX = 5;
const TRIES = 5;
/** The most values of old deletes that go in one write, which names no more than 500 keys. What is left goes with the next one. */
const OLD_MAX = 100;

export const refuse = (message: string, code = "invalid_input"): Error => Object.assign(new Error(message), { code });
const TOO_MUCH = { reason: "too_much" };
/** More than one write takes. The same in smaller steps is no problem. */
export const tooMuch = (): Error => Object.assign(refuse("That is too much to change in one go, so nothing was changed. Do it with fewer entries at a time.", "conflict"), { detail: TOO_MUCH });
export const isTooMuch = (e: unknown): boolean => (e as { detail?: { reason?: unknown } } | null)?.detail?.reason === TOO_MUCH.reason;

type Values = Record<string, unknown>;

export async function getMany(ctx: WorkerCtx, keys: string[]): Promise<Values> {
  const out: Values = {};
  for (let i = 0; i < keys.length; i += KEYS_MAX) Object.assign(out, (await ctx.cap<{ values?: Values }>("storage.kv", "getMany", { keys: keys.slice(i, i + KEYS_MAX) })).values);
  return out;
}
/** What is kept under the keys, with all there is of the months. */
async function load(ctx: WorkerCtx, keys: readonly string[], months: readonly string[]): Promise<Values> {
  const values = await getMany(ctx, [...keys, ...months.map((m) => partKey(m, 0))]), more = months.flatMap((m) => moreKeys(values[partKey(m, 0)], m));
  return more.length ? { ...values, ...await getMany(ctx, more) } : values;
}

/** The worker's `Intl` speaks English only, so without a kept currency its time zone is the best hint it has. */
function firstGuess(): string {
  try { return guessCurrency([], new Intl.DateTimeFormat().resolvedOptions().timeZone); } catch { return guessCurrency([], undefined); }
}

/** The book as it is kept, among other values. */
export const bookFrom = (values: Values): Book => readBook(values[BOOK], firstGuess());
export const listKeys = async (ctx: WorkerCtx, prefix: string): Promise<string[]> => (await ctx.cap<{ keys?: string[] }>("storage.kv", "list", { prefix })).keys ?? [];

/** The months that have entries, newest first. */
export async function listMonths(ctx: WorkerCtx): Promise<string[]> {
  return (await listKeys(ctx, MONTH)).map((k) => k.slice(MONTH.length)).filter(isMonth).sort().reverse();
}

/** How many months are read at a time: the few when they hold a lot, as a script has only so much room, and the many when they hold little. Many full ones after light ones still have to fit. */
const FEW = 3, MANY = 8, A_LOT = 4000;

/** Reads the months in their order, some at a time, until `see` answers true: "done". Answers with the book. */
async function inTurn(ctx: WorkerCtx, months: readonly string[], see: (month: string, entries: Entry[]) => unknown): Promise<Book> {
  let book: Book | undefined, n = FEW;
  for (let i = 0; !book || i < months.length;) {
    const some = months.slice(i, i + n), values = await load(ctx, book ? [] : [BOOK], some);
    book ??= readBook(values[BOOK], firstGuess());
    let count = 0;
    for (const m of some) { const { entries } = readParts(values, m, book.cash); count += entries.length; if (see(m, entries) === true) return book; }
    i += n;
    n = count > A_LOT ? FEW : Math.min(MANY, n * 2);
  }
  return book;
}

/** The book, and the entries of the months asked for. */
export async function read(ctx: WorkerCtx, months: readonly string[] = []): Promise<{ book: Book; months: Map<string, Entry[]> }> {
  const out = new Map<string, Entry[]>(), book = await inTurn(ctx, months, (m, entries) => { out.set(m, entries); });
  return { book, months: out };
}

export interface Imported {
  id: string; name: string; at: number; count: number; months: string[];
  /** Categories it brought, to take back with it while nothing else uses them. */
  made?: { id: string; name: string }[];
  /** How many payments that came in it brought (income.ts), beside the `count` entries. */
  came?: number;
}
/** `set`: the same for all that were deleted together. */
interface Trashed { at: number; scale: number; entry: Entry; set?: string }
/** What one step of a large delete took out: `n` names its value. */
export interface BinStep { n: number; months: string[]; count: number }
/** A delete too large for the trash. Every write that touches one of its values writes this list too, so checking the list is enough.
 *  `cats`: the categories its entries were in. */
export interface Bin { set: string; at: number; steps: BinStep[]; cats: string[] }
/** Where deleted entries are kept: a step of a large delete, or without one in the trash. */
export interface Kept extends Omit<BinStep, "n"> { n?: number }

export const fullWords = (month: string): string => `${monthTitle(month)} is full: a month holds up to ${MONTH_MAX} entries.`;
const isObj = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const listIn = (v: unknown, key: string): unknown[] => { const l = isObj(v) ? v[key] : undefined; return Array.isArray(l) ? l : []; };

/** Something is kept here, and not all of the list in it was read. */
export const partly = (v: unknown, key: string, read: number): boolean => v !== undefined && v !== null && !(isObj(v) && Array.isArray(v[key]) && v[key].length === read);
/** The same of the book, where a list of categories may be missing: then it has the built-in ones. */
export function bookPartly(v: unknown, book: Book): boolean {
  if (v === undefined || v === null) return false;
  if (!isObj(v) || !isCurrency(v.currency)) return true;
  return v.categories !== undefined && !(Array.isArray(v.categories) && v.categories.every((c) => isObj(c) && book.categories.some((k) => k.id === c.id)));
}

function readTrash(v: unknown): Trashed[] {
  return listIn(v, "items").filter((t): t is Trashed => isObj(t) && typeof t.at === "number" && typeof t.scale === "number" && isObj(t.entry) && typeof t.entry.id === "string");
}
function readImports(v: unknown): Imported[] {
  return listIn(v, "files").filter((f): f is Imported => isObj(f) && typeof f.id === "string" && typeof f.name === "string" && typeof f.at === "number" && typeof f.count === "number" && Array.isArray(f.months) && f.months.every(isMonth)
    && (f.came === undefined || isCount(f.came)) && (f.made === undefined || (Array.isArray(f.made) && f.made.every((c) => isObj(c) && typeof c.id === "string" && typeof c.name === "string"))));
}

const isCount = (v: unknown): v is number => typeof v === "number" && Number.isInteger(v) && v >= 0;
function readBins(v: unknown): Bin[] {
  return listIn(v, "sets").filter((b): b is Bin => isObj(b) && typeof b.set === "string" && typeof b.at === "number" && Array.isArray(b.cats) && Array.isArray(b.steps) && b.steps.every((s) => isObj(s) && isCount(s.n) && isCount(s.count) && Array.isArray(s.months) && s.months.every(isMonth)));
}
export const binKey = (set: string, n: number): string => `${BIN}${set}:${n}`;
/** The categories an entry needs: its own, and for a part that of the whole one. */
const catsOf = (e: Entry): string[] => [e.cat, ...(e.part?.whole ? [e.part.whole.cat] : [])];

/** What a change works on. Entries put into a month that was not asked for are refused, so nothing is written unread. */
export class Draft {
  book: Book;
  bins: Bin[];
  imports: Imported[];
  private kept: Trashed[];
  /** The trash is large: it is only sent along where the change looked at it. */
  private saw = false;
  /** Values of `bin:` keys to write, or undefined to delete. */
  private readonly binned = new Map<string, unknown>();
  readonly months = new Map<string, Entry[]>();
  private readonly touched = new Set<string>();
  /** Which of a month's values each entry was in, how many each had, and the entries that were put in since. */
  private readonly was = new Map<string, { at: Map<string, number>; counts: number[] }>();
  private readonly fresh = new Set<string>();
  /** For those that come back: which of the month's values they were in. */
  private readonly cameFrom = new Map<string, number>();
  /** The keys that would lose something when they are written. */
  private readonly unread = new Set<string>();
  /** What stands in the entries that a newer version wrote, and in the book. */
  private readonly beside = new Beside();
  private readonly bookNow: (now: Book) => Values;
  private readonly binsWas: Bin[];
  private readonly importsWas: Imported[];

  constructor(private readonly before: Values, months: readonly string[], readonly now: number) {
    this.book = readBook(before[BOOK], firstGuess());
    for (const m of months) {
      const { entries, parts } = readParts(before, m, this.book.cash), at = new Map<string, number>();
      parts.forEach((list, i) => { for (const e of list) at.set(e.id, i); this.beside.noteAll(entriesOf(before[partKey(m, i)]), list); if (partly(before[partKey(m, i)], "entries", list.length)) this.unread.add(partKey(m, i)); });
      this.months.set(m, entries);
      this.was.set(m, { at, counts: parts.map((list) => list.length) });
    }
    if (bookPartly(before[BOOK], this.book)) { this.unread.add(BOOK); this.bookNow = writeBook; } else this.bookNow = bookOver(before[BOOK], this.book);
    this.kept = readTrash(before[TRASH]);
    this.bins = this.binsWas = readBins(before[BINS]);
    this.imports = this.importsWas = readImports(before[IMPORTS]);
    for (const [key, list] of [[TRASH, "items"], [BINS, "sets"], [IMPORTS, "files"]] as const) if (before[key] !== undefined && before[key] !== null && !(isObj(before[key]) && Array.isArray(before[key][list]))) this.unread.add(key);
  }

  get trash(): Trashed[] { this.saw = true; return this.kept; }
  set trash(items: Trashed[]) { this.saw = true; this.kept = items; }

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

  /** `part`: for one that comes back, which of the month's values it was in. */
  put(e: Entry, part = 0): void {
    const entries = this.month(monthOf(e.date));
    if (entries.length >= MONTH_MAX) throw refuse(fullWords(monthOf(e.date)), "conflict");
    entries.push(e);
    this.fresh.add(e.id);
    if (part) this.cameFrom.set(e.id, part);
  }

  /** How many more a month takes. */
  roomIn(month: string): number { return MONTH_MAX - (this.months.get(month)?.length ?? 0); }

  take(e: Entry): void {
    const entries = this.month(monthOf(e.date));
    entries.splice(entries.findIndex((x) => x.id === e.id), 1);
  }

  takeAll(some: readonly Entry[]): void {
    const ids = new Set(some.map((e) => e.id));
    for (const m of new Set(some.map((e) => monthOf(e.date)))) this.months.set(m, this.month(m).filter((e) => !ids.has(e.id)));
  }

  /** The entries of the opened months that fit, from as many of the months' values as `room` takes, and up to `most` bytes of them.
   *  `rest`: there are more. */
  pick(fits: (e: Entry) => boolean, room = STEP_BYTES, most = Number.POSITIVE_INFINITY): { some: Entry[]; rest: boolean } {
    const some: Entry[] = [];
    let rest = false;
    for (const [m, entries] of this.months) {
      const at = this.was.get(m)?.at, byPart = new Map<number, Entry[]>();
      for (const e of entries) if (fits(e)) { const part = at?.get(e.id) ?? 0, list = byPart.get(part); if (list) list.push(e); else byPart.set(part, [e]); }
      for (const [part, hits] of byPart) {
        const size = bytesOf(this.before[partKey(m, part)]), own = most === Number.POSITIVE_INFINITY ? 0 : bytesOf(hits);
        if (some.length && (size > room || own > most)) { rest = true; continue; }
        room -= size;
        most -= own;
        some.push(...hits);
      }
    }
    return { some, rest };
  }

  /** Keeps a deleted entry for a while, so it can come back. */
  bin(e: Entry): void { this.keep([{ at: this.now, scale: this.book.cash.scale, entry: e }]); }

  /** The same for several that were deleted together: they are kept, and leave the trash, as one. */
  binAll(entries: readonly Entry[], set: string): void {
    if (!this.keep(entries.map((entry) => ({ at: this.now, scale: this.book.cash.scale, entry, set })))) throw tooMuch();
  }

  /** The same for one step of a delete too large for the trash, in the same write that takes them out of their month. */
  binStep(entries: readonly Entry[], set: string): void {
    const was = this.bins.find((b) => b.set === set), steps = was?.steps ?? [], n = Math.max(-1, ...steps.map((s) => s.n)) + 1;
    this.bins = [{ set, at: was?.at ?? this.now, steps: [...steps, { n, count: 0, months: [] }], cats: [...new Set([...(was?.cats ?? []), ...entries.flatMap(catsOf)])] }, ...this.bins.filter((b) => b !== was)];
    this.leave(set, n, entries.map((e) => ({ e, part: this.was.get(monthOf(e.date))?.at.get(e.id) ?? 0 })));
    this.letOldGo();
  }

  /** What is still kept of a delete, in the trash or in step `n` of a large one, each with the value of its month it was in. The step's
   *  key has to be read for the change. */
  keptIn(set: string, n?: number): { e: Entry; part: number }[] {
    const here = (scale: unknown, raw: unknown, part: unknown): { e: Entry; part: number }[] => {
      const [e] = readMonth({ scale, entries: [raw] }, monthOf(String((raw as Partial<Entry> | null)?.date)), this.book.cash);
      if (e) this.beside.note(raw, e);
      return e ? [{ e, part: isCount(part) ? part : 0 }] : [];
    };
    if (n === undefined) return this.trash.flatMap((t) => (t.set === set ? here(t.scale, t.entry, 0) : []));
    if (!this.bins.some((b) => b.set === set && b.steps.some((s) => s.n === n))) return [];
    const value = this.before[binKey(set, n)], at = listIn(value, "in"), scale = isObj(value) ? value.scale : undefined;
    return listIn(value, "entries").flatMap((raw, i) => here(scale, raw, at[i]));
  }

  /** Keeps only these there. With none left a step of a large delete goes, and the delete with its last step. */
  leave(set: string, n: number | undefined, left: readonly { e: Entry; part: number }[]): void {
    const entries = left.map((x) => x.e), months = [...new Set(entries.map((e) => monthOf(e.date)))];
    if (n === undefined) { const ids = new Set(entries.map((e) => e.id)); this.trash = this.trash.filter((t) => t.set !== set || ids.has(t.entry.id)); return; }
    this.binned.set(binKey(set, n), left.length ? { ...writeMonth(entries.map((e) => this.beside.whole(e)), this.book.cash), in: left.map((x) => x.part) } : undefined);
    this.bins = this.bins.flatMap((b) => {
      if (b.set !== set) return [b];
      const steps = b.steps.flatMap((s) => (s.n !== n ? [s] : left.length ? [{ n, count: left.length, months }] : []));
      return steps.length ? [{ ...b, steps }] : [];
    });
  }

  private letOldGo(): void {
    let room = OLD_MAX;
    for (const b of this.bins.filter((x, i) => i >= BINS_MAX || x.at <= this.now - TRASH_MS).reverse()) {
      if (room <= 0) return;
      room -= b.steps.length;
      for (const { n } of b.steps) this.binned.set(binKey(b.set, n), undefined);
      this.bins = this.bins.filter((x) => x !== b);
    }
  }

  /** Where the entries that were deleted together are. */
  whereIs(set: string): Kept[] {
    const here = this.trash.filter((t) => t.set === set), months = [...new Set(here.map((t) => monthOf(t.entry.date)))];
    return [...(here.length ? [{ months, count: here.length }] : []), ...(this.bins.find((b) => b.set === set)?.steps ?? [])];
  }

  /** The categories that what was deleted lately comes back to. */
  binnedCats(): Set<string> { return new Set([...this.trash.flatMap((t) => catsOf(t.entry)), ...this.bins.flatMap((b) => b.cats)]); }

  /** Puts them on top and lets the oldest deletes go, each of them whole. False when even the new ones have no room. */
  private keep(fresh: readonly Trashed[]): boolean {
    this.letOldGo();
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

  fromTrash(id: string): Entry | undefined {
    const t = this.trash.find((x) => x.entry.id === id);
    if (!t) return undefined;
    this.trash = this.trash.filter((x) => x !== t);
    const [entry] = readMonth({ scale: t.scale, entries: [t.entry] }, monthOf(String(t.entry.date)), this.book.cash);
    if (entry) this.beside.note(t.entry, entry);
    return entry;
  }

  imported(f: Imported): void { this.imports = [f, ...this.imports.filter((x) => x.id !== f.id)].slice(0, IMPORTS_MAX); }

  /** The write, holding only what changed. */
  batch(): Values {
    const checks: Values = {}, entries: Values = {}, deleteKeys: string[] = [];
    const set = (key: string, value: unknown): void => {
      if (JSON.stringify(this.before[key]) !== JSON.stringify(value)) entries[key] = value;
    };
    const check = (key: string): void => { checks[key] = Object.hasOwn(this.before, key) ? { present: true, value: this.before[key] } : { present: false }; };
    for (const key of [BOOK, ...(this.saw ? [TRASH] : []), BINS, IMPORTS, ...[...this.months.keys()].map((m) => partKey(m, 0))]) check(key);
    set(BOOK, this.bookNow({ ...this.book, decided: true }));
    // One in these lists that cannot be read goes along with the others, and a list that this change did not work on stays as it is.
    const odd = (key: string, name: string, reads: (v: unknown) => readonly unknown[]): unknown[] => listIn(this.before[key], name).filter((one) => !reads({ [name]: [one] }).length);
    if (this.saw && (this.kept.length || this.before[TRASH])) set(TRASH, { v: 1, items: [...this.kept.map((t) => ({ ...t, entry: this.beside.whole(t.entry) })), ...odd(TRASH, "items", readTrash)] });
    if (this.bins !== this.binsWas) { const sets = [...this.bins, ...odd(BINS, "sets", readBins)]; if (sets.length) set(BINS, { v: 1, sets }); else if (this.before[BINS]) deleteKeys.push(BINS); }
    for (const [key, value] of this.binned) if (value) entries[key] = value; else deleteKeys.push(key);
    if (this.imports !== this.importsWas) set(IMPORTS, { v: 1, files: [...this.imports, ...odd(IMPORTS, "files", readImports)] });
    for (const m of this.touched) {
      const { at, counts } = this.was.get(m) ?? { at: new Map<string, number>(), counts: [] }, list = this.months.get(m) ?? [], parts = list.length ? spread(list.sort(newestFirst), at, this.cameFrom) : [];
      for (let i = 0; i < Math.max(parts.length, counts.length); i++) {
        const key = partKey(m, i), part = parts[i] ?? [], first = i === 0 && parts.length > 0;
        // A value whose entries are the same ones as before is left alone, and not sent. The first says how many there are.
        if (i > 0 && i < parts.length && part.length === counts[i] && !part.some((e) => this.fresh.has(e.id) || at.get(e.id) !== i)) continue;
        check(key);
        if (part.length || first) set(key, { ...writeMonth(part.map((e) => this.beside.whole(e)), this.book.cash), ...(first && parts.length > 1 ? { more: parts.length } : {}) });
        else if (Object.hasOwn(this.before, key)) deleteKeys.push(key);
      }
    }
    // What could not be read whole is put aside as it was, in the same step that writes over it.
    for (const key of this.unread) if (Object.hasOwn(entries, key) || deleteKeys.includes(key)) entries[`${ASIDE}${key}:${this.now}`] = this.before[key];
    return { checks, entries, deleteKeys };
  }
}

/** What was deleted and imported lately, without changing anything. */
export async function look<T>(ctx: WorkerCtx, work: (d: Pick<Draft, "trash" | "imports" | "bins" | "whereIs" | "keptIn">) => T, more: readonly string[] = []): Promise<T> {
  return work(new Draft(await getMany(ctx, [BOOK, TRASH, BINS, IMPORTS, ...more]), [], Date.now()));
}

/** Runs `work` on the months it needs, and `more` keys, and writes the result in one step. `work` may run again, so it must not keep anything outside. */
export async function change<T>(ctx: WorkerCtx, months: readonly string[], work: (d: Draft) => T, more: readonly string[] = []): Promise<T> {
  const wanted = [...new Set(months)];
  for (let i = 0; i < TRIES; i++) {
    const draft = new Draft(await load(ctx, [BOOK, TRASH, BINS, IMPORTS, ...more], wanted), wanted, Date.now());
    const out = work(draft);
    const r = await ctx.cap<{ swapped?: boolean }>("storage.kv", "compareExchangeMany", draft.batch()).catch((e: unknown) => {
      // The keys and values are this app's own, so all that storage can have against them is their size.
      throw (e as { code?: unknown } | null)?.code === "invalid_input" ? tooMuch() : e;
    });
    if (r.swapped) return out;
  }
  throw refuse("Your entries were changed from another place at the same moment. Try again.", "conflict");
}

/** Goes through all months, or those `wanted`, newest first, until `see` answers true: "done". */
export async function eachMonth(ctx: WorkerCtx, see: (month: string, entries: Entry[]) => unknown, wanted: (month: string) => boolean = () => true): Promise<void> {
  const all = (await listMonths(ctx)).filter(wanted);
  if (all.length) await inTurn(ctx, all, see);
}

/** The entry that fits, wherever it is. */
export async function lookFor(ctx: WorkerCtx, fits: (e: Entry) => boolean): Promise<Entry | undefined> {
  let found: Entry | undefined;
  await eachMonth(ctx, (_m, entries) => { found = entries.find(fits); return !!found; });
  return found;
}
