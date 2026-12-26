// Collections (Labs): what a collection is, and every change to one. It holds the places of files and folders from anywhere in the
// workspace, never the files: they stay where they are, and one file can be in several. Pure. Each is one record in Files' own storage.
import { isMarkId } from "../flags/model";
import { KINDS, SIZES, type KindPick, type WhenPick } from "../finder/model";
import { TRASH_DIR } from "../core";
import { normalizePath, parentPath } from "../policy";
import type { Rules } from "./rules";

export const COLLECTIONS_KEY = "labsCollections";
export const PREFIX = "files:collection:";
export const MAX_COLLECTIONS = 200, MAX_ITEMS = 1000, MAX_NAME = 60, MAX_WORDS = 240, MAX_NOTE = 200, MAX_OUT = 1000;

/** The id is what is kept; the name is said, so a colour is never the only thing that tells two apart. */
export const COLOURS = [
  { id: "blue", name: "Blue" }, { id: "violet", name: "Violet" }, { id: "pink", name: "Pink" }, { id: "orange", name: "Orange" },
  { id: "amber", name: "Yellow" }, { id: "green", name: "Green" }, { id: "teal", name: "Teal" }, { id: "grey", name: "Grey" },
] as const;
export type ColourId = (typeof COLOURS)[number]["id"];
export const isColour = (v: unknown): v is ColourId => COLOURS.some((c) => c.id === v);
export const ICONS = [
  { id: "layers", name: "Stack" }, { id: "star", name: "Star" }, { id: "book", name: "Book" }, { id: "image", name: "Picture" }, { id: "doc", name: "Page" }, { id: "chart", name: "Chart" },
  { id: "cal", name: "Calendar" }, { id: "users", name: "People" }, { id: "bag", name: "Bag" }, { id: "box", name: "Box" }, { id: "globe", name: "Globe" }, { id: "mail", name: "Letter" },
  { id: "sun", name: "Sun" }, { id: "key", name: "Key" }, { id: "puzzle", name: "Puzzle" }, { id: "play", name: "Play" }, { id: "wand", name: "Wand" }, { id: "flag", name: "Flag" },
] as const;
export type IconId = (typeof ICONS)[number]["id"];
export const isIcon = (v: unknown): v is IconId => ICONS.some((i) => i.id === v);

export const SORTS = [
  { id: "hand", label: "My order" }, { id: "name", label: "By name" }, { id: "date", label: "Newest first" }, { id: "size", label: "Largest first" }, { id: "kind", label: "By kind" }, { id: "place", label: "By folder" },
] as const;
export type SortId = (typeof SORTS)[number]["id"];
export type View = "list" | "tiles";

export interface Item {
  path: string;
  kind: "file" | "dir";
  /** When it was added. */
  at: number;
  /** How big it was when last seen, to know it again. */
  size?: number;
  note?: string;
  /** While it is in Trash, or was deleted from there: where it was before. */
  from?: string;
  /** Not added by hand: it is here for its note, and shows only while the rules find it. */
  auto?: true;
}
/** What a collection that fills itself held when it was last looked at: its cover and count show at once. */
export interface Last { at: number; count: number; show: { path: string; size: number }[] }
export interface Collection {
  id: string;
  name: string;
  words?: string;
  colour: ColourId;
  icon: IconId;
  at: number;
  changed: number;
  items: Item[];
  /** It fills itself with the files that fit these. */
  rules?: Rules;
  /** Files that fit the rules and were taken out by hand. */
  out?: string[];
  sort?: SortId;
  view?: View;
  last?: Last;
}

const cut = (value: unknown, most: number): string => typeof value === "string" ? [...value.replace(/\s+/g, " ").trim()].slice(0, most).join("") : "";
export const cleanName = (v: unknown): string => cut(v, MAX_NAME);
export const cleanWords = (v: unknown): string => cut(v, MAX_WORDS);
export const cleanNote = (v: unknown): string => cut(v, MAX_NOTE);

