// Files carried from Files into another app (CONTRACT § 5, "Files dropped on a view"; Labs, `labs.filedrag`). Files tells the
// shell what the person picked up; the shell offers it to the panes of the same workspace that take it, and only the person's
// drop (or a press in the shell's own menu) hands the paths to that one view. Shared by `@mini/sdk` (`mini.files`) and the shell.

/** What the files would go into, which picks the words Mini shows over the pane. No text of an app's is drawn. */
export type FilesInto = "note" | "message" | "board" | "card" | "event" | "here";
export const FILES_INTO: readonly FilesInto[] = ["note", "message", "board", "card", "event", "here"];

/** Shell → app command name. No manifest declares it, so only the shell sends it. */
export const FILES_TAKE = "files.take";
/** The most files one drop hands over. */
export const FILES_MAX = 20;
/** The most entries in an `accept` list. */
export const ACCEPT_MAX = 60;

export type CarriedKind = "picture" | "file" | "folder";
export interface CarriedFile {
  /** Its place in the workspace: "Reports/Budget.xlsx". Never a path from the top of the disk. */
  path: string;
  /** The last part of `path`. */
  name: string;
  kind: CarriedKind;
}

export interface FilesTaken {
  files: CarriedFile[];
  /** Where in the view they were let go, in its own CSS pixels. None from the menu. */
  at?: { x: number; y: number };
}
export type FilesAnswer = { ok: true } | { ok: false; reason: string };

/** What a view takes when it does not say: any file, no folder. */
export const ACCEPT_FILES: readonly string[] = ["picture", "file"];

const PICTURE = /\.(?:png|jpe?g|gif|webp|avif|bmp|svg|heic|heif|tiff?)$/i;
export const isPictureName = (name: string): boolean => PICTURE.test(name);

/** Control characters, and those that turn or hide text so that a name reads as another one. A joiner some scripts need is no such thing. */
// biome-ignore lint/suspicious/noControlCharactersInRegex: control characters are what this refuses
const HIDDEN = /[\u0000-\u001f\u007f-\u009f\u200b\u200e\u200f\u2028-\u202e\u2060-\u2069\ufeff]/;

/** `path` when it names something inside the workspace folder, and nothing else: relative, whole, with no way out of the folder. */
export function carriedPath(path: unknown): string | null {
  if (typeof path !== "string" || !path || path.length > 1000 || HIDDEN.test(path)) return null;
  if (/^[/~]|^[A-Za-z]:|\\|\$\{/.test(path)) return null;
  return path.split("/").every((part) => part.trim() && part !== "." && part !== "..") ? path : null;
}

/** One file as another side sent it, or null. A name or a kind that does not fit the path is refused, not mended. */
export function parseCarriedFile(raw: unknown): CarriedFile | null {
  if (!raw || typeof raw !== "object") return null;
  const r = raw as Record<string, unknown>, path = carriedPath(r.path);
  if (!path) return null;
  const name = path.slice(path.lastIndexOf("/") + 1);
  if (r.name !== name) return null;
  const kind = r.kind === "folder" ? "folder" : isPictureName(name) ? "picture" : "file";
  return r.kind === kind ? { path, name, kind } : null;
}

/** Everything that is carried, or null when any of it cannot be: a drop is never quietly shorter than what was picked up. */
export function parseCarriedFiles(raw: unknown): CarriedFile[] | null {
  if (!Array.isArray(raw) || !raw.length || raw.length > FILES_MAX) return null;
  const out: CarriedFile[] = [], seen = new Set<string>();
  for (const one of raw) {
    const file = parseCarriedFile(one);
    if (!file) return null;
    if (!seen.has(file.path)) { seen.add(file.path); out.push(file); }
  }
  return out;
}

const isPoint = (at: unknown): at is { x: number; y: number } => !!at && typeof at === "object" && Number.isFinite((at as { x?: unknown }).x) && Number.isFinite((at as { y?: unknown }).y);

export function parseFilesTaken(raw: unknown): FilesTaken | null {
  if (!raw || typeof raw !== "object") return null;
  const r = raw as { files?: unknown; at?: unknown }, files = parseCarriedFiles(r.files);
  return files && { files, ...(isPoint(r.at) ? { at: { x: r.at.x, y: r.at.y } } : {}) };
}

export const parseFilesInto = (raw: unknown): FilesInto | null => FILES_INTO.find((k) => k === raw) ?? null;

/** An `accept` list: "picture", "file" and "folder", and endings as ".csv". Null when it is not one. Left out, a view takes any file. */
export function parseAccept(raw: unknown): string[] | null {
  if (raw === undefined) return [...ACCEPT_FILES];
  if (!Array.isArray(raw) || !raw.length || raw.length > ACCEPT_MAX) return null;
  const out = raw.map((a) => (typeof a === "string" ? a.toLowerCase() : ""));
  return out.every((a) => /^(?:picture|file|folder|\.[a-z0-9_+-]{1,16})$/.test(a)) ? [...new Set(out)] : null;
}

/** Whether a view that takes `accept` takes all of `files`. One it does not take means it takes none: half a drop is a surprise. */
export function acceptsFiles(accept: readonly string[], files: readonly CarriedFile[]): boolean {
  return files.length > 0 && files.every((f) => accept.includes(f.kind) || (f.kind !== "folder" && accept.some((a) => a.startsWith(".") && f.name.toLowerCase().endsWith(a))));
}
