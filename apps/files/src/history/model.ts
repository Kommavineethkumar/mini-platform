// History (Labs, `labsHistory`): what one entry holds, how it reads, and how entries hang together. An entry is one thing that was done
// in Files: paths, sizes, times and the way back each action answered with. Never what a file says. Pure.
import { parentPath } from "../policy";

export const HISTORY_KEY = "labsHistory";
export const ROWS = "filehistory:";
/** The newest are kept, and nothing older than this. */
export const MOST_ROWS = 1000, KEEP_DAYS = 90, MOST_ITEMS = 200;
const DAY = 86_400_000;

export const KINDS = [
  { id: "made", label: "New", icon: "plus" }, { id: "changed", label: "Changed", icon: "edit" }, { id: "renamed", label: "Renamed", icon: "text" },
  { id: "moved", label: "Moved", icon: "folder" }, { id: "copied", label: "Copied", icon: "copy" }, { id: "tidied", label: "Tidied", icon: "wand" },
  { id: "trashed", label: "To Trash", icon: "trash" }, { id: "back", label: "Out of Trash", icon: "undo" }, { id: "emptied", label: "Trash emptied", icon: "trash" },
] as const;
export type Kind = typeof KINDS[number]["id"];
const isKind = (v: unknown): v is Kind => KINDS.some((k) => k.id === v);

/** What an item was like when it was done: a file by size and time, a folder by some of the names in it. */
export interface Stamp { size?: number; mtime?: number; names?: string[] }
export interface Step { action: string; input: Record<string, unknown> }
export interface Back { at: number; by: string; /** Where it is now, when that is not where it was. */ path?: string }
export interface Item { from?: string; to?: string; kind: "file" | "dir"; /** Its place in Trash. */ trash?: string; stamp?: Stamp; undo?: Step; back?: Back }
export interface Row {
  id: string; at: number;
  /** The last of several that were done one after another. */
  end?: number;
  kind: Kind;
  /** "" the person, "agent", or whoever else asked: an app's id, "x:" and an outside agent's name, "mini", "rule" for a folder rule. */
  by: string;
  items: Item[];
  /** How many it was, when that is more than are listed. */
  count?: number;
  /** The folder it was done in, for one job. */
  folder?: string;
  /** "added": from this computer. "version": an earlier version put back. "kept": a kept folder put back. */
  how?: "added" | "version" | "kept";
  /** One job is taken back as one. */
  undo?: Step; back?: Back; /** What stayed when it was taken back. */ said?: string;
}

export const leaf = (path: string) => path.split("/").at(-1) || path;
export const plural = (n: number, one: string, more = `${one}s`) => `${n.toLocaleString("en-US")} ${n === 1 ? one : more}`;
export const placeOf = (folder: string) => folder ? `“${leaf(folder)}”` : "the workspace folder";
export const under = (path: string, folder: string) => path === folder || path.startsWith(`${folder}/`);
export const inTrash = (path: string) => under(path, ".mini-trash");
export const newId = (at: number) => `${at.toString(36).padStart(9, "0")}-${crypto.randomUUID().slice(0, 8)}`;
export const timeOf = (key: string) => Number.parseInt(key.slice(ROWS.length).split("-")[0] ?? "", 36);
export const oldest = (now: number) => now - KEEP_DAYS * DAY;

const text = (v: unknown): v is string => typeof v === "string" && v.length < 4096;
const isStep = (v: unknown): v is Step => !!v && text((v as Step).action) && !!(v as Step).input && typeof (v as Step).input === "object";
const isBack = (v: unknown): v is Back => !!v && typeof (v as Back).at === "number" && text((v as Back).by);
/** An entry as it was kept, or nothing when it is not one this Files can read. */
export function readRow(key: string, value: unknown): Row | undefined {
  const v = value as Partial<Row> | null;
  if (!v || typeof v !== "object" || !text(v.id) || key !== ROWS + v.id || typeof v.at !== "number" || !isKind(v.kind) || !text(v.by) || !Array.isArray(v.items)) return undefined;
  const items = v.items.flatMap((i): Item[] => {
    if (!i || (i.kind !== "file" && i.kind !== "dir") || (i.from !== undefined && !text(i.from)) || (i.to !== undefined && !text(i.to))) return [];
    const { undo, back, ...rest } = i;
    return [{ ...rest, ...(isStep(undo) ? { undo } : {}), ...(isBack(back) ? { back } : {}) }];
  });
  if (!items.length && v.kind !== "emptied") return undefined;
  const { undo, back, ...rest } = v as Row;
  return { ...rest, items, ...(isStep(undo) ? { undo } : {}), ...(isBack(back) ? { back } : {}) };
}
export const sortRows = (rows: Iterable<Row>): Row[] => [...rows].sort((a, b) => b.at - a.at || (a.id < b.id ? 1 : -1));