const ID = /^c_[0-9a-f]{16}$/;
export const isId = (v: unknown): v is string => typeof v === "string" && ID.test(v);
export const newId = (uuid: string = crypto.randomUUID()): string => { const hex = uuid.replace(/-/g, ""); return `c_${hex.slice(0, 12)}${hex.slice(-4)}`; };
export const keyOf = (id: string): string => PREFIX + id;

export const inTrash = (path: string): boolean => path.startsWith(`${TRASH_DIR}/`);
export const leaf = (path: string): string => path.slice(path.lastIndexOf("/") + 1);
/** The folder it is in, in words; for one in Trash, the folder it came from. */
export const placeOf = (item: Pick<Item, "path" | "from">): string => parentPath(item.from ?? item.path) || "Workspace";
export const plural = (n: number, one: string, many = `${one}s`): string => `${n.toLocaleString("en-US")} ${n === 1 ? one : many}`;
/** A name for a line of its own: a long one is cut in the middle, so its ending stays. */
export const short = (path: string): string => { const name = [...leaf(path)]; return name.length > 40 ? `${name.slice(0, 25).join("")}…${name.slice(-13).join("")}` : name.join(""); };

// ---- what storage holds
const safePath = (v: unknown): string | undefined => { try { return typeof v === "string" && v && normalizePath(v) === v ? v : undefined; } catch { return undefined; } };
const time = (v: unknown): number => typeof v === "number" && Number.isFinite(v) ? v : 0;
function readItem(value: unknown): Item | undefined {
  const v = value as Partial<Record<keyof Item, unknown>> | null | undefined, path = safePath(v?.path);
  if (!v || !path) return undefined;
  const note = cleanNote(v.note), from = safePath(v.from);
  return { path, kind: v.kind === "dir" ? "dir" : "file", at: time(v.at), ...(typeof v.size === "number" && v.size >= 0 ? { size: v.size } : {}), ...(note ? { note } : {}), ...(from ? { from } : {}), ...(v.auto === true ? { auto: true as const } : {}) };
}
const pickOf = (value: unknown): WhenPick | undefined => {
  const w = value as { t?: unknown; date?: unknown; from?: unknown; to?: unknown } | null | undefined, day = (x: unknown): x is string => typeof x === "string" && /^\d{4}-\d{2}-\d{2}$/.test(x);
  if (w?.t === "today" || w?.t === "week" || w?.t === "month" || w?.t === "year") return { t: w.t };
  if (w?.t === "before" && day(w.date)) return { t: "before", date: w.date };
  return w?.t === "between" && day(w.from) && day(w.to) ? { t: "between", from: w.from, to: w.to } : undefined;
};
export function readRules(value: unknown): Rules | undefined {
  const v = value as Partial<Record<keyof Rules, unknown>> | null | undefined;
  if (!v || typeof v !== "object") return undefined;
  const kinds = (Array.isArray(v.kinds) ? v.kinds : []).filter((k): k is KindPick => typeof k === "string" && (KINDS.some((x) => x.id === k) || /^\.[a-z0-9]{1,5}$/.test(k)));
  const when = pickOf(v.when), size = SIZES.find((s) => s.id === v.size)?.id, mark = v.mark === "any" || isMarkId(v.mark) ? v.mark : undefined;
  return { text: cut(v.text, 200), kinds, root: safePath(v.root) ?? "", ...(when ? { when } : {}), ...(size ? { size } : {}), ...(mark ? { mark } : {}) };
}
/** One record, or nothing when it cannot be used. */
export function readCollection(key: string, value: unknown): Collection | undefined {
  const v = value as Partial<Record<keyof Collection, unknown>> | null | undefined, name = cleanName(v?.name);
  if (!v || typeof v !== "object" || !isId(v.id) || keyOf(v.id) !== key || !name || !Array.isArray(v.items)) return undefined;
  const words = cleanWords(v.words), rules = readRules(v.rules), seen = new Set<string>(), last = v.last as Partial<Last> | undefined;
  const items = v.items.flatMap((one) => { const item = readItem(one); if (!item || seen.has(item.path)) return []; seen.add(item.path); return [item]; });
  const out = (Array.isArray(v.out) ? v.out : []).flatMap((p) => safePath(p) ?? []);
  return {
    id: v.id, name, colour: isColour(v.colour) ? v.colour : "blue", icon: isIcon(v.icon) ? v.icon : "layers", at: time(v.at), changed: time(v.changed), items,
    ...(words ? { words } : {}), ...(rules ? { rules } : {}), ...(rules && out.length ? { out } : {}),
    ...(SORTS.some((s) => s.id === v.sort) ? { sort: v.sort as SortId } : {}), ...(v.view === "tiles" ? { view: "tiles" as const } : {}),
    ...(last && typeof last.count === "number" && Array.isArray(last.show) ? { last: { at: time(last.at), count: last.count, show: last.show.flatMap((s) => { const path = safePath(s?.path); return path ? [{ path, size: time(s?.size) }] : []; }).slice(0, 4) } } : {}),
  };
}
const OWN = new Set<string>(["id", "name", "words", "colour", "icon", "at", "changed", "items", "rules", "out", "sort", "view", "last"]);
/** What to store in place of `raw`. What a newer Files kept in it, and an item this one cannot read, stay. */
export function over(raw: unknown, next: Collection): Record<string, unknown> {
  const was = raw && typeof raw === "object" ? raw as Record<string, unknown> : {}, odd = (Array.isArray(was.items) ? was.items : []).filter((one) => one && !readItem(one));
  return { ...Object.fromEntries(Object.entries(was).filter(([key]) => !OWN.has(key))), ...next, ...(odd.length ? { items: [...next.items, ...odd] } : {}) };
}

