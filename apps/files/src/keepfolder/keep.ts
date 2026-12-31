// Keep a folder as it is now (Labs, `labsFolderCheckpoint`): what is left out of a kept version, what changed since it was kept,
// and how to say it. Pure: no imports, so the worker and the view share it and it can be checked on its own.

/** Kept folders live inside the workspace, as Trash does: one folder of copies for each, and a small stored row (keepActions.ts). */
export const KEPT_DIR = ".mini-checkpoints";
export const KEPT_PREFIX = "files:kept-folder:";
/** The person is asked to delete one when a workspace holds this many, or this much. Nothing kept is ever deleted for them. */
export const MOST_KEPT = 10;
export const MOST_KEPT_BYTES = 300 * 1024 * 1024;
export const NAME_LENGTH = 80;

export type LeftWhy = "git" | "installed" | "protected" | "link" | "name" | "deep" | "closed";
export interface LeftOut { path: string; why: LeftWhy }
export interface KeptFolder {
  id: string;
  /** The folder in the workspace; empty for the workspace folder. It follows a rename or a move. */
  path: string;
  /** What the person called it, or nothing. */
  name: string;
  at: number; files: number; bytes: number;
  /** At most 20 of the items that are not in it, and how many there are. */
  left: LeftOut[]; leftCount: number;
}

export type KeptFile = [rel: string, size: number, mtime: number | null];
/** All that a kept version holds, in a file beside its copies: too much for one stored row. */
export interface KeptIndex { v: 1; folders: string[]; files: KeptFile[]; left: string[] }
/** A folder as it is on disk now. */
export interface Scan { folders: Set<string>; files: Map<string, { size: number; mtime: number | null }>; left: LeftOut[]; bytes: number }

export type ChangeKind = "changed" | "gone" | "new";
export interface ChangedItem {
  /** From the kept folder, not from the workspace. */
  path: string;
  change: ChangeKind;
  kind: "file" | "dir";
  /** The file as it is now, or as it was kept when it is gone; of a folder, all in it. */
  size: number;
  /** Files in a new folder. */
  files?: number;
  /** What it is like now, so that a later change is noticed. Empty for something that is gone. */
  state: string;
}

export const copyOf = (id: string, rel: string): string => `${KEPT_DIR}/${id}/files/${rel}`;
export const isKeptDir = (path: string): boolean => path === KEPT_DIR || path.startsWith(`${KEPT_DIR}/`);
const under = (path: string, folder: string) => path.startsWith(`${folder}/`);
const above = (path: string) => path.slice(0, Math.max(0, path.lastIndexOf("/")));
export const leaf = (path: string): string => path.slice(path.lastIndexOf("/") + 1);

/** Folders and files that are never kept, by name: Git's own store, and code that a tool installs again. */
export const leftByName = (name: string): LeftWhy | undefined => name === ".git" ? "git" : name === "node_modules" ? "installed" : undefined;

export const fileState = (size: number, mtime: number | null): string => `${size}:${mtime ?? ""}`;
const folderState = (now: Scan, folder: string, hash: (text: string) => string) => hash([
  ...[...now.folders].filter((path) => under(path, folder)),
  ...[...now.files].filter(([path]) => under(path, folder)).map(([path, file]) => `${path}:${fileState(file.size, file.mtime)}`),
].sort().join("\n"));

/**
 * What is different now. A file of the same size and time is taken as the same, as Git does; one of the same size and
 * another time comes back in `unsure`, for the caller to read. A folder that is new and holds nothing Files leaves out is one item.
 */
export function changesSince(kept: KeptIndex, now: Scan, hash: (text: string) => string): { items: ChangedItem[]; unsure: ChangedItem[]; same: number } {
  const items: ChangedItem[] = [], unsure: ChangedItem[] = [], had = new Set(kept.files.map(([path]) => path)), hadFolders = new Set(kept.folders), left = new Set(kept.left);
  let same = 0;
  for (const [path, size, mtime] of kept.files) {
    const file = now.files.get(path);
    if (!file) { items.push({ path, change: "gone", kind: "file", size, state: "" }); continue; }
    const item: ChangedItem = { path, change: "changed", kind: "file", size: file.size, state: fileState(file.size, file.mtime) };
    if (file.size !== size) items.push(item);
    else if (mtime !== null && file.mtime === mtime) same++;
    else unsure.push(item);
  }
  // A folder comes back with its files, so only one that held nothing is an item of its own.
  const held = new Set<string>();
  for (const path of [...had, ...hadFolders]) for (let at = above(path); at; at = above(at)) held.add(at);
  for (const path of kept.folders) if (!now.folders.has(path) && !held.has(path)) items.push({ path, change: "gone", kind: "dir", size: 0, state: "" });

  const whole: string[] = [];
  for (const folder of [...now.folders].sort((a, b) => a.split("/").length - b.split("/").length)) {
    if (hadFolders.has(folder) || whole.some((path) => under(folder, path))) continue;
    // Something in it was left out, then or now: its files are named one by one, so nothing goes to Trash unseen.
    if (now.left.some((item) => under(item.path, folder)) || kept.left.some((path) => under(path, folder))) continue;
    whole.push(folder);
    const inside = [...now.files].filter(([path]) => under(path, folder));
    items.push({ path: folder, change: "new", kind: "dir", size: inside.reduce((n, [, file]) => n + file.size, 0), files: inside.length, state: folderState(now, folder, hash) });
  }
  for (const [path, file] of now.files) {
    if (had.has(path) || left.has(path) || whole.some((folder) => under(path, folder))) continue;
    items.push({ path, change: "new", kind: "file", size: file.size, state: fileState(file.size, file.mtime) });
  }
  return { items, unsure, same };
}

