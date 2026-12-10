// Living seams (labs, core setting `labs.seams`; CONTRACT § 5 "Seam crossings"): tell the shell when a paste or drop lands
// in the Editor (the file being edited, which CodeMirror takes, or a field such as Find), by kind only, never the code.
// The shell records it as a seam only when another Mini pane copied it or dragged it; a paste from another program is not one.
import { mini, type SeamPlace, type SeamUi } from "@mini/sdk";

export function watchSeams(seam: Partial<SeamUi> | undefined = (mini as { seam?: SeamUi }).seam): () => void {
  // `landing` lets the seam's ledger offer Undo and Take the change for what lands in the file in front (see below); only a token leaves.
  return seam?.watch?.(undefined, { landing: seamLanding }) ?? (() => {});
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

// ---------------------------------------------------------------- Undo one item and a living source (round twenty-three)
//
// The Editor now does both sides of the seam's "Undo" and "Take the change", as Notes does (CONTRACT § 5).
// - A paste or drop from another pane that CodeMirror takes into the file in front is kept here, in memory only, as a
//   landing: which file, where it is now, what arrived and what it replaced. The shell gets only a token for it.
// - A copy or drag out of the file in front (one selection, not a cut) is kept as a source: which file, where the passage
//   is now and how it read. The shell gets only a token for it on `seam.lifted`.
// Both are followed through this pane's own edits, change by change; the first time a source reads differently the
// Editor says `seam.changed` with its token. On the person's press in the seam's ledger the shell sends `seam.undo`,
// `seam.source` or `seam.update`; App.tsx answers them through `dispatch`, the same path as typing, so the change can be
// undone with the Editor's own Undo and is saved like any edit. Edits in another pane or a reload from disk are caught up
// by comparing the text the next time the file is edited or a press asks.

export { SEAM_SOURCE, SEAM_UNDO, SEAM_UPDATE } from "@mini/types/seam";

/** One change: at `at` (in the text as it is once the earlier changes of the same step are made), `removed` characters became `inserted` ones. */
export interface SeamEdit { at: number; removed: number; inserted: number }

/** What the follower needs of a document (CodeMirror's `Text` has it). Kept by reference, so an unchanged document is known at once. */
export interface SeamDoc { readonly length: number; sliceString(from: number, to?: number): string; toString(): string }

/** The edit that turned `before` into `after`, as the span between what they share at the start and at the end; null when they are the same. */
export function editBetween(before: string, after: string): SeamEdit | null {
  if (before === after) return null;
  const max = Math.min(before.length, after.length);
  let p = 0;
  while (p < max && before[p] === after[p]) p++;
  let q = 0;
  while (q < max - p && before[before.length - 1 - q] === after[after.length - 1 - q]) q++;
  return { at: p, removed: before.length - q - p, inserted: after.length - q - p };
}

/**
 * Where `[start, end)` is after `edit`, and whether the edit reached into it. Typing right before it moves it; typing right
 * after it leaves it as it was; an edit that overlaps it grows or shrinks it to cover what the edit put there.
 */
export function mapRange(r: { start: number; end: number }, edit: SeamEdit): { start: number; end: number; touched: boolean } {
  const editEnd = edit.at + edit.removed;
  const delta = edit.inserted - edit.removed;
  if (editEnd <= r.start) return { start: r.start + delta, end: r.end + delta, touched: false };
  if (edit.at >= r.end) return { start: r.start, end: r.end, touched: false };
  const start = Math.min(r.start, edit.at);
  const end = Math.max(r.end, editEnd) + delta;
  return { start, end: Math.max(start, end), touched: true };
}

/** A few random letters and digits made once per page load, so a token from before a reload never names a later passage. */
export function pageNonce(): string {
  const b = new Uint8Array(6);
  const c = (globalThis as { crypto?: Crypto }).crypto;
  if (c?.getRandomValues) c.getRandomValues(b);
  else for (let i = 0; i < b.length; i++) b[i] = Math.floor(Math.random() * 256);
  return [...b].map((x) => (x % 36).toString(36)).join("");
}

/** What a paste or drop put in a file: `[start, end)` now, where `inserted` arrived in place of `replaced`. */
export interface EditorLanding { path: string; start: number; end: number; inserted: string; replaced: string; doc: SeamDoc }
/** A passage copied or dragged out of a file: `[start, end)` now, and how it read when lifted (or when its change was last taken). */
export interface EditorSource { path: string; start: number; end: number; text: string; reported: boolean; doc: SeamDoc }

/** How many landings and how many sources the Editor follows; the oldest go first. */
export const SEAM_FOLLOW_KEPT = 20;

const dropOldest = <T>(m: Map<string, T>, cap: number) => {
  while (m.size > cap) { const k = m.keys().next().value; if (k === undefined) break; m.delete(k); }
};

/**
 * The session's landings and sources in this pane, by token. `onChanged(token)` is called once for each source that reads
 * differently after an edit (again only after its change was taken).
 */
export function createSeamFollow(onChanged: (token: string) => void, cap = SEAM_FOLLOW_KEPT, page = pageNonce()) {
  const landings = new Map<string, EditorLanding>();
  const sources = new Map<string, EditorSource>();
  let n = 0;
  const all = () => [...landings.values(), ...sources.values()];
  /** Bring every item of `path` to `doc`: through `edits` when it was at `from`, else by comparing the two texts. */
  const move = (path: string, doc: SeamDoc, edits?: readonly SeamEdit[], from?: SeamDoc) => {
    let diff: SeamEdit | null | undefined;
    for (const it of all()) {
      if (it.path !== path || it.doc === doc) continue;
      let steps: readonly SeamEdit[];
      if (edits && it.doc === from) steps = edits;
      else {
        if (diff === undefined) diff = editBetween(it.doc.toString(), doc.toString());
        steps = diff ? [diff] : [];
      }
      for (const e of steps) { const r = mapRange(it, e); it.start = r.start; it.end = r.end; }
      it.start = Math.max(0, Math.min(it.start, doc.length)); it.end = Math.max(it.start, Math.min(it.end, doc.length));
      it.doc = doc;
    }
    for (const [token, s] of sources) {
      if (s.path !== path || s.reported) continue;
      // A passage that is gone (deleted, or dragged out, which moves it) is not a change to take.
      const now = doc.sliceString(s.start, s.end);
      if (now !== s.text && now.trim()) { s.reported = true; onChanged(token); }
    }
  };
  return {
    /** The file `path` was edited in this pane: `edits` turned `from` into `to`. */
    edited(path: string, edits: readonly SeamEdit[], from: SeamDoc, to: SeamDoc): void { move(path, to, edits, from); },
    /** Catch the items of `path` up with `doc` (a reload, or edits this pane did not see). */
    sync(path: string, doc: SeamDoc): void { move(path, doc); },
    /** A paste or drop turned `before` into `after` in `path`: its token, or null when nothing arrived. */
    land(path: string, before: SeamDoc, after: SeamDoc): string | null {
      const e = editBetween(before.toString(), after.toString());
      if (!e?.inserted) return null;
      move(path, after);
      const token = `el${page}.${++n}`;
      landings.set(token, {
        path, start: e.at, end: e.at + e.inserted, doc: after,
        inserted: after.sliceString(e.at, e.at + e.inserted), replaced: before.sliceString(e.at, e.at + e.removed),
      });
      dropOldest(landings, cap);
      return token;
    },
    /** Follow `doc.sliceString(start, end)` in `path`: its token, or null when nothing is selected. */
    source(path: string, doc: SeamDoc, start: number, end: number): string | null {
      if (!(end > start) || start < 0 || end > doc.length) return null;
      move(path, doc);
      const token = `es${page}.${++n}`;
      sources.set(token, { path, start, end, text: doc.sliceString(start, end), reported: false, doc });
      dropOldest(sources, cap);
      return token;
    },
    landing: (token: unknown): EditorLanding | undefined => (typeof token === "string" ? landings.get(token) : undefined),
    sourceOf: (token: unknown): EditorSource | undefined => (typeof token === "string" ? sources.get(token) : undefined),
    dropLanding(token: string): void { landings.delete(token); },
    /**
     * The passage behind `token` as `doc` (its file now) reads, or why not; it is then followed afresh from how it reads now.
     * `doc` undefined: the file is no longer open here.
     */
    take(token: unknown, doc: SeamDoc | undefined): { ok: true; text: string } | { ok: false; reason: string } {
      const s = typeof token === "string" ? sources.get(token) : undefined;
      if (!s) return { ok: false, reason: "The Editor no longer knows where that came from." };
      if (!doc) return { ok: false, reason: "The file it came from is no longer open in the Editor." };
      move(s.path, doc);
      const now = doc.sliceString(s.start, s.end);
      if (!now.trim()) return { ok: false, reason: "That passage is no longer in the file." };
      s.text = now; s.reported = false;
      return { ok: true, text: now };
    },
    /** A draft saved under a name keeps its landings and sources. */
    rename(from: string, to: string): void { for (const it of all()) if (it.path === from) it.path = to; },
    /** A workspace switch forgets them all. */
    clear(): void { landings.clear(); sources.clear(); },
    get size() { return { landings: landings.size, sources: sources.size }; },
  };
}
export type SeamFollow = ReturnType<typeof createSeamFollow>;

/** Why the Editor cannot change what landed in `path` now, in words the seam's ledger shows, or null when it can. */
export function editorSeamRefusal(s: { open: boolean; active: string | null; editing: boolean }, path: string): string | null {
  if (!s.open) return "The file it went into is no longer open in the Editor.";
  if (s.active !== path) return "Open the file it went into in this pane, then try again.";
  if (!s.editing) return "Show the file it went into in this pane, then try again.";
  return null;
}

/** The change that takes landing `l` back out of `doc`, or null when it is no longer there as it landed. */
export function undoChange(l: Pick<EditorLanding, "start" | "end" | "inserted" | "replaced">, doc: SeamDoc): { from: number; to: number; insert: string } | null {
  if (l.end > doc.length || doc.sliceString(l.start, l.end) !== l.inserted) return null;
  return { from: l.start, to: l.end, insert: l.replaced };
}

/** The change that swaps landing `l` for `text` in `doc`, or null when it is no longer there as it landed. */
export function swapChange(l: Pick<EditorLanding, "start" | "end" | "inserted">, doc: SeamDoc, text: string): { from: number; to: number; insert: string } | null {
  if (l.end > doc.length || doc.sliceString(l.start, l.end) !== l.inserted) return null;
  return { from: l.start, to: l.end, insert: text };
}

/** The app's landing provider (App.tsx sets it): asked at each paste or drop the watch reports, before CodeMirror takes it. */
let landingNow: ((e: Event) => (() => string | null | undefined) | null | undefined) | null = null;

/** Set where a paste or drop lands, for Undo and Take the change; returns a function that stops it. */
export function landSeams(fn: (e: Event) => (() => string | null | undefined) | null | undefined): () => void {
  landingNow = fn;
  return () => { if (landingNow === fn) landingNow = null; };
}

/** The watch's `landing` option: asks the provider App.tsx set, if any. */
export const seamLanding = (e: Event) => landingNow?.(e) ?? null;

/** Name what a copy or drag lifts (`mini.seam.source`); returns a function that stops it. */
export function sourceSeams(name: (how: "copy" | "cut" | "drag") => string | null, seam: Partial<SeamUi> | undefined = (mini as { seam?: SeamUi }).seam): () => void {
  return seam?.source?.(name) ?? (() => {});
}

/** Say that the passage behind `token` changed here (`seam.changed`), the token only. */
export function sourceChangedSeam(token: string, seam: Partial<SeamUi> | undefined = (mini as { seam?: SeamUi }).seam): void {
  seam?.changed?.(token);
}
