// Files to come back to (Labs): what a mark is, and how marks are kept, grouped and carried along when files move. Pure. A mark is kept in the
// app's own storage, one record for each path, and never in the file.
import { contentHash, TRASH_DIR } from "../core";
import { parentPath } from "../policy";
import { daysTo, dueWords, fullDay, startOf, type Clock } from "./day";

export const FLAGS_KEY = "labsFlags";

/** The six marks. The id is what is kept; the name is the person's to change, and the shape says it apart from the colour. */
export const MARKS = [
  { id: "rose", name: "To sign", colour: "Pink diamond" },
  { id: "amber", name: "Waiting", colour: "Yellow circle" },
  { id: "blue", name: "To compare", colour: "Blue square" },
  { id: "green", name: "To pay", colour: "Green triangle" },
  { id: "violet", name: "To read", colour: "Violet star" },
  { id: "grey", name: "Keep", colour: "Grey ring" },
] as const;
export type MarkId = (typeof MARKS)[number]["id"];
export const isMarkId = (value: unknown): value is MarkId => MARKS.some((m) => m.id === value);

export const MAX_WORDS = 140, MAX_NAME = 24;
export type Names = Partial<Record<MarkId, string>>;
export const nameOf = (id: MarkId, names: Names): string => names[id] || MARKS.find((m) => m.id === id)?.name || "";
const tidyText = (value: unknown, most: number): string => typeof value === "string" ? [...value.replace(/\s+/g, " ").trim()].slice(0, most).join("") : "";
/** The names as stored, and as typed: a name left empty, or the same as it was, is Files' own. */
export function readNames(value: unknown): Names {
  const held = (value as { names?: unknown } | null | undefined)?.names, out: Names = {};
  if (!held || typeof held !== "object") return out;
  for (const m of MARKS) { const name = tidyText((held as Record<string, unknown>)[m.id], MAX_NAME); if (name && name !== m.name) out[m.id] = name; }
  return out;
}

export const NAMES_UNREAD = "The names you gave your marks could not be read. Nothing was changed, and what was kept is still there. An update of Mini, or a backup, may bring them back.";
/** What to store in place of `was`. A name in it that this Files does not know stays; throws `NAMES_UNREAD` when none of it can be read. */
export function namesOver(was: unknown, names: Names): { v: 1; names: Record<string, unknown> } {
  const held = was === undefined || was === null ? {} : (was as { names?: unknown }).names;
  if (!held || typeof held !== "object" || Array.isArray(held)) throw new Error(NAMES_UNREAD);
  return { v: 1, names: { ...Object.fromEntries(Object.entries(held).filter(([id, name]) => !isMarkId(id) || typeof name !== "string")), ...names } };
}

export interface Draft { mark: MarkId; words?: string; day?: string }
export interface Mark extends Draft { path: string; kind: "file" | "dir"; /** When it was marked. */ at: number; /** How big the file was when last seen, to know it again. */ size?: number }

export const MARK_PREFIX = "files:mark:";
export const NAMES_KEY = "files:marknames";
export const LATELY_KEY = "files:marklately";
const MAX_KEY_BYTES = 512;
/** Where the marks of all that is inside `folder` begin. */
export const insidePrefix = (folder: string): string => `${MARK_PREFIX}/${folder}/`;
/** Paths too long for a key are kept under what they add up to; the record itself always has the whole path. */
export const LONG_PREFIX = `${MARK_PREFIX}~`;
export const markKey = (path: string): string => {
  const key = `${MARK_PREFIX}/${path}`;
  return new TextEncoder().encode(key).length <= MAX_KEY_BYTES ? key : LONG_PREFIX + contentHash(path) + contentHash([...path].reverse().join(""));
};
/** What storage holds under a key, or nothing when it cannot be used. */
export function readMark(key: string, value: unknown): Mark | undefined {
  const v = value as Partial<Record<keyof Mark, unknown>> | null | undefined;
  if (!v || typeof v !== "object" || typeof v.path !== "string" || !v.path || markKey(v.path) !== key || !isMarkId(v.mark)) return undefined;
  const words = tidyText(v.words, MAX_WORDS), day = typeof v.day === "string" && startOf(v.day) !== undefined ? v.day : undefined;
  return { path: v.path, kind: v.kind === "dir" ? "dir" : "file", mark: v.mark, at: typeof v.at === "number" && Number.isFinite(v.at) ? v.at : 0,
    ...(words ? { words } : {}), ...(day ? { day } : {}), ...(typeof v.size === "number" && v.size >= 0 ? { size: v.size } : {}) };
}
export const cleanDraft = (d: Draft): Draft => { const words = tidyText(d.words, MAX_WORDS); return { mark: d.mark, ...(words ? { words } : {}), ...(d.day ? { day: d.day } : {}) }; };
export const sameMark = (a: Mark | undefined, b: Mark | undefined): boolean => a === b || (!!a && !!b && (["path", "kind", "mark", "at", "words", "day", "size"] as const).every((k) => a[k] === b[k]));

