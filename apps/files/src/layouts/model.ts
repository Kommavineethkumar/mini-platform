// Folder layouts (Labs): what a kept layout is, how it is read back from storage, and the exact list of what it makes. Pure.
import { fileNameProblem } from "@mini/kit/src/nativePath";
import { joinPath, pathSafety, requireLeafName } from "../policy";
import { blanksIn, fill, LIMITS, type Blank, type Part, type Style } from "./blanks";
import { isForm } from "./dates";

export interface LayoutFile { name: Part[]; size: number; /** Where its contents are kept (store.ts). */ body: string; /** The blanks that are filled in inside it. */ inside?: string[] }
export interface LayoutFolder { name: Part[]; folders: LayoutFolder[]; files: LayoutFile[] }
export interface Layout {
  id: string; name: string; at: number;
  /** The folder it was kept from. */
  from?: string;
  blanks: Blank[];
  /** The folder a new one starts with: its own name, and all it holds. */
  root: LayoutFolder;
}
/** A starter file's contents: a text with its blanks taken out, or the bytes as they are. */
export type Body = { text: Part[] } | { base64: string };

export const MOST = { layouts: 40, folders: 400, files: 40, depth: 12, fileBytes: 500 * 1024, totalBytes: 2 * 1024 * 1024, name: 80, path: 220 };

/** Two names a disk may treat as one: case and the way accents are stored do not count. */
export const fold = (name: string) => name.normalize("NFC").toLowerCase();

export function countOf(folder: LayoutFolder): { folders: number; files: number; bytes: number } {
  const out = { folders: folder.folders.length, files: folder.files.length, bytes: folder.files.reduce((n, f) => n + f.size, 0) };
  for (const kid of folder.folders) { const inner = countOf(kid); out.folders += inner.folders; out.files += inner.files; out.bytes += inner.bytes; }
  return out;
}
export const filesOf = (folder: LayoutFolder): LayoutFile[] => [...folder.files, ...folder.folders.flatMap(filesOf)];
const plural = (n: number, one: string, many: string) => `${n.toLocaleString("en-US")} ${n === 1 ? one : many}`;
/** "6 folders and 3 files" */
export function amount(folders: number, files: number): string {
  const said = [...(folders || !files ? [plural(folders, "folder", "folders")] : []), ...(files ? [plural(files, "file", "files")] : [])];
  return said.join(" and ");
}

// ---------------------------------------------------------------- what will be made

/** What is at a place already, spelled as the disk has it. */
export interface Here { name: string; kind: string }
export interface Row {
  /** Its place in the layout: the same whatever is filled in. */
  key: string;
  depth: number;
  kind: "dir" | "file";
  name: string;
  parts: Part[];
  path: string;
  file?: LayoutFile;
  /** Left out by the person, itself or a folder around it. */
  off: boolean;
  /** `here`: something has this name and is left alone. `clash`: it is another kind of thing, so what goes in it cannot be made. */
  state: "new" | "here" | "clash" | "under";
  /** Why this name cannot be used. */
  problem?: string;
}
export interface Goal {
  /** The folder it goes into. */
  base: string;
  /** Straight into `base`, without a new folder around it. */
  straight?: boolean;
}

const bytesOf = (text: string) => new TextEncoder().encode(text).length;
/** Why a name cannot be used, here or on Windows. */
export function nameProblem(name: string): string | undefined {
  if (!name.trim()) return "This leaves no name.";
  try { requireLeafName(name); } catch (e) { return e instanceof Error ? e.message : "This name is not allowed."; }
  const windows = fileNameProblem(name, "windows");
  if (windows) return windows;
  return bytesOf(name) > 255 ? "This name is too long." : undefined;
}

