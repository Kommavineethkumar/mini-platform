// What the app keeps, read back safely: an entry, a month of entries, and the book's own settings (currency, budgets,
// categories). Stored values may be old, damaged or edited by hand, so everything passes through here on its way in. Pure.
import { currencyOf, isCurrency } from "@mini/types/currencies";
import { isDay, monthOf } from "./days";
import { type Cash, decimalsOf } from "./money";
import { type Planned, planIn, readPlanned, scalePlanned } from "./plans";

export interface Entry {
  id: string;
  date: string;
  /** Whole minor units (money.ts), always above 0; `back` says which way the money went. */
  amount: number;
  /** What it was for. May be empty: the category's name stands in then. */
  what: string;
  /** A category's id. */
  cat: string;
  /** Money that came back (a refund): it lowers the total. */
  back?: true;
  note?: string;
  /** When it was written down, in milliseconds: the order inside a day. */
  at: number;
  /** For an entry from a file: the file's row as it was, so the same file again is recognised after an edit. */
  src?: string;
  /** For an entry from a bank's file: the bank's own id for it, shortened (csv.ts). */
  ref?: string;
  /** The import that brought it, until the person edits it. */
  from?: string;
  /** For an entry another app wrote: which app, that app's own name for it, and its mark (importPlan.ts) as the app left it. */
  by?: { app: string; key: string; mark: string };
  /** For a part of an entry that was split over categories (split.ts). */
  part?: Part;
}
/** `id`: the same for all `n` parts of one entry; `at`: which of them this is, from 0; `of`: the amount of the whole. */
export interface Part { id: string; at: number; n: number; of: number; /** On the first: what the whole one said, to put it back as it was. */ whole?: Pick<Entry, "what" | "cat" | "note" | "src" | "from"> }

/** `limit` is its budget now; `carry` and `past` are in plans.ts. */
export interface Category extends Planned { id: string; name: string; hidden?: true; limit?: number }

export interface Book {
  cash: Cash;
  /** False until a currency was kept, by the person or by a first guess. */
  decided: boolean;
  /** The budget for the whole month now. */
  limit: number | null;
  /** What it was before (plans.ts). */
  past?: Planned["past"];
  categories: Category[];
}

export const OTHER = "other";
export const NAME_MAX = 40;
export const NOTE_MAX = 500;
export const CATEGORIES_MAX = 40;
export { MONTH_MAX } from "./limits";

export const BUILT_IN: readonly Category[] = [
  ["food", "Food"], ["transport", "Transport"], ["home", "Home"], ["bills", "Bills"], ["health", "Health"],
  ["fun", "Fun"], ["shopping", "Shopping"], ["travel", "Travel"], ["gifts", "Gifts"], [OTHER, "Other"],
].map(([id = "", name = ""]) => ({ id, name }));

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const isCount = (v: unknown): v is number => typeof v === "number" && Number.isSafeInteger(v) && v > 0;
const list = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);

const pastOf = (v: Record<string, unknown>): Pick<Book, "past"> => { const { past } = readPlanned(v, null); return past ? { past } : {}; };

function partIn(v: unknown, grow: number): Pick<Entry, "part"> {
  if (!isObj(v) || typeof v.id !== "string" || !v.id || !isCount(v.of) || !isCount(v.n) || typeof v.at !== "number" || !Number.isInteger(v.at) || v.at < 0 || v.at >= v.n) return {};
  const w = v.whole, text = (k: string) => (isObj(w) && typeof w[k] === "string" ? { [k]: w[k] } : {});
  return { part: { id: v.id, at: v.at, n: v.n, of: v.of * grow, ...(isObj(w) && typeof w.what === "string" && typeof w.cat === "string" ? { whole: { what: w.what, cat: w.cat, ...text("note"), ...text("src"), ...text("from") } } : {}) } };
}