export const inTrash = (path: string): boolean => path.startsWith(`${TRASH_DIR}/`);
export const leaf = (path: string): string => path.slice(path.lastIndexOf("/") + 1);
/** A name for a line of its own: a long one is cut in the middle, so its ending stays. */
export const short = (path: string): string => { const name = [...leaf(path)]; return name.length > 44 ? `${name.slice(0, 28).join("")}…${name.slice(-14).join("")}` : name.join(""); };
export const placeOf = (path: string): string => parentPath(path) || "Workspace";
export const plural = (n: number, one: string, many = `${one}s`): string => `${n.toLocaleString("en-US")} ${n === 1 ? one : many}`;

/** A mark in words: "To sign: a signature from Omar, Friday 26 December, 2 days late". */
export function markWords(m: Draft, names: Names, clock: Clock): string {
  const day = m.day ? [fullDay(m.day, clock), ...(daysTo(m.day, clock.now) <= 1 ? [dueWords(m.day, clock)] : [])].join(", ") : "";
  return [m.words ? `${nameOf(m.mark, names)}: ${m.words}` : nameOf(m.mark, names), day].filter(Boolean).join(", ");
}

// ---- marks used lately: one press gives another file the same
export const MAX_LATELY = 3;
const sameUse = (a: Draft, b: Draft) => a.mark === b.mark && (a.words ?? "").toLowerCase() === (b.words ?? "").toLowerCase();
/** The newest first. A day belongs to one file, so it is not used again. */
export const addLately = (all: readonly Draft[], one: Draft): Draft[] => { const { day: _day, ...use } = cleanDraft(one); return [use, ...all.filter((d) => !sameUse(d, use))].slice(0, MAX_LATELY); };
export const readLately = (value: unknown): Draft[] => (Array.isArray(value) ? value : []).flatMap((v): Draft[] => {
  const d = v as Partial<Draft> | null;
  return isMarkId(d?.mark) ? [cleanDraft({ mark: d.mark, words: d.words })] : [];
}).slice(0, MAX_LATELY);

// ---- the page of marked files
export interface Group { id: string; title: string; /** A group by mark has its mark beside the title. */ mark?: MarkId; items: Mark[] }
const byName = (a: Mark, b: Mark) => leaf(a.path).localeCompare(leaf(b.path), undefined, { numeric: true, sensitivity: "base" }) || (a.path < b.path ? -1 : 1);
const byDay = (a: Mark, b: Mark) => (a.day ?? "9") < (b.day ?? "9") ? -1 : (a.day ?? "9") > (b.day ?? "9") ? 1 : byName(a, b);
const DAY_GROUPS = [["late", "Late"], ["today", "Today"], ["week", "Next 7 days"], ["later", "Later"], ["none", "No day"]] as const;
export function groupMarks(marks: readonly Mark[], by: "day" | "mark", names: Names, now: number): Group[] {
  if (by === "mark") return MARKS.map((m) => ({ id: m.id, title: nameOf(m.id, names), mark: m.id, items: marks.filter((x) => x.mark === m.id).sort(byDay) })).filter((g) => g.items.length);
  const held = new Map<string, Mark[]>(DAY_GROUPS.map(([id]) => [id, []]));
  for (const m of marks) { const n = m.day ? daysTo(m.day, now) : undefined; held.get(n === undefined ? "none" : n < 0 ? "late" : n === 0 ? "today" : n <= 7 ? "week" : "later")?.push(m); }
  return DAY_GROUPS.map(([id, title]) => ({ id, title, items: (held.get(id) ?? []).sort(id === "none" ? (a, b) => b.at - a.at || byName(a, b) : byDay) })).filter((g) => g.items.length);
}
/** How many marked things each folder holds, however deep. */
export function countInside(marks: Iterable<Mark>): Map<string, number> {
  const out = new Map<string, number>();
  for (const m of marks) if (!inTrash(m.path)) for (let at = parentPath(m.path); at; at = parentPath(at)) out.set(at, (out.get(at) ?? 0) + 1);
  return out;
}

// ---- following
/** Where `path` is once `from` is at `to`: itself, or what is inside it. */
export const movedPath = (path: string, from: string, to: string): string => path === from ? to : path.startsWith(`${from}/`) ? to + path.slice(from.length) : path;
export interface Step { was: Mark; next: Mark }
export const followSteps = (marks: readonly Mark[], moved: (path: string) => string): Step[] => marks.flatMap((was) => { const path = moved(was.path); return path === was.path ? [] : [{ was, next: { ...was, path } }]; });
