// The start page (Labs): what it shows and in what order, how what is here is counted, where Back and Forward lead, and how a few
// letters find a folder. Pure: the clock is handed in.
import type { HomeTone } from "@mini/kit";
import { contentHash, formatBytes } from "../core";
import { midnight, shortDay, type Clock } from "../finder/dates";
import { kindOf, KINDS, type Kind } from "../finder/model";
import { fold } from "../finder/words";
import { parentPath } from "../policy";
import type { Pin } from "./pins";

export * from "./pins";

export const leafOf = (path: string): string => path.slice(path.lastIndexOf("/") + 1);
export const placeWords = (path: string): string => parentPath(path) || "Workspace";
export const plural = (n: number, one: string, many = `${one}s`): string => `${n.toLocaleString("en-US")} ${n === 1 ? one : many}`;

// ---------------------------------------------------------------- what the person chose

/** The parts of the page, in the order they stand. */
export const PARTS = [
  { id: "recent", label: "Carry on", sub: "The files you opened last" },
  { id: "bookmarks", label: "Bookmarks", sub: "Folders and files you keep at hand" },
  { id: "collections", label: "Collections", sub: "Files kept together, from any folder" },
  { id: "changes", label: "Changed lately", sub: "The newest files, by day" },
  { id: "waiting", label: "Waiting for you", sub: "Edits not saved, and marked files" },
  { id: "rules", label: "Sorted by rules", sub: "What the folder rules did lately" },
  { id: "searches", label: "Kept searches", sub: "From Find a file" },
  { id: "checkpoints", label: "Checkpoints", sub: "The last versions kept" },
  { id: "space", label: "What is in here", sub: "How much each kind of file takes" },
] as const;
export type PartId = (typeof PARTS)[number]["id"];
const OFF_AT_FIRST: readonly PartId[] = ["checkpoints"];

export interface Prefs { /** What Files opens with. */ opens: "start" | "last"; hidden: PartId[] }
export const PREFS_KEY = "files:start";
export const FIRST_PREFS: Prefs = { opens: "start", hidden: [...OFF_AT_FIRST] };
export function readPrefs(value: unknown): Prefs {
  const v = value as { opens?: unknown; hidden?: unknown } | null | undefined;
  if (!v || typeof v !== "object" || !Array.isArray(v.hidden)) return FIRST_PREFS;
  return { opens: v.opens === "last" ? "last" : "start", hidden: PARTS.map((p) => p.id).filter((id) => (v.hidden as unknown[]).includes(id)) };
}
export const togglePart = (prefs: Prefs, id: PartId, on: boolean): Prefs => ({ ...prefs, hidden: on ? prefs.hidden.filter((h) => h !== id) : [...prefs.hidden.filter((h) => h !== id), id] });

export const LAST_KEY = "files:start:last";
/** Where the person left off: a folder, and the file that was open in it. */
export interface Last { folder: string; file?: string }
export function readLast(value: unknown): Last | undefined {
  const v = value as Partial<Last> | null | undefined;
  if (!v || typeof v.folder !== "string") return undefined;
  return { folder: v.folder, ...(typeof v.file === "string" && v.file ? { file: v.file } : {}) };
}

// ---------------------------------------------------------------- bookmarks: the folders Files keeps already, and files beside them

/** What was kept, with the folders as they are bookmarked now: one that is new stands last, one that was taken away is gone. */
export function joinPins(kept: readonly Pin[], folders: readonly string[]): Pin[] {
  const now = new Set(folders), known = new Set(kept.flatMap((p) => p.kind === "dir" ? [p.path] : []));
  return [...kept.filter((p) => p.kind === "file" || now.has(p.path)), ...folders.filter((path) => !known.has(path)).map((path): Pin => ({ path, kind: "dir" }))];
}
export const samePin = (a: Pin, b: Pin): boolean => a.path === b.path && a.kind === b.kind;
/** One moved to another place in the row. */
export function moveTo<T>(all: readonly T[], from: number, to: number): T[] {
  const out = [...all], [one] = out.splice(from, 1);
  if (one !== undefined) out.splice(Math.max(0, Math.min(out.length, to)), 0, one);
  return out;
}

// ---------------------------------------------------------------- what is in here