export function readBook(stored: unknown, guess: string): Book {
  const v = isObj(stored) ? stored : {};
  const code = isCurrency(v.currency) ? v.currency : guess;
  const own = currencyOf(code).digits;
  const scale = typeof v.scale === "number" && Number.isInteger(v.scale) && v.scale >= own && v.scale <= 3 ? v.scale : own;
  const seen = new Set<string>();
  const kept = list(v.categories).flatMap((c): Category[] => {
    if (!isObj(c) || typeof c.id !== "string" || !c.id || seen.has(c.id) || typeof c.name !== "string" || !c.name.trim()) return [];
    seen.add(c.id);
    return [{ id: c.id, name: c.name, ...(c.hidden === true && c.id !== OTHER ? { hidden: true as const } : {}), ...(isCount(c.limit) ? { limit: c.limit } : {}), ...readPlanned(c, isCount(c.limit) ? c.limit : null) }];
  });
  // A built-in one that is missing (a newer version added it, or the value was damaged) comes back.
  const categories = [...kept, ...BUILT_IN.filter((c) => !seen.has(c.id))];
  return { cash: { code, scale }, decided: isCurrency(v.currency), limit: isCount(v.limit) ? v.limit : null, ...pastOf(v), categories };
}

export const writeBook = (b: Book): Record<string, unknown> => ({
  v: 1, currency: b.cash.code, scale: b.cash.scale, ...(b.limit === null ? {} : { limit: b.limit }), ...(b.past ? { past: b.past } : {}), categories: b.categories,
});

/** The book with the budgets that held in a month. */
export function bookIn(b: Book, month: string): Book {
  return {
    ...b, limit: planIn(b, month).limit,
    categories: b.categories.map(({ limit: _now, carry: _carry, ...c }) => { const { limit, carry } = planIn(b.categories.find((x) => x.id === c.id) ?? {}, month); return { ...c, ...(limit === null ? {} : { limit }), ...(carry ? { carry } : {}) }; }),
  };
}

/** The book in another currency. The numbers stay as written: decimals are added when the new one has more, never taken away. */
export function withCurrency(b: Book, code: string): Book {
  const scale = b.decided ? Math.max(currencyOf(code).digits, b.cash.scale) : currencyOf(code).digits;
  const grow = 10 ** Math.max(0, scale - b.cash.scale);
  const { limit, past } = scalePlanned({ limit: b.limit, past: b.past }, grow) ?? b;
  return { cash: { code, scale }, decided: true, limit, ...(past ? { past } : {}), categories: b.categories.map((c) => scalePlanned(c, grow) ?? c) };
}

/** The entries of one month as kept, newest day first, in the book's scale. What is not an entry of this month is left out. */
export function readMonth(stored: unknown, month: string, cash: Cash): Entry[] {
  if (!isObj(stored)) return [];
  const scale = typeof stored.scale === "number" && Number.isInteger(stored.scale) && stored.scale >= 0 && stored.scale <= 3 ? stored.scale : decimalsOf(cash);
  const grow = 10 ** Math.max(0, cash.scale - scale);
  return list(stored.entries).flatMap((e): Entry[] => {
    if (!isObj(e) || typeof e.id !== "string" || !e.id || !isDay(e.date) || monthOf(e.date) !== month || !isCount(e.amount)) return [];
    return [{
      id: e.id, date: e.date, amount: e.amount * grow, what: typeof e.what === "string" ? e.what : "", cat: typeof e.cat === "string" && e.cat ? e.cat : OTHER,
      ...(e.back === true ? { back: true as const } : {}), ...(typeof e.note === "string" && e.note ? { note: e.note } : {}),
      at: typeof e.at === "number" && Number.isFinite(e.at) ? e.at : 0,
      ...(typeof e.src === "string" ? { src: e.src } : {}), ...(typeof e.from === "string" ? { from: e.from } : {}), ...(typeof e.ref === "string" ? { ref: e.ref } : {}),
      ...(isObj(e.by) && typeof e.by.app === "string" && typeof e.by.key === "string" && typeof e.by.mark === "string" ? { by: { app: e.by.app, key: e.by.key, mark: e.by.mark } } : {}),
      ...partIn(e.part, grow),
    }];
  }).sort(newestFirst);
}