/** How many it was, and how many of those were taken back. */
export const sizeOf = (row: Row) => row.count ?? row.items.length;
export const isBackAll = (row: Row) => !!row.back || (row.items.length > 0 && row.items.every((i) => i.back));
export const mayTry = (row: Row) => !row.back && (row.undo ? true : row.items.some((i) => i.undo && !i.back));

// ---- how it reads
/** An app's own name, from its id: "dev.mini.browser" is Browser. */
export function whoWords(by: string): string {
  if (!by) return "You";
  if (by === "agent") return "Agent";
  if (by === "mini") return "Mini";
  if (by === "rule") return "A folder rule";
  if (by.startsWith("x:")) return by.slice(2) || "Another agent";
  const name = (by.split(".").at(-1) ?? by).replace(/[-_]+/g, " ").trim();
  return name ? name[0]?.toUpperCase() + name.slice(1) : by;
}
const short = (path: string) => { const all = [...leaf(path)]; return all.length > 60 ? `${all.slice(0, 40).join("")}…${all.slice(-16).join("")}` : all.join(""); };
const q = (path: string) => `“${short(path)}”`;
const only = (values: (string | undefined)[]) => { const [first] = values; return first !== undefined && values.every((v) => v === first) ? first : undefined; };
/** What was done, in one plain sentence without who and when. */
export function said(row: Row): string {
  const n = sizeOf(row), [one] = row.items, single = n === 1 ? one : undefined;
  const files = row.items.every((i) => i.kind === "file") ? "file" : row.items.every((i) => i.kind === "dir") ? "folder" : "item";
  const into = only(row.items.map((i) => i.to === undefined ? undefined : parentPath(i.to))), out = only(row.items.map((i) => i.from === undefined ? undefined : parentPath(i.from)));
  const to = into === undefined ? "" : ` to ${placeOf(into)}`, inside = into === undefined ? "" : ` in ${placeOf(into)}`, many = plural(n, files);
  switch (row.kind) {
    case "made": {
      const verb = row.how === "added" ? "Added" : "Made";
      return single?.to ? `${verb} ${single.kind === "dir" ? "the folder " : ""}${q(single.to)}` : `${verb} ${many}${row.folder === undefined ? inside : ` in ${placeOf(row.folder)}`}`;
    }
    case "changed":
      if (row.how === "version" && single?.to) return `Put an earlier version of ${q(single.to)} back`;
      if (row.how === "kept") return `Put ${plural(n, "item")} in ${placeOf(row.folder ?? "")} back as ${n === 1 ? "it was" : "they were"} kept`;
      return single?.to ? `Changed ${q(single.to)}` : `Changed ${many}${inside}`;
    case "renamed": return single?.from && single.to ? `Renamed ${q(single.from)} to ${q(single.to)}` : `Renamed ${many}${inside}`;
    case "moved": return single?.from && single.to ? `Moved ${q(single.from)} to ${placeOf(parentPath(single.to))}${leaf(single.from) === leaf(single.to) ? "" : ` as ${q(single.to)}`}` : `Moved ${many}${to}`;
    case "copied":
      if (single?.from && single.to) return parentPath(single.from) === parentPath(single.to) ? `Copied ${q(single.from)} as ${q(single.to)}` : `Copied ${q(single.from)} to ${placeOf(parentPath(single.to))}`;
      return `Copied ${many}${to}`;
    case "tidied": return `Tidied ${placeOf(row.folder ?? "")}: ${plural(n, "file")} moved`;
    case "trashed": return single?.from ? `Moved ${single.kind === "dir" ? "the folder " : ""}${q(single.from)} to Trash` : `Moved ${many}${out === undefined ? "" : ` from ${placeOf(out)}`} to Trash`;
    case "back": return single?.to ? `Put ${q(single.to)} back from Trash` : `Put ${many} back from Trash`;
    case "emptied": return `Emptied Trash: ${plural(n, "item")} deleted for good`;
  }
}
/** Where, for the line under it. */
export function whereWords(row: Row): string {
  const from = only(row.items.map((i) => i.from === undefined ? undefined : parentPath(i.from))), to = only(row.items.map((i) => i.to === undefined ? undefined : parentPath(i.to)));
  const full = (folder: string) => folder || "Workspace";
  if (row.kind === "emptied") return "";
  if (row.kind === "tidied" || row.how === "kept") return full(row.folder ?? "");
  if (row.kind === "moved" || row.kind === "copied") return from !== undefined && to !== undefined && from !== to ? `${full(from)} to ${full(to)}` : to === undefined ? "" : full(to);
  const at = row.kind === "trashed" ? from : to;
  return at === undefined ? row.folder === undefined ? "" : full(row.folder) : full(at);
}

