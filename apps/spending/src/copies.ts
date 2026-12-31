// The copies of what could not be read (aside.ts): what each one is, and bringing back what this version can read of it. Only what
// is not here yet is added, by its id, so newer work stays as it is and a second time adds nothing. A copy stays until the person
// deletes it.
import { isCurrency } from "@mini/types/currencies";
import type { WorkerCtx } from "@mini/sdk/worker";
import { ASIDE, asideKeys, madeOf } from "./aside";
import { type Book, CATEGORIES_MAX, type Category, type Entry, NAME_MAX, readBook, readMonth, sameName, withNew } from "./book";
import { isMonth, monthTitle } from "./days";
import { entriesWord, markOf } from "./importPlan";
import { type Cash, decimalsOf } from "./money";
import { type Planned, scalePlanned } from "./plans";
import { change, type Draft, eachMonth, read, refuse } from "./store";

/** `back`: how many things in it can come back now. `says`: the same in words, with what cannot be read. */
export interface CopyOut { id: string; what: string; at: number; back: number; says: string }

/** What can be read in a copy, in the book's own decimals, and how many things in it cannot. `limits`: for a category by its id, "" for the whole month. */
interface Inside { entries: Entry[]; categories: Category[]; limits: Map<string, Planned>; left: number }
const size = (c: Inside): number => c.entries.length + c.categories.length + c.limits.size;

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const monthIn = (from: string): string | null => { const m = from.startsWith("month:") ? from.slice(6).replace(/:\d+$/, "") : ""; return isMonth(m) ? m : null; };

/** The entries of a month in this book's decimals. One that has more than the book keeps cannot be written down as it was, so it counts as not read. */
function entriesIn(value: Record<string, unknown>, month: string, cash: Cash): Entry[] {
  const scale = typeof value.scale === "number" && Number.isInteger(value.scale) && value.scale >= 0 && value.scale <= 3 ? value.scale : decimalsOf(cash);
  const more = 10 ** Math.max(0, scale - cash.scale);
  const all = readMonth(value, month, { ...cash, scale: Math.max(scale, cash.scale) }).filter((e) => e.amount % more === 0).map((e) => ({ ...e, amount: e.amount / more }));
  return [...new Map(all.map((e) => [e.id, e])).values()];
}
function readCopy(from: string, value: unknown, book: Book): Inside {
  const none: Inside = { entries: [], categories: [], limits: new Map(), left: 0 }, month = monthIn(from);
  if (!isObj(value)) return none;
  const all = value[month ? "entries" : "categories"], many = Array.isArray(all) ? all.length : 0;
  if (month) { const entries = entriesIn(value, month, book.cash); return { ...none, entries, left: many - entries.length }; }
  if (from !== "book") return none;
  const was = readBook(value, book.cash.code), stored = new Set((Array.isArray(all) ? all : []).map((c) => (isObj(c) ? c.id : undefined)));
  const kept = was.categories.filter((c) => stored.has(c.id)), limits = new Map<string, Planned>();
  // A limit is an amount, so it only means the same in the same currency.
  const limit = (id: string, { limit: amount, carry, past }: Planned): void => {
    const here = scalePlanned({ limit: amount, ...(carry ? { carry } : {}), ...(past ? { past } : {}) }, 10 ** (book.cash.scale - was.cash.scale));
    if (amount && here && isCurrency(value.currency) && was.cash.code === book.cash.code) limits.set(id, here);
  };
  limit("", was);
  for (const c of kept) limit(c.id, c);
  return { ...none, categories: kept.map(({ limit: _amount, carry: _carry, past: _past, ...c }) => c), limits, left: many - kept.length };
}