const ROOT = "r";
/** Every item the layout makes with these words in its blanks, folders before what is in them. */
export function rowsOf(layout: Layout, value: (blank: string) => string, goal: Goal, leftOut: ReadonlySet<string> = new Set(), here: ReadonlyMap<string, Here> = new Map()): Row[] {
  const out: Row[] = [];
  const add = (parts: Part[], kind: Row["kind"], key: string, depth: number, parent: string, above: Pick<Row, "off" | "state">, taken: Map<string, string>, file?: LayoutFile): Row => {
    const name = fill(parts, value).normalize("NFC").trim(), there = here.get(key);
    const off = above.off || leftOut.has(key), path = joinPath(parent, there?.kind === kind ? there.name : name);
    const state = above.state === "clash" || above.state === "under" ? "under" : there ? there.kind === kind ? "here" : "clash" : "new";
    let problem: string | undefined;
    if (!off && state === "new") {
      const twin = taken.get(fold(name)), safe = pathSafety(path);
      problem = nameProblem(name) ?? (twin === undefined ? undefined : "Two items here would have this name.") ?? (safe.blocked ? safe.reason : undefined)
        ?? (path.length > MOST.path ? `The whole path would be ${path.length} characters. Windows has trouble with that. Use shorter words.` : undefined);
    }
    if (!off) taken.set(fold(name), name);
    const row: Row = { key, depth, kind, name, parts, path, off, state, ...(file ? { file } : {}), ...(problem ? { problem } : {}) };
    out.push(row);
    return row;
  };
  const inside = (folder: LayoutFolder, key: string, depth: number, parent: string, above: Pick<Row, "off" | "state">) => {
    const taken = new Map<string, string>();
    for (const [i, kid] of folder.folders.entries()) {
      const row = add(kid.name, "dir", `${key}/${i}`, depth, parent, above, taken);
      inside(kid, row.key, depth + 1, row.path, row);
    }
    for (const [i, file] of folder.files.entries()) add(file.name, "file", `${key}/f${i}`, depth, parent, above, taken, file);
  };
  if (goal.straight) { inside(layout.root, ROOT, 0, goal.base, { off: false, state: "new" }); return out; }
  const top = add(layout.root.name, "dir", ROOT, 0, goal.base, { off: false, state: "new" }, new Map());
  inside(layout.root, ROOT, 1, top.path, top);
  return out;
}

/** What stands in these places now. A folder that is not there yet holds nothing, so only the ones that are get listed. */
export async function lookHere(layout: Layout, value: (blank: string) => string, goal: Goal, list: (folder: string) => Promise<readonly Here[]>): Promise<Map<string, Here>> {
  const here = new Map<string, Here>();
  let todo: { parent: string; keys: string[] }[] = [{ parent: "", keys: goal.straight ? layout.root.folders.map((_, i) => `${ROOT}/${i}`).concat(layout.root.files.map((_, i) => `${ROOT}/f${i}`)) : [ROOT] }];
  while (todo.length) {
    const rows = new Map(rowsOf(layout, value, goal, undefined, here).map((row) => [row.key, row])), next: typeof todo = [];
    for (const { parent, keys } of todo) {
      const folder = parent ? rows.get(parent)?.path ?? "" : goal.base;
      const names = new Map((await list(folder)).map((entry) => [fold(entry.name), entry]));
      for (const key of keys) {
        const row = rows.get(key), there = row && names.get(fold(row.name));
        if (!row || !there) continue;
        here.set(key, { name: there.name, kind: there.kind });
        if (row.kind === "dir" && there.kind === "dir") next.push({ parent: key, keys: [...rows.keys()].filter((k) => k.startsWith(`${key}/`) && !k.slice(key.length + 1).includes("/")) });
      }
    }
    todo = next;
  }
  return here;
}

/** The rows that will be made. */
export const toMake = (rows: readonly Row[]): Row[] => rows.filter((row) => !row.off && row.state === "new");
export const amountOf = (rows: readonly Row[]): string => { const files = rows.filter((row) => row.kind === "file").length; return amount(rows.length - files, files); };
/** The blanks that names of these rows use; a blank only a text uses may stay empty. */
export const blanksInNames = (rows: readonly Row[]): Set<string> => new Set(rows.filter((row) => !row.off).flatMap((row) => blanksIn(row.parts)));