// ---- changes. Each answers the collection as it is to be; the ones that can be taken back say with what.
export interface Adding { path: string; kind: string; size?: number; note?: string }
const without = <K extends keyof Collection>(c: Collection, ...keys: K[]): Collection => { const next = { ...c }; for (const key of keys) delete next[key]; return next; };
const withOut = (c: Collection, out: readonly string[]): Collection => out.length ? { ...c, out: [...out].slice(-MAX_OUT) } : without(c, "out");

export interface Added { next: Collection; /** The ones that were not in it before. */ paths: string[]; /** Left out: there is no room for them. */ full: number; back: Undo }
export type Undo = (now: Collection) => Collection;
export const holds = (c: Collection, path: string): boolean => c.items.some((i) => i.path === path && !i.auto);
export function add(c: Collection, adding: readonly Adding[], now: number): Added {
  const had = new Map(c.items.map((i) => [i.path, i])), items = [...c.items], paths: string[] = [], out = new Set(c.out), freed: string[] = [];
  let full = 0;
  for (const one of adding) {
    const was = had.get(one.path), note = cleanNote(one.note);
    if (was && !was.auto) { if (note && note !== was.note) items[items.indexOf(was)] = { ...was, note }; continue; }
    if (!was && items.length >= MAX_ITEMS) { full++; continue; }
    const item: Item = { path: one.path, kind: one.kind === "dir" ? "dir" : "file", at: now, ...(one.kind !== "dir" && one.size !== undefined ? { size: one.size } : {}), ...(note || was?.note ? { note: note || was?.note } : {}) };
    if (was) items[items.indexOf(was)] = item; else items.push(item);
    had.set(one.path, item);
    paths.push(one.path);
    if (out.delete(one.path)) freed.push(one.path);
  }
  const mine = new Set(paths);
  return {
    next: { ...withOut(c, [...out]), items, changed: paths.length ? now : c.changed }, paths, full,
    // Only what this put in goes out again. One that got a note since is wanted, so it stays.
    back: (at) => ({ ...withOut(at, [...(at.out ?? []), ...freed.filter((p) => !at.out?.includes(p))]), items: at.items.filter((i) => !(mine.has(i.path) && i.at === now && i.note === items.find((x) => x.path === i.path)?.note)), changed: now }),
  };
}
/** `found`: the ones the rules put there, which are left out from now on. */
export function takeOut(c: Collection, paths: readonly string[], found: ReadonlySet<string>, now: number): { next: Collection; back: Undo } {
  const go = new Set(paths), gone = c.items.flatMap((item, index) => go.has(item.path) ? [{ item, index }] : []), outed = c.rules ? paths.filter((p) => found.has(p) && !c.out?.includes(p)) : [];
  return {
    next: { ...withOut(c, [...(c.out ?? []), ...outed]), items: c.items.filter((i) => !go.has(i.path)), changed: now },
    back: (at) => {
      const items = [...at.items];
      for (const { item, index } of gone) if (!items.some((i) => i.path === item.path)) items.splice(Math.min(index, items.length), 0, item);
      return { ...withOut(at, (at.out ?? []).filter((p) => !outed.includes(p))), items, changed: now };
    },
  };
}
/** Puts `paths` where `before` stands, or last. What is hidden by a search keeps its place. */
export function place(c: Collection, paths: readonly string[], before: string | undefined, now: number): Collection {
  const go = new Set(paths), moving = c.items.filter((i) => go.has(i.path)), rest = c.items.filter((i) => !go.has(i.path)), at = before === undefined ? -1 : rest.findIndex((i) => i.path === before);
  return { ...c, sort: "hand", items: at < 0 ? [...rest, ...moving] : [...rest.slice(0, at), ...moving, ...rest.slice(at)], changed: now };
}
/** Back to an earlier order: what came since keeps its place at the end. */
export const inOrder = (c: Collection, order: readonly string[], sort: SortId | undefined): Collection => {
  const at = new Map(order.map((path, i) => [path, i])), next = { ...c, items: [...c.items].sort((a, b) => (at.get(a.path) ?? order.length) - (at.get(b.path) ?? order.length)) };
  return sort ? { ...next, sort } : without(next, "sort");
};
export function setNote(c: Collection, path: string, kind: string, note: string, size: number | undefined, now: number): Collection {
  const text = cleanNote(note), was = c.items.find((i) => i.path === path);
  if (!was) return text ? { ...c, items: [...c.items, { path, kind: kind === "dir" ? "dir" : "file", at: now, note: text, ...(size === undefined ? {} : { size }), auto: true }], changed: now } : c;
  const { note: _note, ...plain } = was;
  return { ...c, items: text ? c.items.map((i) => i === was ? { ...plain, note: text } : i) : was.auto ? c.items.filter((i) => i !== was) : c.items.map((i) => i === was ? plain : i), changed: now };
}
export interface Look { name: string; words: string; colour: ColourId; icon: IconId; rules?: Rules }
/** `kept`: with the rules gone, what they found stays in it as if added by hand. */
export function edit(c: Collection, look: Look, kept: readonly Adding[], now: number): Collection {
  const words = cleanWords(look.words), base: Collection = { ...without(c, "words", "rules"), name: cleanName(look.name) || c.name, colour: look.colour, icon: look.icon, changed: now, ...(words ? { words } : {}) };
  if (look.rules) return JSON.stringify(look.rules) === JSON.stringify(c.rules) ? { ...base, rules: look.rules } : { ...without(base, "last"), rules: look.rules, ...(base.sort === "hand" && !c.rules ? { sort: "date" as const } : {}) };
  const plain = without({ ...base, items: base.items }, "out", "last");
  return c.rules ? { ...add({ ...plain, items: plain.items.filter((i) => !i.auto) }, kept.map((k) => ({ ...k, note: c.items.find((i) => i.path === k.path)?.note })), now).next, changed: now } : plain;
}
export function make(look: Look, id: string, now: number): Collection {
  const words = cleanWords(look.words);
  return { id, name: cleanName(look.name), colour: look.colour, icon: look.icon, at: now, changed: now, items: [], ...(words ? { words } : {}), ...(look.rules ? { rules: look.rules } : {}) };
}