// ---- how entries hang together
/** These took what was at `from` somewhere else. */
const TAKES: ReadonlySet<Kind> = new Set(["renamed", "moved", "tidied", "trashed"]);
const wasBack = (row: Row, item: Item) => row.back ?? item.back;
/** Older first, as they happened. */
const inTurn = (rows: readonly Row[]) => [...rows].sort((a, b) => a.at - b.at || (a.id < b.id ? -1 : 1));

/** What took the item away from where `row` left it, and was not taken back itself. */
export function tookLater(rows: readonly Row[], row: Row, item: Item): { row: Row; item: Item } | undefined {
  const at = item.to;
  if (at === undefined) return undefined;
  for (const later of inTurn(rows)) {
    if (later.at < row.at || later.id === row.id || (later.at === row.at && later.id < row.id) || !TAKES.has(later.kind)) continue;
    for (const i of later.items) if (i.from !== undefined && under(at, i.from) && !wasBack(later, i)) return { row: later, item: i };
  }
  return undefined;
}
/** Where an item is by what Files did since: a path, or "trash". */
export function whereNow(rows: readonly Row[], row: Row, item: Item): string | "trash" {
  const mine = wasBack(row, item);
  let at = mine ? mine.path ?? (item.from !== undefined && row.kind !== "copied" && row.kind !== "back" ? item.from : "") : row.kind === "trashed" ? "" : item.to ?? "", held = at || mine ? undefined : item.trash;
  if (mine && !at) return "trash";
  for (const later of inTurn(rows)) {
    if (later.at < (mine?.at ?? row.at) || later.id === row.id) continue;
    if (later.at === row.at && later.id < row.id) continue;
    for (const i of later.items) {
      const back = wasBack(later, i);
      if (held !== undefined) { if (later.kind === "back" && i.trash === held && i.to && !back) { at = i.to; held = undefined; } continue; }
      if (back || i.from === undefined || !TAKES.has(later.kind) || !under(at, i.from)) continue;
      if (later.kind === "trashed") { held = i.trash; if (at !== i.from) return "trash"; }
      else if (i.to !== undefined) at = i.to + at.slice(i.from.length);
    }
  }
  return held !== undefined || !at ? "trash" : at;
}

/** What was done to the one file or folder that is at `path` now: back through its names and places. For a folder, what was done in it too. */
export function historyOf(rows: readonly Row[], path: string): Row[] {
  const found: Row[] = [];
  let at = path;
  for (const row of sortRows(rows)) {
    const hit = row.items.filter((i) => {
      const back = wasBack(row, i);
      return [i.to, i.from, back?.path].some((p) => p !== undefined && (under(p, at) || (p !== "" && under(at, p) && TAKES.has(row.kind))));
    });
    if (!hit.length) continue;
    found.push(hit.length === row.items.length ? row : { ...row, items: hit, count: undefined });
    if (row.back) continue;
    const took = hit.find((i) => !i.back && i.to !== undefined && i.from !== undefined && TAKES.has(row.kind) && under(at, i.to));
    if (took?.to !== undefined && took.from !== undefined) at = took.from + at.slice(took.to.length);
    // It began here: what was done under this name before was to another file.
    else if (hit.some((i) => !i.back && i.to === at) && (row.kind === "made" || row.kind === "copied")) break;
  }
  return found;
}

export const byGroup = (row: Row): "person" | "agent" | "others" => !row.by ? "person" : row.by === "agent" ? "agent" : "others";
/** Every word stands in what it says or in a path it is about. */
export const fits = (row: Row, words: readonly string[]): boolean => {
  if (!words.length) return true;
  const all = `${said(row)} ${row.folder ?? ""} ${row.items.map((i) => `${i.from ?? ""} ${i.to ?? ""}`).join(" ")}`.toLowerCase();
  return words.every((w) => all.includes(w));
};