export const writeMonth = (entries: readonly Entry[], cash: Cash): Record<string, unknown> => ({ v: 1, scale: cash.scale, entries });

/** What stands in stored entries, or categories, beside what this version reads of them, by their ids: a newer version wrote it, or it is
 *  damaged. It goes along with them wherever they are written again. */
export class Beside {
  private readonly more = new Map<string, Record<string, unknown>>();
  note(stored: unknown, read: object & { id: string }): void {
    const more = isObj(stored) ? Object.entries(stored).filter(([k, v]) => v !== undefined && v !== null && !(k in read)) : [];
    if (more.length) this.more.set(read.id, Object.fromEntries(more));
  }
  /** The same for a list as it is stored, and what was read of it. */
  noteAll(stored: readonly unknown[], read: readonly { id: string }[]): void {
    const by = new Map(read.map((e) => [e.id, e]));
    for (const one of stored) { const e = isObj(one) ? by.get(String(one.id)) : undefined; if (e) this.note(one, e); }
  }
  whole<T extends { id: string }>(e: T): T { const more = this.more.get(e.id); return more ? { ...more, ...e } : e; }
}
export const entriesOf = (stored: unknown): unknown[] => (isObj(stored) ? list(stored.entries) : []);
/** How a changed book is written over the stored one, which was read as `was`. */
export function bookOver(stored: unknown, was: Book): (now: Book) => Record<string, unknown> {
  const of = isObj(stored) ? stored : {}, read = writeBook(was), more = Object.fromEntries(Object.entries(of).filter(([k, v]) => v !== undefined && v !== null && !(k in read))), beside = new Beside();
  beside.noteAll(list(of.categories), was.categories);
  return (now) => ({ ...more, ...writeBook({ ...now, categories: now.categories.map((c) => beside.whole(c)) }) });
}

/** Newest day first, and inside a day the one written last. The parts of one entry stay in their order. */
export const newestFirst = (a: Entry, b: Entry): number => (a.date === b.date ? b.at - a.at || (a.part && a.part.id === b.part?.id ? a.part.at - b.part.at : 0) : a.date < b.date ? 1 : -1);

/** What an entry adds to a total: money back takes away. */
export const signed = (e: Pick<Entry, "amount" | "back">): number => (e.back ? -e.amount : e.amount);

export const sum = (entries: readonly Pick<Entry, "amount" | "back">[]): number => entries.reduce((n, e) => n + signed(e), 0);

export const sameName = (a: string, b: string): boolean => a.trim().toLowerCase() === b.trim().toLowerCase();

/** A category by its name or id, hidden ones too. */
export const findCategory = (b: Book, nameOrId: string): Category | undefined =>
  b.categories.find((c) => sameName(c.name, nameOrId)) ?? b.categories.find((c) => c.id === nameOrId.trim());

/** A category of the person's own, with an id no other one has. The id comes from its first name and stays through a rename. */
export function newCategory(name: string, others: readonly Category[]): Category {
  const base = `c_${name.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, "-")}`;
  let id = base;
  for (let i = 2; others.some((c) => c.id === id); i++) id = `${base}-${i}`;
  return { id, name };
}

/** The list with new ones before Other, which stays last. */
export const withNew = (list: readonly Category[], fresh: readonly Category[]): Category[] =>
  [...list.filter((c) => c.id !== OTHER), ...fresh, ...list.filter((c) => c.id === OTHER)];

/** Mini's own apps that write here, by name. The host says which app calls, by its id only, and a name an app gives itself proves nothing. */
const APPS: Record<string, string> = { "dev.mini.bills": "Bills", "dev.mini.sharedcosts": "Shared costs", "dev.mini.vehicles": "Car and bike", "dev.mini.agent": "the Agent" };
export const appName = (id: string): string => (Object.hasOwn(APPS, id) ? APPS[id] ?? "" : "another app");

export const categoryName = (b: Pick<Book, "categories">, id: string): string => b.categories.find((c) => c.id === id)?.name ?? "Other";
export const visible = (b: Pick<Book, "categories">): Category[] => b.categories.filter((c) => !c.hidden);
