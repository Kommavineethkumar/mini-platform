// Walking the workspace's folders from the launcher's field: "/", "./", "plans/" and "docs/no" list what is in that folder,
// folders first. Pure: what was typed and what Files answered, in; the folder it names, its rows and the next words of the
// field, out. usePathWalk.ts asks Files and keeps the state.
//
// A folder is only ever reached through the listing of the one above it, with what Files hides or blocks (dot names, keys,
// credentials) taken out, so nothing it keeps back can be walked into by typing its name.
import { FILES_APP, type CrossHit } from "../../state/crossSearch";
import { fileKind } from "../../state/intents";
import { dateWords } from "../../state/dateWords";
import { bytes, sameDay } from "../../pages/common/format";
import type { PaletteItem } from "../../state/rank";
import { ALIAS_GROUP_KEY, NAMED_GROUP_KEY } from "../picker/rows";
import { SKILLS_GROUP_KEY } from "./agentSkills";
import type { PaletteGroup } from "./bar";
import { FILE_CREATE, FOLDER_CREATE, newPath, type MakeRow } from "./make";

export const LIST_ACTION = "files.list.v1";
export const PATH_GROUP_KEY = "launcher:path";
/** Rows at once; typing the start of a name finds the others. */
export const PATH_ROWS = 100;
const PATH_MAX = 500;

export interface TypedPath {
  /** "/" or "./" when it begins with one, which nothing but a path in the workspace does; else empty. */
  lead: string;
  /** The folders gone into, as typed. */
  folders: string[];
  /** What is typed after the last slash. */
  part: string;
}

const SCHEME = /^[a-z][\w+.-]*:/i;

/**
 * A path in the workspace, or null for words that cannot be one: a web address or any other "x:", a way out of the workspace
 * (".."), a hidden folder. Words with a slash in them that are no path ("and/or", "example.com/a", "12/25") are read as one here
 * and left alone later, since no such folder is there.
 */
export function readPath(typed: string): TypedPath | null {
  const t = typed.trimStart();
  if (!t.includes("/") || t.length > PATH_MAX || /[\p{Cc}\\]/u.test(t)) return null;
  const lead = /^\.?\//.exec(t)?.[0] ?? "";
  if (!lead && SCHEME.test(t)) return null;
  const folders = t.slice(lead.length).split("/"), part = folders.pop() ?? "";
  return folders.some((f) => !f.trim() || f.startsWith(".")) ? null : { lead, folders, part };
}

export interface Entry { path: string; name: string; dir: boolean; size: number; changed: number | null }
export interface Folder { path: string; entries: Entry[] }

/** What Files lists of a folder, folders first and by name, without anything it hides or will not open. */
export function readEntries(out: unknown): Entry[] {
  const list = (out as { entries?: unknown } | null)?.entries;
  if (!Array.isArray(list)) return [];
  const byName = new Intl.Collator(undefined, { numeric: true, sensitivity: "base" });
  return list.flatMap((raw): Entry[] => {
    const e = (raw ?? {}) as Record<string, unknown>;
    if (typeof e.path !== "string" || typeof e.name !== "string" || !e.name || e.name.startsWith(".") || e.hidden === true || e.blocked === true || e.private === true) return [];
    if (e.kind !== "dir" && e.kind !== "file") return [];
    return [{ path: e.path, name: e.name, dir: e.kind === "dir", size: typeof e.size === "number" ? e.size : 0, changed: typeof e.mtime === "number" && e.mtime > 0 ? e.mtime : null }];
  }).sort((a, b) => Number(b.dir) - Number(a.dir) || byName.compare(a.name, b.name));
}

/** The folder typed, among the ones listed: by its exact name, else in any case. */
export function folderNamed(entries: readonly Entry[], name: string): Entry | undefined {
  const low = name.toLowerCase(), dirs = entries.filter((e) => e.dir);
  return dirs.find((e) => e.name === name) ?? dirs.find((e) => e.name.toLowerCase() === low);
}

/** The entries `part` finds: names that start with it, then names that have it in them. */
export function matching(entries: readonly Entry[], part: string): Entry[] {
  const p = part.trim().toLowerCase();
  if (!p) return [...entries];
  const starts = (e: Entry) => e.name.toLowerCase().startsWith(p);
  const whole = (e: Entry) => e.name.toLowerCase() === p;
  const found = entries.filter((e) => e.name.toLowerCase().includes(p));
  return [...found.filter(whole), ...found.filter((e) => starts(e) && !whole(e)), ...found.filter((e) => !starts(e))];
}

/** The same clock as every other found row. */
const clock = dateWords({ hour: "numeric", minute: "2-digit" }, true);
const day = (ms: number, now: number): string => new Date(ms).toLocaleDateString(undefined, { day: "numeric", month: "short", ...(new Date(ms).getFullYear() === new Date(now).getFullYear() ? {} : { year: "numeric" }) });
/** "Changed today at 10:20", "Changed 3 Dec". */
export const changedWords = (ms: number, now: number): string => `Changed ${sameDay(ms, now) ? `today at ${clock(ms)}` : day(ms, now)}`;

const FILE_ICON = { picture: "image", pdf: "reader" } as Readonly<Record<string, string>>;