/** What is here already. The app that wrote an entry, or the bank file it came from, may have brought it again under another id. */
/** The parts of one that was split have its link and its row: each says whose it is, so one part is no reason to leave another out. */
export interface Here { ids: Set<string>; links: Map<string, string>; rows: Map<string, string> }
const linkOf = (e: Entry): string => (e.by ? `${e.by.app} ${e.by.key}` : "");
const rowOf = (e: Entry, cash: Cash): string => e.src ?? markOf(e, cash);
function note(here: Here, entries: readonly Entry[], cash: Cash): void {
  for (const e of entries) { here.ids.add(e.id); here.rows.set(rowOf(e, cash), e.part?.id ?? ""); if (e.by) here.links.set(linkOf(e), e.part?.id ?? ""); }
}
export async function allEntries(ctx: WorkerCtx, cash: Cash): Promise<Here> {
  const here: Here = { ids: new Set(), links: new Map(), rows: new Map() };
  await eachMonth(ctx, (_m, entries) => { note(here, entries, cash); });
  return here;
}
const other = (found: string | undefined, e: Entry): boolean => found !== undefined && (!found || found !== e.part?.id);
/** The entry itself is here, or the app that wrote it has written it again. */
export const isHere = (e: Entry, here: Here): boolean => here.ids.has(e.id) || (!!e.by && other(here.links.get(linkOf(e)), e));
/** The same copy without what is here already. */
function fresh(c: Inside, here: Here, book: Book): Inside {
  const has = (e: Entry): boolean => isHere(e, here) || ((!!e.from || !!e.src) && other(here.rows.get(rowOf(e, book.cash)), e));
  const limitOf = (id: string): number | null | undefined => (id ? book.categories.find((x) => x.id === id)?.limit : book.limit);
  return { ...c, entries: c.entries.filter((e) => !has(e)), categories: c.categories.filter((x) => !book.categories.some((k) => k.id === x.id)), limits: new Map([...c.limits].filter(([id]) => !limitOf(id))) };
}

const incomeIn = (from: string): string | null => { const m = from.startsWith("income:") ? from.slice(7) : ""; return isMonth(m) ? m : null; };
const whatOf = (from: string): string => { const m = monthIn(from), came = incomeIn(from); return came ? `Money in, ${monthTitle(came)}` : m ? `Entries in ${monthTitle(m)}` : from === "book" ? "Your categories and budgets" : "Something from Spending"; };
function howMany(c: Inside): string {
  const { size: limits } = c.limits, categories = c.categories.length;
  return [c.entries.length ? entriesWord(c.entries.length) : "", categories ? `${categories} ${categories === 1 ? "category" : "categories"}` : "", limits ? `${limits} ${limits === 1 ? "budget" : "budgets"}` : ""].filter(Boolean).join(" and ");
}
function says(all: Inside, back: Inside): string {
  if (!size(all)) return "This version of Mini cannot read it. A later one may.";
  return `${size(back) ? `${howMany(back)} can come back.` : "What can be read in it is here already."}${all.left ? ` ${all.left} more cannot be read.` : ""}`;
}

const capOf = (ctx: WorkerCtx) => <T>(cap: string, op: string, args: unknown): Promise<T> => ctx.cap<T>(cap, op, args);
async function valuesOf(ctx: WorkerCtx, keys: readonly string[]): Promise<Record<string, unknown>> {
  return (await ctx.cap<{ values?: Record<string, unknown> }>("storage.kv", "getMany", { keys: [...keys] })).values ?? {};
}
async function copyOf(ctx: WorkerCtx, id: unknown): Promise<{ key: string; from: string; value: unknown }> {
  const key = `${ASIDE}${String(id)}`, values = typeof id === "string" && id ? await valuesOf(ctx, [key]) : {};
  if (!Object.hasOwn(values, key)) throw refuse("That copy is not here any more.", "not_found");
  return { key, from: madeOf(key).from, value: values[key] };
}

