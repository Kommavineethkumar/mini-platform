// Saved views: a way of seeing one sheet that the person gave a name. It holds the view in front with its choices, the order, the
// conditions and the words in Find. Columns are named (look.ts, Ref), so it still fits a file that was opened again; what names a
// column that is gone is left out and said, never bent to another one, and stays in the saved view for when the column is back.
// Kept on this device under a key for each file (keep.ts, views), never in the file. Pure: shelf.ts holds and writes the lists.
import type { Filter, RowSort, Sheet } from "@mini/tables";
import { fits, sayFilter } from "@mini/tables/ask";
import { type Choices, colOf, type Look, type Ref, refOf, renamed, TABLE } from "./look";

/** How a sheet is seen right now, as the desk has it. */
export interface Seen { look: Look; sort: RowSort | null; only: readonly Filter[]; words: string }
/** The same with its columns named. */
export interface Held {
  kind: string; set: Choices;
  sort?: { by: Ref; down: boolean; /** The columns after the first, for rows that are the same in it. */ also?: readonly { by: Ref; down: boolean }[] };
  /** Conditions: a `Filter` with `on` in place of the column's number. */
  only: readonly (Readonly<Record<string, unknown>> & { on: Ref })[];
  words: string;
}
export interface SavedView extends Held {
  id: string; name: string;
  /** Its sheet in a workbook: by name, and by place where no sheet has that name. */
  sheet: { at: number; name: string };
}
export interface SavedList { views: readonly SavedView[]; /** The one the file opens with. */ first?: string }
export const NONE: SavedList = { views: [] };
export const MOST_VIEWS = 30, LONGEST_NAME = 80;
/** One that holds more than this is a list of everything there is. Thirty of them still fit under one key. */
const MOST = 24_000, MOST_CONDITIONS = 40;

const rec = (v: unknown): Record<string, unknown> | null => (v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : null);
const each = <T>(list: readonly T[]): T[] => [...new Set(list)];

// ---------------------------------------------------------------------------------------------- to names and back

export function pack(sheet: Pick<Sheet, "columns">, v: Seen): Held {
  return {
    kind: v.look.kind, set: v.look.sets[v.look.kind] ?? {}, words: v.words.trim().slice(0, 200),
    ...(v.sort ? { sort: { by: refOf(sheet, v.sort.column), down: v.sort.down, ...(v.sort.also?.length ? { also: v.sort.also.map((s) => ({ by: refOf(sheet, s.column), down: s.down })) } : {}) } } : {}),
    only: v.only.map(({ column, ...f }) => ({ on: refOf(sheet, column), ...f })),
  };
}
export const packed = (h: Held): boolean => h.only.length <= MOST_CONDITIONS && JSON.stringify(h).length <= MOST;

/** What of it fits the sheet as it is now, the columns that are gone, and those whose condition no longer goes with what they hold. */
export interface Fitted { sort: RowSort | null; only: Filter[]; gone: string[]; unfit: string[] }
export function fitted(sheet: Sheet, h: Held): Fitted {
  const gone: string[] = [], unfit: string[] = [], only: Filter[] = [];
  const place = (r: Ref): number => { const c = colOf(sheet, r); if (c < 0) gone.push(r.col); return c; };
  for (const { on, ...f } of h.only) {
    const column = place(on);
    if (column < 0) continue;
    const kept = fits(sheet, { measure: { of: "rows" }, only: [{ ...f, column }] });
    if (kept) only.push(...kept.only); else unfit.push(on.col);
  }
  const keys = h.sort ? [h.sort, ...(h.sort.also ?? [])].map((s) => ({ column: place(s.by), down: s.down })).filter((s) => s.column >= 0) : [];
  // The view itself copes with a choice of a column that is gone (look.ts); here it is only said.
  const walk = (v: unknown): void => { if (Array.isArray(v)) { for (const x of v) walk(x); return; } const r = rec(v); if (!r) return; if (typeof r.col === "string") place(r as unknown as Ref); else for (const x of Object.values(r)) walk(x); };
  walk(h.set);
  return { sort: keys[0] ? { ...keys[0], ...(keys.length > 1 ? { also: keys.slice(1) } : {}) } : null, only, gone: each(gone), unfit: each(unfit) };
}

export const quoted = (names: readonly string[]): string => { const said = names.slice(0, 3).map((n) => `“${n.length > 40 ? `${n.slice(0, 39)}…` : n}”`), more = names.length - said.length; const list = more ? [...said, `${more} more`] : said; return list.length > 1 ? `${list.slice(0, -1).join(", ")} and ${list.at(-1)}` : list[0] ?? ""; };
/** One line about what was left out, or "" when all of it fits. */
export function leftOut(name: string, { gone, unfit }: Pick<Fitted, "gone" | "unfit">): string {
  const what = [
    ...(gone.length ? [`the ${gone.length === 1 ? "column" : "columns"} ${quoted(gone)}, which ${gone.length === 1 ? "is" : "are"} not in this table now`] : []),
    ...(unfit.length ? [`a condition on ${quoted(unfit)}, which no longer fits what is in there`] : []),
  ];
  return what.length ? `Opened ${quoted([name])} without ${what.join(", and without ")}.` : "";
}