export interface Fact { path: string; size: number; mtime: number }
export interface KindSum { kind: Kind; files: number; size: number }
export const KIND_TONE: Readonly<Record<Kind, HomeTone | undefined>> = {
  document: "blue", sheet: "green", slides: "orange", picture: "pink", sound: "amber", video: "violet", code: "teal", zip: "red", other: undefined,
};
export const kindInfo = (kind: Kind) => KINDS.find((k) => k.id === kind) ?? { id: "other" as const, label: "Other", icon: "file" };
export const iconOf = (pin: { path: string; kind: string }): string => pin.kind === "dir" ? "folder" : kindInfo(kindOf(leafOf(pin.path))).icon;

/** Each kind with how many files and how much room, the one that takes the most first. */
export function sumKinds(files: Iterable<Fact>): KindSum[] {
  const sums = new Map<Kind, KindSum>();
  for (const f of files) {
    const kind = kindOf(leafOf(f.path)), sum = sums.get(kind) ?? { kind, files: 0, size: 0 };
    sum.files++; sum.size += f.size;
    sums.set(kind, sum);
  }
  return [...sums.values()].sort((a, b) => b.size - a.size || b.files - a.files);
}
/** How wide each kind is drawn, in parts of a hundred: its share, but never so thin that it cannot be seen or pressed. */
export function widths(sums: readonly KindSum[], least = 1.5): number[] {
  const whole = sums.reduce((n, s) => n + s.size, 0);
  if (!whole) return sums.map(() => 100 / (sums.length || 1));
  const raw = sums.map((s) => (s.size / whole) * 100), small = raw.filter((w) => w < least), room = 100 - small.length * least, large = raw.reduce((n, w) => n + (w < least ? 0 : w), 0);
  return raw.map((w) => w < least ? least : (w / large) * room);
}
export function shareWords(size: number, whole: number): string {
  if (!whole || !size) return "0%";
  const share = (size / whole) * 100;
  return share < 1 ? "under 1%" : `${Math.round(share)}%`;
}
export type FilesBy = "date" | "size" | "name";
const byName = new Intl.Collator(undefined, { numeric: true, sensitivity: "base" });
const nameOrder = (a: Fact, b: Fact) => byName.compare(leafOf(a.path), leafOf(b.path)) || (a.path < b.path ? -1 : 1);
export const sortFacts = (files: readonly Fact[], by: FilesBy): Fact[] => [...files].sort(by === "name" ? nameOrder : by === "size" ? (a, b) => b.size - a.size || nameOrder(a, b) : (a, b) => b.mtime - a.mtime || nameOrder(a, b));

export const COUNT_KEY = "files:start:count";
/** Newest files that are kept with a count, and folders to go to. */
export const NEWEST = 40, MAX_FOLDERS = 5000, MAX_FOLDER_CHARS = 400_000;
/** An entry of the workspace's top folder. */
export interface TopEntry { name: string; kind: string; size: number; mtime?: number | null; hidden?: boolean; blocked?: boolean }
/** What the top folder held, as one short text: when it reads otherwise, a count made before is not to be trusted. */
export const topOf = (entries: readonly TopEntry[]): string => contentHash(entries.filter((e) => !e.hidden && !e.blocked).map((e) => `${e.name}/${e.kind === "dir" ? "" : e.size}/${Math.floor((e.mtime ?? 0) / 1000)}`).sort().join("\n"));
export interface Counted { at: number; /** How long it took, and what stood in the top folder. */ took: number; top: string; files: number; size: number; kinds: KindSum[]; newest: Fact[]; folders: string[]; /** It gave up before the end, or could not read everything. */ partly: boolean }
export function countedOf(files: readonly Fact[], folders: readonly string[], partly: boolean, at: number, took = 0, top = ""): Counted {
  let chars = 0;
  const some = folders.slice(0, MAX_FOLDERS).filter((path) => { chars += path.length + 3; return chars <= MAX_FOLDER_CHARS; });
  return { at, took, top, files: files.length, size: files.reduce((n, f) => n + f.size, 0), kinds: sumKinds(files), newest: sortFacts(files.filter((f) => f.mtime > 0), "date").slice(0, NEWEST), folders: some, partly };
}
const isNumber = (x: unknown): x is number => typeof x === "number" && Number.isFinite(x) && x >= 0;
export function readCounted(value: unknown): Counted | undefined {
  const v = value as (Partial<Counted> & { v?: unknown }) | null | undefined;
  if (v?.v !== 1 || !isNumber(v.at) || !isNumber(v.files) || !isNumber(v.size) || !Array.isArray(v.kinds) || !Array.isArray(v.newest) || !Array.isArray(v.folders)) return undefined;
  return {
    at: v.at, took: isNumber(v.took) ? v.took : 0, top: typeof v.top === "string" ? v.top : "", files: v.files, size: v.size, partly: v.partly === true, folders: v.folders.filter((f): f is string => typeof f === "string"),
    kinds: v.kinds.filter((k) => KINDS.some((x) => x.id === k?.kind) && isNumber(k.files) && isNumber(k.size)),
    newest: v.newest.filter((f) => typeof f?.path === "string" && isNumber(f.size) && isNumber(f.mtime)),
  };
}