/** The copies, newest first. */
export async function listCopies(ctx: WorkerCtx): Promise<CopyOut[]> {
  const keys = await asideKeys(capOf(ctx));
  if (!keys.length) return [];
  const [values, { book }] = await Promise.all([valuesOf(ctx, keys), read(ctx)]), here = await allEntries(ctx, book.cash);
  return keys.map((key) => {
    const { from, at } = madeOf(key), all = readCopy(from, values[key], book), back = fresh(all, here, book);
    return { id: key.slice(ASIDE.length), what: whatOf(from), at, back: size(back), says: incomeIn(from) ? "What can be read in it stayed in Spending. The rest cannot be read by this version of Mini." : says(all, back) };
  }).sort((a, b) => b.at - a.at);
}

/** A budget that comes back, with what it was in earlier months where nothing here says that. */
function over(here: Planned, back: Planned | undefined): { limit?: number; carry?: string; past?: Planned["past"] } {
  if (!back?.limit) return {};
  return { limit: back.limit, ...(here.past ? {} : { ...(back.carry ? { carry: back.carry } : {}), ...(back.past ? { past: back.past } : {}) }) };
}

function addTo(book: Book, back: Inside): Book {
  if (book.categories.length + back.categories.length > CATEGORIES_MAX) throw refuse(`There can be up to ${CATEGORIES_MAX} categories, and these would be more.`, "conflict");
  const earlier = " (earlier)", made: Category[] = [];
  // One made since may have the name: two with one name could not be told apart.
  for (const c of back.categories) made.push([...book.categories, ...made].some((k) => sameName(k.name, c.name)) ? { ...c, name: c.name.slice(0, NAME_MAX - earlier.length) + earlier } : c);
  const categories = withNew(book.categories, made).map((c) => ({ ...c, ...over(c, back.limits.get(c.id)) }));
  return { ...book, ...over(book, back.limits.get("")), categories };
}

/** Adds what is not here yet, all of it or, when it cannot be saved, nothing. */
export async function bringBack(ctx: WorkerCtx, id: unknown): Promise<{ added: number; message: string }> {
  const { from, value } = await copyOf(ctx, id), month = monthIn(from), elsewhere = await allEntries(ctx, (await read(ctx)).book.cash);
  const work = (d: Draft): { added: number; message: string } => {
    const here: Here = { ids: new Set(elsewhere.ids), links: new Map(elsewhere.links), rows: new Map(elsewhere.rows) };
    for (const list of d.months.values()) note(here, list, d.book.cash);
    const all = readCopy(from, value, d.book), back = fresh(all, here, d.book), added = size(back);
    if (!added) return { added, message: says(all, back) };
    for (const e of back.entries) d.put(e);
    // What was deleted lately and is here again would come a second time with that delete's Undo.
    d.trash = d.trash.filter((t) => !back.entries.some((e) => e.id === t.entry.id));
    if (back.categories.length || back.limits.size) d.book = addTo(d.book, back);
    return { added, message: `Brought back ${howMany(back)}.${all.left ? ` ${all.left} more cannot be read.` : ""}` };
  };
  try {
    return await change(ctx, month ? [month] : [], work);
  } catch (e) {
    const { code } = e as { code?: string };
    if (code === "conflict") throw e;
    throw refuse("Mini could not save it, so nothing was brought back. The copy is still here.", "conflict");
  }
}

/** A copy as it was kept, for a file of the person's own. */
export async function copyFile(ctx: WorkerCtx, id: unknown): Promise<{ name: string; text: string }> {
  const { from, value } = await copyOf(ctx, id);
  return { name: `spending-copy-${from === "book" ? "categories" : from.replace("month:", "").replace(/[^\w-]+/g, "-")}.json`, text: JSON.stringify(value, null, 1) };
}
export async function deleteCopy(ctx: WorkerCtx, id: unknown): Promise<{ message: string }> {
  const { key, from } = await copyOf(ctx, id);
  await ctx.cap("storage.kv", "delete", { key });
  return { message: `Deleted the copy: ${whatOf(from)}.` };
}