// ---------------------------------------------------------------- read back from storage

const text = (value: unknown, most: number): string | undefined => typeof value === "string" && value.length <= most ? value : undefined;
const list = (value: unknown): unknown[] => Array.isArray(value) ? value : [];
const STYLE_LETTERS = new Set(["lower", "upper", "title"]);

export function readParts(value: unknown, blanks: ReadonlySet<string>, most: number): Part[] | undefined {
  if (!Array.isArray(value)) return undefined;
  const out: Part[] = [];
  for (const part of value) {
    if (typeof part === "string") { if (part.length > most) return undefined; out.push(part); continue; }
    const p = part as { blank?: unknown; as?: { letters?: unknown; join?: unknown } } | null, id = text(p?.blank, 80);
    if (!p || !id || !blanks.has(id)) return undefined;
    const as: Style = { ...(typeof p.as?.letters === "string" && STYLE_LETTERS.has(p.as.letters) ? { letters: p.as.letters as Style["letters"] } : {}), ...(typeof p.as?.join === "string" && p.as.join.length < 2 ? { join: p.as.join } : {}) };
    out.push({ blank: id, ...(Object.keys(as).length ? { as } : {}) });
  }
  return out;
}

/** What storage holds, as far as it can be used. */
export function readLayout(value: unknown): Layout | undefined {
  const v = value as Record<string, unknown> | null | undefined, id = text(v?.id, 80), name = text(v?.name, MOST.name)?.trim();
  if (!v || !id || !name) return undefined;
  const blanks = list(v.blanks).slice(0, LIMITS.blanks).flatMap((item): Blank[] => {
    const b = item as Record<string, unknown> | null, bid = text(b?.id, 80), bname = text(b?.name, LIMITS.name);
    return b && bid && bname ? [{ id: bid, name: bname, example: text(b.example, 255) ?? "", ...(isForm(b.form) ? { form: b.form } : {}), ...(text(b.lang, 40) ? { lang: b.lang as string } : {}) }] : [];
  });
  const ids = new Set(blanks.map((b) => b.id));
  let folders = 0, files = 0;
  const folder = (raw: unknown, depth: number): LayoutFolder | undefined => {
    const f = raw as Record<string, unknown> | null, parts = readParts(f?.name, ids, 300);
    if (!f || !parts || depth > MOST.depth || ++folders > MOST.folders + 1) return undefined;
    return {
      name: parts,
      folders: list(f.folders).flatMap((kid) => folder(kid, depth + 1) ?? []),
      files: list(f.files).flatMap((kid): LayoutFile[] => {
        const one = kid as Record<string, unknown> | null, fname = readParts(one?.name, ids, 300), body = text(one?.body, 80);
        const held = list(one?.inside).filter((blank): blank is string => typeof blank === "string" && ids.has(blank));
        if (!one || !fname || !body || ++files > MOST.files) return [];
        return [{ name: fname, body, size: typeof one.size === "number" && one.size >= 0 ? one.size : 0, ...(held.length ? { inside: held } : {}) }];
      }),
    };
  };
  const root = folder(v.root, 0), from = text(v.from, 4096);
  return root && { id, name, at: typeof v.at === "number" ? v.at : 0, blanks, root, ...(from ? { from } : {}) };
}
export function readBody(value: unknown, blanks: readonly Blank[]): Body | undefined {
  const b = value as { text?: unknown; base64?: unknown } | null | undefined;
  if (typeof b?.base64 === "string") return { base64: b.base64 };
  const parts = readParts(b?.text, new Set(blanks.map((x) => x.id)), MOST.fileBytes * 2);
  return parts && { text: parts };
}
