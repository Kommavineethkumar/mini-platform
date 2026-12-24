// Open and make zip files (Labs): what a zip holds, as folders to look through. Names in a zip are untrusted, so each is checked
// once here, and one that can't be used keeps its row with the reason in words. Pure.
import { TRASH_DIR, formatBytes } from "../core";
import { pathSafety } from "../policy";
import { safeName, ZipError, type ZipEntry } from "./read";

/** Why an entry stays in the zip. */
export type Trouble = "name" | "password" | "packing" | "closed";
export const TROUBLE_WORDS: Record<Trouble, string> = {
  name: "Unsafe name",
  password: "Needs a password",
  packing: "Can't be unpacked here",
  closed: "Files keeps this one closed",
};
export const TROUBLE_LONG: Record<Trouble, string> = {
  name: "Its name could put it outside the folder, or is one this computer can't use. It stays in the zip.",
  password: "It is protected with a password, and Files can't ask for one. It stays in the zip.",
  packing: "It is packed in a way Files can't read. It stays in the zip.",
  closed: "Files never opens or writes keys, passwords and code history. It stays in the zip.",
};

/** Why one file can't be had, in words that are about that file and not the whole zip. */
export const entryWords = (e: unknown, words: (e: unknown) => string): string => e instanceof ZipError && e.problem === "damaged" ? "It is damaged inside the zip." : words(e);

export interface ZipNode {
  /** Its place inside the zip, "/" between folders. Unique, and never used as a path on disk. */
  path: string;
  name: string;
  dir: boolean;
  /** Unpacked bytes; of a folder, of all in it. */
  size: number;
  /** Files in it; 1 for a file. */
  files: number;
  mtime?: number;
  entry?: ZipEntry;
  trouble?: Trouble;
  children: ZipNode[];
}
export interface ZipContents {
  root: ZipNode;
  files: number;
  size: number;
  /** Files that can't be taken out, by reason. */
  troubles: ReadonlyMap<Trouble, number>;
  /** What a Mac or Windows keeps for itself, not shown and not taken out. */
  clutter: number;
}

/** Folders in folders past this are no plain zip. */
const MAX_DEPTH = 60;
const CLUTTER = /^(?:\.ds_store|thumbs\.db|desktop\.ini|\._.*|__macosx|\.spotlight-v100|\.trashes|\.fseventsd|\$recycle\.bin|system volume information)$/i;
/** Files a system leaves behind for itself, on any computer. */
export const isClutter = (name: string): boolean => CLUTTER.test(name);

const node = (path: string, name: string, dir: boolean): ZipNode => ({ path, name, dir, size: 0, files: 0, children: [] });
/** A name as it can be shown: nothing in it may move the text around it. */
const shown = (name: string) => name.replace(/[\p{Cc}\u200e\u200f\u202a-\u202e\u2066-\u2069]/gu, "\ufffd").slice(0, 300) || "No name";
export const naturally = new Intl.Collator(undefined, { numeric: true, sensitivity: "base" }).compare;
const inOrder = (a: ZipNode, b: ZipNode) => Number(b.dir) - Number(a.dir) || naturally(a.name, b.name) || (a.name < b.name ? -1 : 1);

/** `refused` says whether this computer can't hold a name (Windows refuses some). */
export function contentsOf(entries: readonly ZipEntry[], refused: (name: string) => boolean = () => false): ZipContents {
  const root = node("", "", true), folders = new Map<string, ZipNode>([["", root]]), files = new Set<string>(), troubles = new Map<Trouble, number>();
  let clutter = 0;
  const folder = (parts: readonly string[]): ZipNode => {
    let at = root;
    for (const name of parts) {
      const path = at.path ? `${at.path}/${name}` : name;
      let next = folders.get(path);
      if (!next) { next = node(path, name, true); folders.set(path, next); at.children.push(next); }
      at = next;
    }
    return at;
  };
  entries.forEach((entry, index) => {
    const plain = safeName(entry.name), parts = plain?.split("/") ?? [], leaf = parts.at(-1) ?? "";
    if (parts.some(isClutter)) { if (!entry.dir) clutter++; return; }
    const name = !plain || parts.length > MAX_DEPTH || parts.some((p) => p !== p.trim() || p.length > 255 || refused(p));
    if (entry.dir && !name) { const made = folder(parts); made.mtime ??= entry.mtime; return; }
    if (entry.dir) return;
    const trouble: Trouble | undefined = name ? "name" : parts.some((p) => /^\.git$/i.test(p) || p.toLowerCase() === TRASH_DIR) || pathSafety(parts.join("/")).blocked ? "closed"
      : entry.encrypted ? "password" : entry.method !== 0 && entry.method !== 8 ? "packing" : undefined;
    // A row of its own at the top for a name that is no place; two entries with one name are two rows.
    let path = name ? `\0${index}` : parts.join("/");
    if (files.has(path)) path = `${path}\0${index}`;
    files.add(path);
    const file: ZipNode = { path, name: name ? shown(entry.name) : leaf, dir: false, size: entry.size, files: 1, mtime: entry.mtime, entry, ...(trouble ? { trouble } : {}), children: [] };
    if (trouble) troubles.set(trouble, (troubles.get(trouble) ?? 0) + 1);
    (name ? root : folder(parts.slice(0, -1))).children.push(file);
  });
  const add = (at: ZipNode) => {
    at.children.sort(inOrder);
    for (const child of at.children) {
      if (child.dir) add(child);
      at.size += child.size; at.files += child.files;
    }
  };
  add(root);
  return { root, files: root.files, size: root.size, troubles, clutter };
}

