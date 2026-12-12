// Living seams (labs, core setting `labs.seams`; CONTRACT § 5 "Seam crossings"): tell the shell when a paste or drop lands
// in the Editor (the file being edited, which CodeMirror takes, or a field such as Find), by kind only, never the code.
// The shell records it as a seam only when another Mini pane copied it or dragged it; a paste from another program is not one.
import { mini, type SeamPlace, type SeamUi } from "@mini/sdk";
import type { SeamQuote } from "@mini/types/seam";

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

/**
 * Where in the Editor a copy or drag starts: the file in front and, when its text is showing, the spot it starts at and,
 * for a selection over several lines, the last line it covers (round seventy-six).
 */
export interface EditorSpot { path: string; line?: number; column?: number; endLine?: number }

const whole = (n: unknown): n is number => typeof n === "number" && Number.isInteger(n) && n >= 1;

/** A text's lines as CodeMirror's `Text` gives them: enough to name where a selection starts and ends. */
export interface SeamLines { lineAt(pos: number): { number: number; from: number } }

/**
 * The spot of the selection `from`..`to` in `doc` (round seventy-six): the line and column it starts at and, when it covers
 * more than one line, the last of them. A selection that ends at the very start of a line ends on the line before it, as a
 * quote's place does, so selecting three whole lines with the line break names three lines, not four.
 */
export function editorSpotOf(doc: SeamLines, path: string, from: number, to = from): EditorSpot {
  const start = Math.min(from, to), end = Math.max(from, to);
  const first = doc.lineAt(start);
  const spot: EditorSpot = { path, line: first.number, column: start - first.from + 1 };
  if (end > start) {
    let last = doc.lineAt(end);
    if (last.number > first.number && end === last.from) last = doc.lineAt(end - 1);
    if (last.number > first.number) spot.endLine = last.number;
  }
  return spot;
}

/**
 * The place for `at`: `{ fileRef, line?, column?, endLine? }`, ids and numbers only, at most the four fields a place may
 * hold; null for no file or a draft (not a file). `endLine` only after `line`, and only when it is a later line.
 */