// ---- following
/** Where every path in it is now, or nothing when none of them moved. */
export function follow(c: Collection, moved: (path: string) => string): Collection | undefined {
  let any = false;
  const to = (path: string) => { const next = moved(path); if (next !== path) any = true; return next; }, seen = new Set<string>();
  const items = c.items.flatMap((item): Item[] => {
    const path = to(item.path);
    if (seen.has(path)) return [];
    seen.add(path);
    if (path === item.path) return [item];
    const { from, ...rest } = item;
    // In Trash it is under another name: where it was is what the person knows it by.
    return [inTrash(path) ? { ...rest, path, from: from ?? item.path } : { ...rest, path }];
  });
  const out = c.out?.map(to).filter((path) => !inTrash(path)), root = c.rules?.root ? to(c.rules.root) : undefined;
  if (!any) return undefined;
  const next = withOut({ ...c, items }, out ?? []);
  // A folder that went to Trash stays named as it was: the rules find nothing there until it is back.
  return c.rules && root && !inTrash(root) ? { ...next, rules: { ...c.rules, root } } : next;
}

// ---- how the rows stand
export type State = "here" | "gone" | "trash" | "unknown";
export interface Row { path: string; name: string; kind: "file" | "dir"; size: number; mtime: number; note?: string; from?: string; /** Added by hand, and not only found. */ hand: boolean; state: State; at: number }
const names = new Intl.Collator(undefined, { numeric: true, sensitivity: "base" });
const byName = (a: Row, b: Row) => names.compare(a.name, b.name) || (a.path < b.path ? -1 : a.path > b.path ? 1 : 0);
export const sortOf = (c: Collection): SortId => c.sort && !(c.rules && c.sort === "hand") ? c.sort : c.rules ? "date" : "hand";
export function sortRows(rows: readonly Row[], by: SortId, kindName: (name: string) => string): Row[] {
  if (by === "hand") return [...rows];
  const kind = (r: Row) => r.kind === "dir" ? "" : kindName(r.name);
  const order: Record<Exclude<SortId, "hand">, (a: Row, b: Row) => number> = {
    name: byName, date: (a, b) => b.mtime - a.mtime || byName(a, b), size: (a, b) => b.size - a.size || byName(a, b),
    kind: (a, b) => names.compare(kind(a), kind(b)) || byName(a, b), place: (a, b) => names.compare(placeOf(a), placeOf(b)) || byName(a, b),
  };
  return [...rows].sort(order[by]);
}
/** "12 files and 2 folders" */
export function countWords(rows: readonly { kind: string }[]): string {
  const dirs = rows.filter((r) => r.kind === "dir").length, files = rows.length - dirs;
  return !rows.length ? "Empty" : [files ? plural(files, "file") : "", dirs ? plural(dirs, "folder") : ""].filter(Boolean).join(" and ");
}
export const sortCollections = (all: Iterable<Collection>): Collection[] => [...all].sort((a, b) => b.changed - a.changed || names.compare(a.name, b.name));
/** The first name like "Taxes" that no other has: "Taxes 2". */
export function freeName(name: string, taken: readonly string[]): string {
  const low = new Set(taken.map((t) => t.toLowerCase())), base = cleanName(name) || "New collection";
  if (!low.has(base.toLowerCase())) return base;
  for (let n = 2; ; n++) { const next = `${[...base].slice(0, MAX_NAME - 4).join("")} ${n}`; if (!low.has(next.toLowerCase())) return next; }
}