export interface ZipRow { node: ZipNode; depth: number }
/** The rows on screen: the folders in `open` show what is in them. */
export function rowsOf(contents: ZipContents, open: ReadonlySet<string>): ZipRow[] {
  const out: ZipRow[] = [];
  const add = (at: ZipNode, depth: number) => { for (const child of at.children) { out.push({ node: child, depth }); if (child.dir && open.has(child.path)) add(child, depth + 1); } };
  add(contents.root, 0);
  return out;
}
const fold = (text: string) => text.normalize("NFKD").replace(/\p{M}/gu, "").toLocaleLowerCase();
/** Every file whose place in the zip has all the words, in the order of the folders. */
export function filterRows(contents: ZipContents, words: string): ZipRow[] {
  const all = fold(words).split(/\s+/).filter(Boolean), out: ZipRow[] = [];
  const add = (at: ZipNode, trail: string) => { for (const child of at.children) { const text = `${trail}/${fold(child.name)}`; if (child.dir) add(child, text); else if (all.every((w) => text.includes(w))) out.push({ node: child, depth: 0 }); } };
  add(contents.root, "");
  return out;
}
/** A lone folder at the top, and one in it and so on, is opened from the start: there is nothing else to see. */
export function openAtFirst(contents: ZipContents): Set<string> {
  const open = new Set<string>();
  for (let at = contents.root; at.children.length === 1 && at.children[0]?.dir;) { at = at.children[0]; open.add(at.path); }
  return open;
}

/** Every node of the zip under `at`, folders before what is in them. */
export function* everyNode(at: ZipNode): Generator<ZipNode> { for (const child of at.children) { yield child; if (child.dir) yield* everyNode(child); } }
/** The ticked ones without those inside a ticked folder. */
export function topTicked(contents: ZipContents, ticked: ReadonlySet<string>): ZipNode[] {
  const out: ZipNode[] = [];
  const add = (at: ZipNode) => { for (const child of at.children) if (ticked.has(child.path)) out.push(child); else if (child.dir) add(child); };
  add(contents.root);
  return out;
}
const above = (path: string): string[] => { const parts = path.split("/"); return parts.slice(0, -1).map((_, i) => parts.slice(0, i + 1).join("/")); };
/** Ticked itself, or in a ticked folder. */
export const isTicked = (ticked: ReadonlySet<string>, path: string): boolean => ticked.has(path) || (ticked.size > 0 && above(path).some((p) => ticked.has(p)));
/** The folders that hold a ticked item without being ticked whole. */
export const partly = (ticked: ReadonlySet<string>): Set<string> => new Set([...ticked].flatMap(above));
const childrenOf = (contents: ZipContents, path: string): ZipNode[] => { let at: ZipNode | undefined = contents.root; if (path) for (const step of [...above(path), path]) at = at?.children.find((c) => c.path === step); return at?.children ?? []; };
/** Tick or let go of one item. Letting go of one inside a ticked folder keeps the rest of that folder; ticking the last one ticks the folder. */
export function toggled(contents: ZipContents, ticked: ReadonlySet<string>, path: string): Set<string> {
  const next = new Set(ticked), way = above(path);
  if (!isTicked(ticked, path)) {
    for (const had of ticked) if (had.startsWith(`${path}/`)) next.delete(had);
    next.add(path);
    for (const folder of way.reverse()) {
      const inside = childrenOf(contents, folder).filter(canTake);
      if (!inside.every((c) => next.has(c.path))) break;
      for (const c of inside) next.delete(c.path);
      next.add(folder);
    }
    return next;
  }
  if (next.delete(path)) return next;
  const from = way.findIndex((p) => ticked.has(p));
  next.delete(way[from] ?? "");
  for (let i = from; i < way.length; i++) for (const child of childrenOf(contents, way[i] ?? "")) if (child.path !== (way[i + 1] ?? path) && canTake(child)) next.add(child.path);
  return next;
}
/** Whether anything in it can be taken out. */
export const canTake = (at: ZipNode): boolean => at.dir ? at.files === 0 || at.children.some(canTake) : !at.trouble;

/** As Files says sizes, and in GB from there on. */
export const sizeWords = (bytes: number): string => bytes < 1024 ** 3 ? formatBytes(bytes) : `${(bytes / 1024 ** 3).toFixed(1).replace(/\.0$/, "")} GB`;
export const countFiles = (n: number) => `${n.toLocaleString("en-US")} ${n === 1 ? "file" : "files"}`;
export const totalWords = (contents: ZipContents): string => contents.files ? `${countFiles(contents.files)}, ${sizeWords(contents.size)} unpacked` : "No files";
/** One line for what stays in the zip and why. */
export function troubleLine(contents: ZipContents): string {
  const kinds = [...contents.troubles], all = kinds.reduce((sum, [, n]) => sum + n, 0);
  const why: Record<Trouble, (n: number) => string> = {
    name: (n) => n === 1 ? "has an unsafe name" : "have unsafe names", password: (n) => n === 1 ? "needs a password" : "need a password",
    packing: (n) => n === 1 ? "is packed in a way Files can't read" : "are packed in a way Files can't read", closed: (n) => n === 1 ? "is a kind Files keeps closed" : "are of a kind Files keeps closed",
  };
  const [first] = kinds;
  if (!first) return "";
  if (kinds.length === 1) return all === contents.files ? all === 1 ? `This file can't be taken out: it ${why[first[0]](1)}.` : `None of these files can be taken out: they ${why[first[0]](all)}.` : `${countFiles(all)} can't be taken out: ${all === 1 ? "it" : "they"} ${why[first[0]](all)}.`;
  return `${countFiles(all)} can't be taken out: ${kinds.map(([kind, n]) => `${n.toLocaleString("en-US")} ${why[kind](n)}`).join(", ")}.`;
}