// ---------------------------------------------------------------- by day

export interface Day { key: string; label: string; files: Fact[] }
export function dayWords(at: number, clock: Clock): string {
  const ago = Math.round((midnight(clock.now) - midnight(at)) / 86_400_000);
  return ago <= 0 ? "Today" : ago === 1 ? "Yesterday" : ago < 7 ? new Date(at).toLocaleDateString(clock.locale, { weekday: "long" }) : shortDay(at, clock);
}
/** The files, newest first, under the days they changed on. */
export function byDay(files: readonly Fact[], clock: Clock): Day[] {
  const days: Day[] = [];
  for (const file of files) {
    // A date that is still to come (a clock that was wrong, a file from elsewhere) counts as today.
    const day = midnight(Math.min(file.mtime, clock.now)), key = `${day}`, last = days[days.length - 1];
    if (last?.key === key) last.files.push(file); else days.push({ key, label: dayWords(day, clock), files: [file] });
  }
  return days;
}
/** The one line on top: how things stand, in words. */
export function headline(counted: Counted | undefined, clock: Clock): string {
  if (!counted) return "Your files";
  const today = midnight(clock.now), week = midnight(clock.now, -6), most = counted.newest.length >= NEWEST;
  const since = (from: number) => counted.newest.filter((f) => f.mtime >= from).length, words = (n: number, when: string) => `${n >= NEWEST && most ? `${NEWEST} or more files` : plural(n, "file")} changed ${when}`;
  const now = since(today), lately = since(week);
  return now ? words(now, "today") : lately ? words(lately, "in the last 7 days") : counted.files ? "Nothing changed in the last 7 days" : "Your files";
}

/** "47 files in 12 folders, 10.1 MB in all". */
export const totalWords = (c: Counted): string => `${plural(c.files, "file")}${c.folders.length ? ` in ${plural(c.folders.length, "folder")}` : ""}${c.size ? `, ${formatBytes(c.size)} in all` : ""}`;

// ---------------------------------------------------------------- back and forward

export type Stop = { t: "start"; /** One kind of file, or all of them, opened from the page. */ of?: Kind | "all" } | { t: "folder"; folder: string; file?: string };
export interface Trail { stops: Stop[]; at: number }
export const NO_TRAIL: Trail = { stops: [], at: -1 };
const MAX_STOPS = 60;
export const sameStop = (a: Stop | undefined, b: Stop | undefined): boolean => !!a && !!b && (a.t === "start" ? b.t === "start" && a.of === b.of : b.t === "folder" && a.folder === b.folder);
/** The view is at `stop` now. `aim`: the place in the trail that Back or Forward was on its way to. */
export function visit(trail: Trail, stop: Stop, aim?: number): Trail {
  if (aim !== undefined && sameStop(trail.stops[aim], stop)) return { ...trail, at: aim };
  if (sameStop(trail.stops[trail.at], stop)) return trail;
  const stops = [...trail.stops.slice(0, trail.at + 1), stop].slice(-MAX_STOPS);
  return { stops, at: stops.length - 1 };
}
/** Without a place that is not there any more. */
export function without(trail: Trail, index: number): Trail {
  const stops = trail.stops.filter((_, i) => i !== index);
  return { stops, at: index < trail.at ? trail.at - 1 : trail.at };
}
export const stopName = (stop: Stop | undefined): string => !stop ? "" : stop.t === "start" ? stop.of === undefined ? "Start page" : stop.of === "all" ? "All files" : kindInfo(stop.of).label : stop.folder ? leafOf(stop.folder) : "Workspace";

// ---------------------------------------------------------------- go to a folder

export interface Found { path: string; /** The letters that were typed, as places in `path`. */ marks: [from: number, to: number][] }
/**
 * Folders that fit what was typed: each part of it ("stu con", "stu/con") has to stand in the path, in that order. A folder whose own
 * name begins with the last part comes first, then one that holds it, then the ones that only stand under such a folder; the shorter
 * path wins, and one that was visited lately goes before its equals.
 */