// ---------------------------------------------------------------------------------------------- the same, or changed since

/** The same thing said the same way: keys in order, a first column without its number, values of a condition in any order. */
function plain(v: unknown): unknown {
  if (Array.isArray(v)) return v.map(plain);
  const r = rec(v);
  return r ? Object.fromEntries(Object.entries(r).filter(([k, x]) => x !== undefined && !(k === "nth" && x === 1)).sort(([a], [b]) => (a < b ? -1 : 1)).map(([k, x]) => [k, (k === "values" || k === "days") && Array.isArray(x) ? [...x].sort() : plain(x)])) : v;
}
const said = (sheet: Sheet, h: Held): string => {
  const f = fitted(sheet, h), again = pack(sheet, { look: { kind: h.kind, sets: { [h.kind]: h.set } }, sort: f.sort, only: f.only, words: h.words });
  // How wide a column was drawn is no other way of seeing the table.
  const { widths: _, ...set } = again.set;
  return JSON.stringify([plain({ ...again, set, only: [] }), again.only.map((x) => JSON.stringify(plain(x))).sort()]);
};
/** Whether the person changed something since the sheet was put this way. What could not fit is no change of theirs. */
export const differs = (sheet: Sheet, saved: Held, now: Seen): boolean => said(sheet, saved) !== said(sheet, pack(sheet, now));

// ---------------------------------------------------------------------------------------------- the list of a file

export const sheetOf = (v: Pick<SavedView, "sheet">, sheets: readonly { readonly name: string }[]): number => { const i = sheets.findIndex((s) => s.name === v.sheet.name); return i >= 0 ? i : sheets[v.sheet.at] ? v.sheet.at : 0; };

export function readView(raw: unknown): SavedView | null {
  const v = rec(raw), sheet = rec(v?.sheet), sort = rec(v?.sort), by = rec(sort?.by), set = rec(v?.set);
  if (!v || typeof v.id !== "string" || !/^[\w-]{1,64}$/.test(v.id) || typeof v.name !== "string" || !v.name.trim() || typeof v.kind !== "string" || !/^[a-z]{1,24}$/.test(v.kind) || !Array.isArray(v.only)) return null;
  const ref = (r: Record<string, unknown> | null): Ref | null => (r && typeof r.col === "string" ? { col: r.col, ...(typeof r.nth === "number" && r.nth > 1 ? { nth: r.nth } : {}) } : null);
  const only = v.only.flatMap((f) => { const x = rec(f), on = ref(rec(x?.on)); return x && on && typeof x.is === "string" ? [{ ...x, on }] : []; }), at = ref(by), also = (Array.isArray(sort?.also) ? sort.also : []).flatMap((s) => { const x = rec(s), b = ref(rec(x?.by)); return b ? [{ by: b, down: x?.down === true }] : []; }).slice(0, 2);
  const out: SavedView = {
    id: v.id, name: v.name.trim().slice(0, LONGEST_NAME), kind: v.kind, set: set ?? {}, only, words: typeof v.words === "string" ? v.words.slice(0, 200) : "",
    sheet: { at: typeof sheet?.at === "number" && Number.isInteger(sheet.at) && sheet.at >= 0 ? sheet.at : 0, name: typeof sheet?.name === "string" ? sheet.name : "" },
    ...(at ? { sort: { by: at, down: sort?.down === true, ...(also.length ? { also } : {}) } } : {}),
  };
  return packed(out) ? out : null;
}
/** What storage holds for a file. One view that cannot be read does not take the others along. */
export function readSaved(raw: unknown, owner: string): SavedList {
  const l = rec(raw);
  if (!l || l.owner !== owner || !Array.isArray(l.views)) return NONE;
  const seen = new Set<string>(), views = l.views.map(readView).filter((v): v is SavedView => !!v && !seen.has(v.id) && !!seen.add(v.id)).slice(0, MOST_VIEWS);
  return { views, ...(views.some((v) => v.id === l.first) ? { first: l.first as string } : {}) };
}