/** Made once: `localeCompare` with options makes one for every two paths. */
const byPath = new Intl.Collator(undefined, { numeric: true, sensitivity: "base" });
const ORDER: Record<ChangeKind, number> = { changed: 0, gone: 1, new: 2 };
export const inOrder = (items: readonly ChangedItem[]): ChangedItem[] => [...items].sort((a, b) => ORDER[a.change] - ORDER[b.change] || byPath.compare(a.path, b.path) || (a.path < b.path ? -1 : 1));
/** One name can be both gone (the file) and new (a folder that took its name). */
export const keyOf = (item: Pick<ChangedItem, "path" | "change">): string => `${item.change}\n${item.path}`;

/** A stored list may have been changed from outside Mini, so each path is checked before it is used. */
export const safeRel = (path: unknown): path is string => typeof path === "string" && !!path && !/[\\\0]/.test(path) && path.split("/").every((part) => part && part !== "." && part !== "..");
export function readIndex(text: string): KeptIndex | undefined {
  try {
    const value = JSON.parse(text) as Partial<KeptIndex> | null;
    if (value?.v !== 1 || !Array.isArray(value.folders) || !Array.isArray(value.files) || !Array.isArray(value.left)) return undefined;
    if (!value.folders.every(safeRel) || !value.left.every(safeRel)) return undefined;
    return value.files.every((file) => Array.isArray(file) && safeRel(file[0]) && typeof file[1] === "number" && (file[2] === null || typeof file[2] === "number")) ? value as KeptIndex : undefined;
  } catch { return undefined; }
}

export const plural = (n: number, one: string, many = `${one}s`): string => `${n.toLocaleString("en-US")} ${n === 1 ? one : many}`;
const list = (parts: string[]) => parts.length < 2 ? parts.join("") : `${parts.slice(0, -1).join(", ")} and ${parts.at(-1)}`;
export const placeWords = (path: string): string => path ? `“${leaf(path)}”` : "the workspace folder";

const WHY: Record<LeftWhy, string> = {
  git: "Git’s own store", installed: "Installed code", protected: "Holds passwords or keys", link: "A link to another place",
  name: "A name Files cannot use", deep: "Too many folders deep", closed: "Mini keeps it closed",
};
export const whyWords = (why: LeftWhy): string => WHY[why] ?? "Files leaves it out";

/** "2 files changed, 1 is gone and 3 are new", or that nothing did. */
export function changeWords(items: readonly ChangedItem[]): string {
  const n = (kind: ChangeKind) => items.filter((item) => item.change === kind).length;
  const changed = n("changed"), gone = n("gone"), fresh = n("new");
  const parts = [changed ? `${plural(changed, "file")} changed` : "", gone ? `${changed ? gone.toLocaleString("en-US") : plural(gone, "item")} ${gone === 1 ? "is" : "are"} gone` : "", fresh ? `${changed || gone ? fresh.toLocaleString("en-US") : plural(fresh, "item")} ${fresh === 1 ? "is" : "are"} new` : ""].filter(Boolean);
  return parts.length ? list(parts) : "Nothing changed";
}

export interface StayedAs { name: string; reason: string }
/** What putting back did, or its undo. */
export function putBackWords(path: string, back: number, trashed: number, left: readonly StayedAs[], undone = false): string {
  const said = [back ? undone ? left.length ? `Undid ${plural(back, "item")} in ${placeWords(path)}.` : `${path ? placeWords(path) : "The workspace folder"} is as it was before.` : `Put back ${plural(back, "item")} in ${placeWords(path)}.` : ""];
  if (trashed && !undone) said.push(`Moved ${plural(trashed, "new item")} to Trash.`);
  if (!back && (!trashed || undone)) said.push(undone ? "Nothing was undone." : "Nothing was put back.");
  if (left.length) said.push(`${plural(left.length, "item")} ${left.length === 1 ? "was" : "were"} left as ${left.length === 1 ? "it is" : "they are"}.`);
  return said.filter(Boolean).join(" ");
}
/** The same with the names, for an agent or a log. */
export const withNames = (words: string, left: readonly StayedAs[]): string =>
  [words, ...left.slice(0, 5).map((item) => `- ${item.name}: ${item.reason}`), ...(left.length > 5 ? [`- ${left.length - 5} more`] : [])].join("\n");
/** In one line, with the first of the ones left named: for a line that goes away by itself. */
export const inOneLine = (out: { text: string; left: readonly StayedAs[] }): string =>
  [out.text.split("\n")[0], out.left[0] ? `${leaf(out.left[0].name)}: ${out.left[0].reason}.` : ""].filter(Boolean).join(" ");
/** What the button does with what is ticked. */
export function putBackLabel(items: readonly Pick<ChangedItem, "change">[]): string {
  const away = items.filter((item) => item.change === "new").length, back = items.length - away;
  if (!items.length) return "Put back";
  return !away ? `Put back ${plural(back, "item")}` : !back ? `Move ${plural(away, "item")} to Trash` : `Put back ${back.toLocaleString("en-US")}, move ${away.toLocaleString("en-US")} to Trash`;
}