export function editorPlace(at: EditorSpot | null | undefined, refs: FileRefs): SeamPlace | null {
  if (!at || typeof at.path !== "string" || !at.path || at.path.startsWith("draft:")) return null;
  const place: SeamPlace = { fileRef: refs.refOf(at.path) };
  if (whole(at.line)) {
    place.line = at.line;
    if (whole(at.column)) place.column = at.column;
    if (whole(at.endLine) && at.endLine > at.line) place.endLine = at.endLine;
  }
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
 * View params handed back by "Go to where it came from" (`{ fileRef, line?, column?, endLine? }`): the file and spot to open, `"gone"`
 * when the id is one this frame no longer knows, or null when these params are not a seam's place at all.
 */
export function seamTarget(params: unknown, refs: FileRefs): EditorSpot | "gone" | null {
  if (!params || typeof params !== "object" || Array.isArray(params)) return null;
  const p = params as { fileRef?: unknown; line?: unknown; column?: unknown; endLine?: unknown };
  if (p.fileRef === undefined) return null;
  const path = refs.pathOf(p.fileRef);
  if (!path) return "gone";
  if (!whole(p.line)) return { path };
  return {
    path, line: p.line,
    ...(whole(p.column) ? { column: p.column } : {}),
    ...(whole(p.endLine) && p.endLine > p.line ? { endLine: p.endLine } : {}),
  };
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

// ---------------------------------------------------------------- Quote the selection into the Editor (round fifty-six)
//
// The hub's "Quote the selection", "quoted with its source", for the people it is for: researchers who move passages from
// a source into a document all day, and many of them write that document in Markdown in the Editor. With Living seams on,
// the Lasso card beside text selected in a pane next to this one offers "Quote into Editor", and only the person's press
// of it sends this pane `seam.quote { text, title?, url?, from? }`. The Editor writes it into the file in front, after the
// line the caret is on, in the form that file reads: a quoted paragraph with its source in Markdown and plain text, and
// comment lines with the source under them in code. It goes through CodeMirror like typing (one step of the Editor's own
// Undo, saved like any edit, never saved by itself), leaves the caret where it was, and answers with a landing token, so
// the seam's ledger offers Undo as for a paste. Refused, in words the Lasso card shows, with no file in front, a file that
// is not text, the preview or a diff showing, and a kind of file whose comments the Editor does not know (JSON has none).

export { parseSeamQuote, SEAM_QUOTE } from "@mini/types/seam";

/** How a quote is written into a kind of file. */
export type QuoteStyle =
  | { kind: "markdown" }
  | { kind: "prose" }
  | { kind: "line"; mark: string }
  | { kind: "block"; open: string; close: string; lead: string };

/** Line comments by file extension, for kinds of file CodeMirror has no language pack for here too. */
const LINE_MARKS: Readonly<Record<string, string>> = {
  js: "//", mjs: "//", cjs: "//", jsx: "//", ts: "//", mts: "//", cts: "//", tsx: "//", rs: "//", go: "//", c: "//", h: "//",
  cc: "//", cpp: "//", hpp: "//", java: "//", kt: "//", kts: "//", swift: "//", cs: "//", scala: "//", dart: "//", php: "//",
  py: "#", sh: "#", bash: "#", zsh: "#", fish: "#", rb: "#", yaml: "#", yml: "#", toml: "#", r: "#", pl: "#", ps1: "#",
  sql: "--", lua: "--", hs: "--",
};
/** Files with no extension whose comments start with `#`. */
const HASH_NAMES = new Set(["makefile", "dockerfile", "gemfile", "rakefile", "procfile"]);

/** The quote style for file `path`, or null when the Editor does not know how comments are written in it. */
export function quoteStyleOf(path: string): QuoteStyle | null {
  const name = (path.split("/").pop() ?? "").toLowerCase();
  const dot = name.lastIndexOf(".");
  const ext = dot > 0 ? name.slice(dot + 1) : "";
  if (ext === "md" || ext === "markdown" || ext === "mdx") return { kind: "markdown" };
  if (ext === "txt" || ext === "text") return { kind: "prose" };
  if (ext === "css" || ext === "scss" || ext === "less") return { kind: "block", open: "/*", close: " */", lead: " * " };
  if (ext === "html" || ext === "htm" || ext === "svg" || ext === "xml") return { kind: "block", open: "<!--", close: "-->", lead: "  " };
  const mark = LINE_MARKS[ext] ?? (!ext && HASH_NAMES.has(name) ? "#" : undefined);
  return mark ? { kind: "line", mark } : null;
}

/** Words that would read as markdown in a link's label, escaped. */
const linkLabel = (s: string): string => s.replace(/[\\[\]]/g, (c) => `\\${c}`);
/** An address safe inside a markdown link: brackets and spaces that would end it early are escaped. */
const linkTarget = (u: string): string => u.replace(/[()\s<>]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase().padStart(2, "0")}`);

/** "Tideline Coffee · tideline.example": a quote's title and site in words, or "" when it has neither. */
export function quoteSiteWords(q: Pick<SeamQuote, "title" | "url">): string {
  let host = "";
  if (q.url) { try { host = new URL(q.url).host; } catch { host = ""; } }
  return [q.title, host].filter((p): p is string => !!p && !!p.trim()).join(" · ");
}

/** The quote's lines, with runs of blank lines kept to one; line breaks JavaScript also reads as one end a line here too. */
const quoteLines = (text: string): string[] => {
  const kept: string[] = [];
  for (const raw of text.split(/\n|\u2028|\u2029/)) {
    const l = raw.trimEnd();
    if (l || (kept.length && kept[kept.length - 1] !== "")) kept.push(l);
  }
  while (kept.length && kept[kept.length - 1] === "") kept.pop();
  return kept;
};

/** What inside a block comment would end it early, made harmless. */
const blockSafe = (s: string, style: Extract<QuoteStyle, { kind: "block" }>): string =>
  style.open === "<!--" ? s.replace(/-(?=-)/g, "- ") : s.replace(/\*\//g, "* /");

/**
 * The quote as the lines it adds to a file of `style`, each but the first prefixed by `indent` (the caret line's own, for
 * code). Markdown: each line quoted and the source a link under a blank quoted line, as Notes writes it. Plain text: the
 * same with the address written out. Code: each line a comment, a blank comment line, then "Source: ..." with the address.
 */
export function quoteText(q: SeamQuote, style: QuoteStyle, indent = ""): string {
  const lines = quoteLines(q.text);
  const site = quoteSiteWords(q);
  if (style.kind === "markdown" || style.kind === "prose") {
    const body = lines.map((l) => (l ? `> ${l}` : ">"));
    const source = style.kind === "markdown"
      ? (site && q.url ? `[${linkLabel(site)}](${linkTarget(q.url)})` : site || (q.from ? `From ${q.from}` : ""))
      : (site ? `${site}${q.url ? ` (${q.url})` : ""}` : q.from ? `From ${q.from}` : "");
    return (source ? [...body, ">", `> ${source}`] : body).join("\n");
  }
  const source = site ? `Source: ${site}${q.url ? ` (${q.url})` : ""}` : q.from ? `From ${q.from}` : "";
  const all = source ? [...lines, "", source] : lines;
  if (style.kind === "line") return all.map((l, i) => `${i ? indent : ""}${l ? `${style.mark} ${l}` : style.mark}`).join("\n");
  const inner = all.map((l) => `${indent}${l ? `${style.lead}${blockSafe(l, style)}` : style.lead.trimEnd()}`);
  return [style.open, ...inner, `${indent}${style.close}`].join("\n");
}

/**
 * Where quote `block` of `style` goes in `doc` with the selection at `[from, to]`, and the text to insert there: after the
 * line the caret is on (or in place of a blank line it is on), as lines of their own; a blank line around it in Markdown and
 * plain text. `inserted` is everything added, so Undo takes exactly that back out.
 */
export function placeQuote(doc: string, sel: { from: number; to: number }, q: SeamQuote, style: QuoteStyle): { at: number; inserted: string } {
  const clamp = (n: number) => Math.max(0, Math.min(Number.isFinite(n) ? Math.floor(n) : doc.length, doc.length));
  const from = clamp(sel.from), to = clamp(sel.to);
  // A selection that ends at the start of a line ends on the line before it.
  const pos = to > from && to > 0 && doc[to - 1] === "\n" ? to - 1 : to;
  const lineStart = doc.lastIndexOf("\n", pos - 1) + 1;
  const nl = doc.indexOf("\n", pos);
  const lineEnd = nl < 0 ? doc.length : nl;
  const line = doc.slice(lineStart, lineEnd);
  const blank = !line.trim();
  const at = blank ? lineStart : lineEnd;
  const paragraph = style.kind === "markdown" || style.kind === "prose";
  const indent = paragraph || blank ? "" : (/^[ \t]*/.exec(line)?.[0] ?? "");
  const block = `${indent}${quoteText(q, style, indent)}`;
  const sep = paragraph ? 2 : 1;
  const before = doc.slice(0, at), after = doc.slice(at);
  const endN = before ? (/\n*$/.exec(before)?.[0].length ?? 0) : sep;
  const startN = /^\n*/.exec(after)?.[0].length ?? 0;
  const lead = "\n".repeat(Math.max(0, sep - endN));
  const trail = after ? "\n".repeat(Math.max(0, sep - startN)) : "\n";
  return { at, inserted: `${lead}${block}${trail}` };
}

/** Why the Editor cannot take a quote now, in words the Lasso card shows, or null when it can. */
export function editorQuoteRefusal(s: { active: string | null; name?: string; kind: "text" | "binary" | "large" | undefined; editing: boolean }, style: QuoteStyle | null): string | null {
  if (!s.active) return "Open a file in that pane, then quote into it.";
  if (s.kind !== "text") return "The Editor can't write into that file.";
  if (!s.editing) return "Show the file's text in that pane, then quote into it.";
  if (!style) return /\.(json|jsonc|webmanifest)$/i.test(s.name ?? s.active) ? "A JSON file has no comments, so the Editor can't quote into it." : "The Editor doesn't know how to write a quote in that kind of file.";
  return null;
}

// ---------------------------------------------------------------- the file and line a quote names (round seventy-four)
//
// A quote out of the Editor (the Lasso card's "Quote into Notes on the right") landed as "From Editor": a selection in the
// Editor's text carries no title or address, so the person had to find the file and line again to say where the code came
// from. The Reader already names its paper and page (round seventy-two). On the person's press of that row, and only with
// the lab on, the shell asks this pane alone `seam.cite { place }`, the place a selection here gave itself, and the Editor
// answers one plain line: the file's name (never its folder) and the line the selection starts on ("seams.ts, line 42").
// Only for a file id this frame made in this workspace. The line passes through the shell for that press only; the
// Editor opens, edits and keeps nothing for it.
export { SEAM_CITE } from "@mini/types/seam";

/** The longest line the Editor answers with (the quote title's own limit). */
export const EDITOR_CITE_MAX = 120;

export type EditorCite = { ok: true; title: string } | { ok: false; reason: string };

/** `name` cut so that it and `tail` fit in `max` characters together, keeping its extension when it can. */
function fitFileName(name: string, tail: string, max: number): string {
  const room = max - tail.length;
  if (name.length <= room) return name;
  const dot = name.lastIndexOf(".");
  const ext = dot > 0 && name.length - dot <= 12 ? name.slice(dot) : "";
  const keep = Math.max(1, room - 3 - ext.length);
  return `${name.slice(0, keep)}...${ext}`;
}

/**
 * The Editor's answer to `seam.cite { place }`: "seams.ts, line 42", or "seams.ts, lines 42 to 47" for a selection over
 * several lines (round seventy-six), for a file id this frame made; a reason otherwise.
 */
export function editorCite(input: unknown, refs: FileRefs): EditorCite {
  const place = input && typeof input === "object" && !Array.isArray(input) ? (input as { place?: unknown }).place : undefined;
  const back = seamTarget(place, refs);
  if (back === "gone") return { ok: false, reason: "The Editor no longer knows which file that came from." };
  if (!back) return { ok: false, reason: "That is not a place in the Editor." };
  const name = (back.path.split(/[\\/]/).pop() ?? "").replace(/\s+/g, " ").trim();
  if (!name) return { ok: false, reason: "That file has no name the Editor can give." };
  const tail = !back.line ? "" : back.endLine ? `, lines ${back.line} to ${back.endLine}` : `, line ${back.line}`;
  return { ok: true, title: `${fitFileName(name, tail, EDITOR_CITE_MAX)}${tail}` };
}
