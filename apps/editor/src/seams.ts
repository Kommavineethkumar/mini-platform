// Living seams (labs, core setting `labs.seams`; CONTRACT § 5 "Seam crossings"): tell the shell when a paste or drop lands
// in the Editor (the file being edited, which CodeMirror takes, or a field such as Find), by kind only, never the code.
// The shell records it as a seam only when another Mini pane copied it or dragged it; a paste from another program is not one.
import { mini, type SeamPlace, type SeamUi } from "@mini/sdk";

export function watchSeams(seam: Partial<SeamUi> | undefined = (mini as { seam?: SeamUi }).seam): () => void {
  return seam?.watch?.() ?? (() => {});
}

// ---------------------------------------------------------------- where a copy comes from (round sixteen)
// A seam's place is ids only: no words, address or path (`parseSeamPlace`), and a workspace path has slashes and names
// things. So a copy or drag from the Editor names its file by a session id made here (`fileRef`), kept in this frame's
// memory only, with the line and column it started at. The shell hands the place back to this pane alone, on the
// person's press of "Go to where it came from", and the Editor opens that file there. A new workspace forgets every id;
// an id this frame never made (it was reloaded) opens nothing.

/** Prefix of every file id this frame makes. */
export const FILE_REF_PREFIX = "f-";
/** File ids kept at most (the oldest goes first): a seam log holds 200 crossings, each from one file at most. */
export const FILE_REFS_MAX = 256;
const REF_RE = /^f-[a-z0-9]{8,32}$/;

function randomToken(): string {
  const a = new Uint8Array(9);
  const c = (globalThis as { crypto?: Crypto }).crypto;
  if (c?.getRandomValues) c.getRandomValues(a);
  else for (let i = 0; i < a.length; i++) a[i] = Math.floor(Math.random() * 256);
  return Array.from(a, (b) => b.toString(16).padStart(2, "0")).join("");
}

/** Session ids for workspace files, both ways. Random, so an id from before a reload never names another file. */
export class FileRefs {
  private byPath = new Map<string, string>();
  private byRef = new Map<string, string>();
  constructor(private random: () => string = randomToken) {}
  /** The file's id, made the first time it is asked for. */
  refOf(path: string): string {
    const had = this.byPath.get(path);
    if (had) return had;
    let ref = `${FILE_REF_PREFIX}${this.random()}`;
    while (!REF_RE.test(ref) || this.byRef.has(ref)) ref = `${FILE_REF_PREFIX}${randomToken()}`;
    this.byPath.set(path, ref); this.byRef.set(ref, path);
    while (this.byPath.size > FILE_REFS_MAX) {
      const [oldPath, oldRef] = this.byPath.entries().next().value as [string, string];
      this.byPath.delete(oldPath); this.byRef.delete(oldRef);
    }
    return ref;
  }
  /** The file an id names, or null when this frame never made it (or forgot it). */
  pathOf(ref: unknown): string | null {
    return typeof ref === "string" ? this.byRef.get(ref) ?? null : null;
  }
  clear(): void { this.byPath.clear(); this.byRef.clear(); }
  get size(): number { return this.byPath.size; }
}

/** Where in the Editor a copy or drag starts: the file in front and, when its text is showing, the spot it starts at. */
export interface EditorSpot { path: string; line?: number; column?: number }

const whole = (n: unknown): n is number => typeof n === "number" && Number.isInteger(n) && n >= 1;

/** The place for `at`: `{ fileRef, line?, column? }`, ids and numbers only; null for no file or a draft (not a file). */
export function editorPlace(at: EditorSpot | null | undefined, refs: FileRefs): SeamPlace | null {
  if (!at || typeof at.path !== "string" || !at.path || at.path.startsWith("draft:")) return null;
  const place: SeamPlace = { fileRef: refs.refOf(at.path) };
  if (whole(at.line)) { place.line = at.line; if (whole(at.column)) place.column = at.column; }
  return place;
}

/**
 * Say where a copy or drag from the Editor comes from (`mini.seam.place`): the file in front, by its session id. Returns a
 * function that stops it.
 */
export function placeSeams(where: () => EditorSpot | null, refs: FileRefs, seam: Partial<SeamUi> | undefined = (mini as { seam?: SeamUi }).seam): () => void {
  return seam?.place?.(() => editorPlace(where(), refs)) ?? (() => {});
}

/**
 * View params handed back by "Go to where it came from" (`{ fileRef, line?, column? }`): the file and spot to open, `"gone"`
 * when the id is one this frame no longer knows, or null when these params are not a seam's place at all.
 */
export function seamTarget(params: unknown, refs: FileRefs): EditorSpot | "gone" | null {
  if (!params || typeof params !== "object" || Array.isArray(params)) return null;
  const p = params as { fileRef?: unknown; line?: unknown; column?: unknown };
  if (p.fileRef === undefined) return null;
  const path = refs.pathOf(p.fileRef);
  if (!path) return "gone";
  return { path, ...(whole(p.line) ? { line: p.line } : {}), ...(whole(p.line) && whole(p.column) ? { column: p.column } : {}) };
}