export const added = (l: SavedList, v: SavedView, at = l.views.length): SavedList => (l.views.length >= MOST_VIEWS || l.views.some((x) => x.id === v.id) ? l : { ...l, views: [...l.views.slice(0, at), v, ...l.views.slice(at)] });
export const changed = (l: SavedList, id: string, change: Partial<Omit<SavedView, "id">>): SavedList => ({ ...l, views: l.views.map((v) => (v.id === id ? { ...v, ...change } : v)) });
/** The view as it holds something else now: nothing of what it held before stays, an order it no longer has among them. */
export const heldNow = (l: SavedList, id: string, h: Held): SavedList => ({ ...l, views: l.views.map((v) => (v.id === id ? { id: v.id, name: v.name, sheet: v.sheet, ...h } : v)) });
export const without = (l: SavedList, id: string): SavedList => ({ views: l.views.filter((v) => v.id !== id), ...(l.first && l.first !== id ? { first: l.first } : {}) });
export const opensWith = (l: SavedList, id: string | undefined): SavedList => ({ views: l.views, ...(id && l.views.some((v) => v.id === id) ? { first: id } : {}) });
/** Columns of sheet `at` got other names, or moved. The very same list when nothing in it speaks of them. */
export function followed(l: SavedList, sheets: readonly { readonly name: string }[], at: number, before: Pick<Sheet, "columns">, now: Pick<Sheet, "columns">, to: (col: number) => number): SavedList {
  let any = false;
  const views = l.views.map((v) => {
    if (sheetOf(v, sheets) !== at) return v;
    const { set, sort, only } = v, next = renamed({ kind: v.kind, sets: { all: { set, only, ...(sort ? { sort } : {}) } } }, before, now, to).sets.all as Pick<SavedView, "set" | "sort" | "only">;
    if (JSON.stringify(plain(next)) === JSON.stringify(plain({ set, only, ...(sort ? { sort } : {}) }))) return v;
    any = true;
    return { ...v, ...next };
  });
  return any ? { ...l, views } : l;
}

// ---------------------------------------------------------------------------------------------- words

/** A name no other view of the file has: "Open", "Open 2". */
export function freeName(l: SavedList, name: string): string {
  const base = name.trim().slice(0, LONGEST_NAME - 4), has = new Set(l.views.map((v) => v.name.toLowerCase()));
  for (let n = 1; ; n++) { const one = n > 1 ? `${base} ${n}` : base; if (!has.has(one.toLowerCase())) return one; }
}
/** Why a view cannot have this name, or "". `id`: the view that is being named again. */
export const nameProblem = (l: SavedList, name: string, id?: string): string => { const said = name.trim().toLowerCase(); return !said ? "Give the view a name." : l.views.some((v) => v.id !== id && v.name.toLowerCase() === said) ? "There is a view with this name already." : ""; };
export const cleanName = (name: string): string => name.replace(/\s+/g, " ").trim().slice(0, LONGEST_NAME);

/** A name to start from, made of what the view shows: "Open and Late", "Cost, highest first", "Calendar". */
export function suggestName(sheet: Sheet, now: Seen, kindName: string): string {
  const parts = now.only.slice(0, 2).map((f) => {
    const c = sheet.columns[f.column];
    if (!c) return "";
    if (f.is === "any" && c.kind !== "yesno" && f.values.length < 3 && f.values.every((v) => v.trim() && v.length <= 24)) return f.values.map((v) => v.trim()).join(" and ");
    if (f.is === "any" && c.kind === "yesno" && f.values.length === 1) return /^(no|false|0)$/i.test(f.values[0].trim()) ? `Not ${c.name.toLowerCase()}` : c.name;
    if (f.is === "empty") return `No ${c.name.toLowerCase()}`;
    if (f.is === "has") return f.text;
    return sayFilter(sheet, f);
  }).filter(Boolean);
  if (now.words.trim()) parts.push(now.words.trim());
  if (!parts.length && now.sort && sheet.columns[now.sort.column]) parts.push(`${sheet.columns[now.sort.column].name}, ${orderSaid(sheet, now.sort)}`);
  const all = parts.join(", "), name = now.look.kind === TABLE ? all || "My view" : all ? `${kindName}, ${all}` : `My ${kindName.toLowerCase()}`;
  return `${name.charAt(0).toUpperCase()}${name.slice(1)}`.slice(0, 48).trim();
}
const orderSaid = (sheet: Sheet, s: RowSort): string => { const kind = sheet.columns[s.column]?.kind; return kind === "number" ? (s.down ? "highest first" : "lowest first") : kind === "date" ? (s.down ? "newest first" : "oldest first") : s.down ? "Z to A" : "A to Z"; };

/** A few words on what a view holds, for its row: "Board, 2 conditions, in order of Cost". */
export const holds = (v: Held, kindName: string): string => [kindName, ...(v.only.length ? [`${v.only.length} ${v.only.length === 1 ? "condition" : "conditions"}`] : []), ...(v.sort ? [`in order of ${v.sort.by.col}`] : []), ...(v.words ? [`“${v.words}”`] : [])].join(", ");
/** The same in full, a line for each thing, as it reads over the sheet now. */
export function holdsAll(sheet: Sheet, v: Held): string[] {
  const f = fitted(sheet, v);
  return [...f.only.map((x) => sayFilter(sheet, x)), ...(f.sort ? [`In order of ${sheet.columns[f.sort.column].name}, ${orderSaid(sheet, f.sort)}`] : []), ...(v.words ? [`Rows with “${v.words}”`] : []), ...(f.gone.length ? [`Not in this table now: ${quoted(f.gone)}`] : [])];
}