export function findFolders(folders: Iterable<string>, typed: string, lately: readonly string[] = [], most = 8): Found[] {
  const parts = fold(typed).split(/[\s/\\]+/).filter(Boolean), last = parts[parts.length - 1];
  if (last === undefined) return lately.slice(0, most).map((path) => ({ path, marks: [] }));
  const at = new Map(lately.map((path, i) => [path, i])), hits: (Found & { score: number })[] = [];
  for (const path of folders) {
    const low = fold(path), marks: [number, number][] = [];
    // Folding may change how long a name is (accents written as two signs): then nothing is underlined.
    const same = low.length === path.length;
    let from = 0, fits = true;
    for (const part of parts.slice(0, -1)) { const i = low.indexOf(part, from); if (i < 0) { fits = false; break; } marks.push([i, i + part.length]); from = i + part.length; }
    if (!fits) continue;
    const name = low.lastIndexOf("/") + 1, own = low.indexOf(last, Math.max(name, from)), i = own >= 0 ? own : low.indexOf(last, from);
    if (i < 0) continue;
    marks.push([i, i + last.length]);
    const word = i === 0 || /[/\s_.-]/.test(low[i - 1] ?? "");
    const rank = own < 0 ? 4 : low.slice(name) === last ? 0 : own === name ? 1 : word ? 2 : 3;
    hits.push({ path, marks: same ? marks : [], score: rank * 10_000 + (at.has(path) ? 0 : 1000) + Math.min(999, path.split("/").length * 40 + path.length) });
  }
  return hits.sort((a, b) => a.score - b.score || byName.compare(a.path, b.path)).slice(0, most).map(({ path, marks }) => ({ path, marks }));
}

/** The top of the workspace is a place to go to as well: last under what was visited, and when its name is typed. */
export function withTop(found: Found[], typed: string): Found[] {
  const word = fold(typed.trim());
  return !word || "workspace".startsWith(word) ? [...found, { path: "", marks: [] }] : found;
}

// ---------------------------------------------------------------- small previews

/** The beginning of a text as it stands on a small page: headings, a few lines, no marks of the notation. */
export interface Line { text: string; as?: "h" | "li" }
export function firstLines(text: string, markdown: boolean, most = 9): Line[] {
  const out: Line[] = [];
  let front = markdown && /^---\r?\n/.test(text);
  for (const raw of text.split(/\r?\n/).slice(front ? 1 : 0)) {
    if (front) { if (/^---\s*$/.test(raw)) front = false; continue; }
    if (out.length >= most) break;
    if (!markdown) { if (raw.trim() || out.length) out.push({ text: raw.replace(/\t/g, "  ").slice(0, 90) }); continue; }
    const line = raw.trim();
    if (!line || /^(```|~~~|---|\*\*\*|<!--|\|?[\s:|-]+\|?$)/.test(line)) continue;
    const head = /^#{1,6}\s+(.*)$/.exec(line), item = /^(?:[-*+]|\d+[.)])\s+(?:\[[ xX]\]\s+)?(.*)$/.exec(line);
    const plain = (head?.[1] ?? item?.[1] ?? line.replace(/^>\s*/, "")).replace(/!\[([^\]]*)\]\([^)]*\)/g, "$1").replace(/\[([^\]]+)\]\([^)]*\)/g, "$1").replace(/(\*\*|__|`|~~)/g, "").replace(/(^|\s)[*_](\S[^*_]*)[*_](?=\s|[.,;:!?]|$)/g, "$1$2").replace(/^\||\|$/g, "").replace(/\s*\|\s*/g, "  ").trim();
    if (plain) out.push({ text: plain.slice(0, 120), ...(head ? { as: "h" as const } : item ? { as: "li" as const } : {}) });
  }
  while (out.length && !out[out.length - 1]?.text.trim()) out.pop();
  return out;
}
/** The first cells of a table. */
export function firstCells(text: string, separator: string, rows = 6, columns = 4): string[][] {
  const out: string[][] = [];
  for (const line of text.split(/\r?\n/)) {
    if (out.length >= rows) break;
    if (!line.trim()) continue;
    const cells: string[] = [];
    let cell = "", quoted = false;
    for (let i = 0; i < line.length && cells.length < columns; i++) {
      const c = line[i];
      if (c === '"' && (quoted || !cell.trim())) { if (quoted && line[i + 1] === '"') { cell += '"'; i++; } else quoted = !quoted; }
      else if (!quoted && c === separator) { cells.push(cell); cell = ""; }
      else cell += c;
    }
    if (cells.length < columns) cells.push(cell);
    out.push(cells.map((x) => x.trim().slice(0, 24)));
  }
  return out;
}