/** An entry as the found thing every other row for a file is, so its preview, its actions and Return are the same. */
export function entryRow(e: Entry, workspace: string, now: number): PaletteItem {
  const kind = e.dir ? "folder" : "file";
  const sub = [e.dir ? "" : bytes(e.size), e.changed ? changedWords(e.changed, now) : ""].filter(Boolean).join(" · ");
  const hit: CrossHit = { id: `${kind}:${FILES_APP}:${e.path}`, kind, title: e.name, ...(sub ? { sub } : {}), appId: FILES_APP, ref: e.path, workspace };
  return { id: hit.id, kind, title: e.name, ...(sub ? { sub } : {}), icon: e.dir ? "folder" : FILE_ICON[fileKind({ name: e.name })] ?? "file", data: hit };
}

/** The field's words for a path: with a "/" in front where it would otherwise read as something else ("a:b/"). */
export const pathWords = (typed: Pick<TypedPath, "lead">, path: string): string => `${typed.lead || (SCHEME.test(path) ? "/" : "")}${path}`;
/** One folder up from `path`, as the field says it. The workspace's own folder is "/" (or "./", when that is how it was begun). */
export function upWords(typed: Pick<TypedPath, "lead">, path: string): string {
  const up = path.split("/").slice(0, -1).join("/");
  return up ? `${pathWords(typed, up)}/` : typed.lead || "/";
}

const makeRow = (make: "file" | "folder", at: string, title: string): PaletteItem =>
  ({ id: `make:path-${make}`, kind: "view", title, sub: "In this workspace", icon: make, data: { make: { make, name: at, ask: true } satisfies MakeRow } });

/** For a name the folder does not have, and for an empty folder: what can be made there. Each opens its form first, so a slip is not made. */
export function makeHere(folder: string, part: string, can: (action: string) => boolean): PaletteItem[] {
  const at = part.trim() ? newPath(folder ? `${folder}/${part}` : part) : null;
  if (at && "problem" in at) return [];
  const named = at ? at.path : folder ? `${folder}/` : "", where = at ? `: ${at.path}` : folder ? ` in ${folder}` : "";
  return [
    ...(can(FILE_CREATE) ? [makeRow("file", named, `New file${where}`)] : []),
    ...(can(FOLDER_CREATE) ? [makeRow("folder", named, `New folder${where}`)] : []),
  ];
}

const FILES: ReadonlySet<string> = new Set(["file", "recent"]);

export interface Walked {
  /** `folder`: the list is that folder's. `new`: the folder has no such name, so making it comes first and the search follows. */
  how: "folder" | "new";
  title: string;
  items: PaletteItem[];
}

/** What the list shows for `typed` once its folder is known; null when there is nothing to say about it. `whole`: a full path was
 *  pasted, so its last name is all there is, and the one thing of that name is the only one meant. */
export function walked(typed: TypedPath, folder: Folder, workspace: string, now: number, can: (action: string) => boolean, whole = false): Walked | null {
  const like = matching(folder.entries, typed.part), named = whole && typed.part ? like.filter((e) => e.name.toLowerCase() === typed.part.toLowerCase()) : [];
  const found = named.length ? named : like, place = folder.path || "In this workspace's folder";
  if (found.length) return { how: "folder", title: found.length > PATH_ROWS ? `${place}: the first ${PATH_ROWS} of ${found.length}` : place, items: found.slice(0, PATH_ROWS).map((e) => entryRow(e, workspace, now)) };
  // "/word" at the start may be a skill, or nothing: only a path that got somewhere, or "./word", is a name to make.
  if (!typed.folders.length && typed.lead !== "./" && typed.part) return null;
  const items = makeHere(folder.path, typed.part, can);
  return items.length ? { how: typed.part.trim() ? "new" : "folder", title: typed.part.trim() ? `Not in ${folder.path || "this workspace's folder"}` : `${place}, which is empty`, items } : null;
}

/**
 * The folder's rows in the launcher's list. They take the place of the search, which knows nothing of a path, but not of an
 * alias or of the Agent's skills: "/rev" with a skill of that name keeps it first, as in the Agent's own message field.
 */
export function placeWalk(groups: readonly PaletteGroup[], w: Walked | null, typed: TypedPath | null): PaletteGroup[] {
  if (!w || !typed) return [...groups];
  const mine: PaletteGroup = { kind: "file", key: PATH_GROUP_KEY, title: w.title, items: w.items };
  // What the search found by those words (a file further down) is more likely meant than a new one.
  if (w.how === "new") { const found = groups.filter((g) => FILES.has(g.kind) && !g.key); return [...found, mine, ...groups.filter((g) => !found.includes(g))]; }
  const slash = typed.lead === "/" && !typed.folders.length, part = typed.part.trim().toLowerCase();
  const alias = groups.filter((g) => g.key === ALIAS_GROUP_KEY || g.key === NAMED_GROUP_KEY), skills = slash ? groups.filter((g) => g.key === SKILLS_GROUP_KEY) : [];
  const skillFirst = !!part && skills.some((g) => g.items.some((i) => i.title.slice(1).toLowerCase().startsWith(part)));
  return skillFirst ? [...alias, ...skills, mine] : [...alias, mine, ...skills];
}
