// Living seams (labs, core setting `labs.seams`; CONTRACT § 5 "Seam crossings"): tell the shell when a paste or drop lands
// in the Canvas (the board's chat, a comment, a shape's words being edited), by kind only, never the words. The board
// itself takes no paste or drop yet, so only what lands in a field is reported. The shell records it as a seam only when
// another Mini pane copied it or dragged it; a paste from another program is not one.
import { mini, parseSource, sourceLabel, type SeamPlace, type SeamUi, type SourceRef } from "@mini/sdk";
import type { SeamQuote } from "@mini/types/seam";
import { MAX_TEXT, type Doc, type ShapeId } from "./model";
import { boxed } from "./spatial";
import { LINE, wrapLines } from "./textLayout";
import { wordsLanding, wordsNonce } from "./seamWords";

export function watchSeams(seam: Partial<SeamUi> | undefined = (mini as { seam?: SeamUi }).seam): () => void {
  // A paste or drop into the words of the shape being edited gets a landing token (seamWords.ts), for the ledger's Undo.
  return seam?.watch?.(undefined, { landing: wordsLanding }) ?? (() => {});
}

/** Name what a copy or drag lifts (`mini.seam.source`); returns a function that stops it. */
export function sourceSeams(name: (how: "copy" | "cut" | "drag") => string | null, seam: Partial<SeamUi> | undefined = (mini as { seam?: SeamUi }).seam): () => void {
  return seam?.source?.(name) ?? (() => {});
}

/** Say that the passage behind `token` changed here (`seam.changed`), the token only. */
export function sourceChangedSeam(token: string, seam: Partial<SeamUi> | undefined = (mini as { seam?: SeamUi }).seam): void {
  seam?.changed?.(token);
}

// ---------------------------------------------------------------- where a copy comes from (round sixteen)
// A copy or drag from the Canvas (the words of a shape being edited, or with the board in focus) names the shape it came
// from and, on a copy board, the board: view params the Canvas takes (`{ board }`, duplicate.ts) and `shape`, the shape's id
// written with a dot for its colon (`abc:12` is `abc.12`), since a seam's place is tokens of letters, digits, `_`, `-` and
// `.` only (`parseSeamPlace`). Nothing about what the shape says. The shell hands it back to this pane alone, on the person's
// press of "Go to where it came from"; the Canvas then selects that shape and brings it into view. It never switches boards
// and never edits one: a place from another board, or a shape deleted since, is only said.

const SHAPE_ID = /^([a-z0-9]{1,16}):(\d{1,9})$/;
const SHAPE_TOKEN = /^([a-z0-9]{1,16})\.(\d{1,9})$/;

/** A shape id as a place token (`abc:12` → `abc.12`), or null for anything that is not a shape id. */
export function shapeToken(id: unknown): string | null {
  const m = typeof id === "string" ? SHAPE_ID.exec(id) : null;
  return m ? `${m[1]}.${m[2]}` : null;
}

/** The shape id a place token stands for (`abc.12` → `abc:12`), or null. */
export function shapeOfToken(token: unknown): ShapeId | null {
  const m = typeof token === "string" ? SHAPE_TOKEN.exec(token) : null;
  return m ? (`${m[1]}:${m[2]}` as ShapeId) : null;
}

/** Where a copy or drag on the Canvas starts: the copy board open here (null for the shared one) and the shape, if any. */
export interface CanvasSpot { board: string | null; shape: ShapeId | null }

/** The place for `at`: `{ shape, board? }`, ids only; null without a shape (the pane itself is all there is to go back to). */
export function canvasPlace(at: CanvasSpot | null | undefined): SeamPlace | null {
  const token = at ? shapeToken(at.shape) : null;
  if (!at || !token) return null;
  return at.board ? { board: at.board, shape: token } : { shape: token };
}

/** Say where a copy or drag from the Canvas comes from (`mini.seam.place`). Returns a function that stops it. */
export function placeSeams(where: () => CanvasSpot | null, seam: Partial<SeamUi> | undefined = (mini as { seam?: SeamUi }).seam): () => void {
  return seam?.place?.(() => canvasPlace(where())) ?? (() => {});
}

/**
 * View params handed back by "Go to where it came from", read against the board open here (`board`, null for the shared
 * one): the shape to go to, `"elsewhere"` for a place on another board, or null when these params carry no shape (a plain
 * `{ board }`, `{ chat }` or anything else is left to the Canvas as before).
 */
export function seamShape(params: unknown, board: string | null): ShapeId | "elsewhere" | null {
  if (!params || typeof params !== "object" || Array.isArray(params)) return null;
  const p = params as { shape?: unknown; board?: unknown };
  const shape = shapeOfToken(p.shape);
  if (!shape) return null;
  return (typeof p.board === "string" ? p.board : null) === board ? shape : "elsewhere";
}

// ---------------------------------------------------------------- Quote the selection onto the board (round forty-one)
//
// With Living seams on, the Lasso card beside text selected in a pane next to this one offers "Quote into Canvas on the
// right" (on the left, in the dock, above), and only the person's press of it sends this pane `seam.quote { text, title?,
// url?, from? }`. The Canvas puts it on the board open here as a sticky note: the words, a blank line and where they came
// from (the page's title and site, or the app), with the page as its source so it opens again at the words, in the middle of what the pane shows, selected, as one step of the
// board's own Undo. It answers with a landing token, so the seam's ledger offers Undo too: that press takes the sticky back
// off, only while it is on the same board with the words it landed with. Only on the person's own boards: a team board
// would carry the words to the team without the press saying so. The words pass through the shell for that press only.

export { parseSeamQuote, SEAM_QUOTE, SEAM_UNDO } from "@mini/types/seam";

/** The page a quote came from, with the quoted words, for the sticky's way back (shapeSource.ts); null when the quote names no page. */
export const quoteSource = (q: SeamQuote): SourceRef | null => (q.url ? parseSource({ kind: "page", url: q.url, title: q.title, quote: q.text }) : null);

/**
 * The line that says where a quote came from: the page's title and its site (the address itself is on the sticky's way back, not
 * among its words), or the title alone, or the app's name; none when it has none.
 */
export function quoteSourceLine(q: Pick<SeamQuote, "title" | "url" | "from">): string {
  const page = q.url ? parseSource({ kind: "page", url: q.url, title: q.title }) : null;
  if (page) return sourceLabel(page);
  if (q.title?.trim()) return q.title.trim();
  return q.from?.trim() ? `From ${q.from.trim()}` : "";
}

/** What the sticky says: the quoted words, a blank line and the source; null when that is longer than a shape holds. */
export function quoteStickyText(q: SeamQuote): string | null {
  const body = q.text.split("\n").map((l) => l.trimEnd()).join("\n").replace(/\n{3,}/g, "\n\n").trim();
  if (!body) return null;
  const source = quoteSourceLine(q);
  const text = source ? `${body}\n\n${source}` : body;
  return text.length <= MAX_TEXT ? text : null;
}

/** What the board open here is doing, for telling whether it can take a quote now. */
export interface QuoteBoardState {
  /** No board is open, or it is still opening or closed. */
  status: string;
  team: boolean;
  readOnly: boolean;
  full: boolean;
  /** The board's history is open (looking at an earlier version), or it is being presented. */
  past: boolean;
  presenting: boolean;
}

/** Why the Canvas cannot take a quote now, in words the Lasso card shows, or null when it can. */
export function quoteRefusal(s: QuoteBoardState): string | null {
  if (s.status === "loading" || s.status === "closed" || s.status === "none") return "Open a board in that pane, then quote onto it.";
  if (s.team) return "That board is shared with a team. Canvas takes a quote only on your own boards.";
  if (s.readOnly) return "That board is view only.";
  if (s.past) return "Canvas is showing an earlier version of that board.";
  if (s.presenting) return "Canvas is presenting that board.";
  if (s.full) return "That board is full.";
  return null;
}

/** How far a new quote steps from one already at the same spot, in board units. */
export const QUOTE_STEP = 24;

/**
 * The top-left corner for a new sticky at `at` (its own top-left), moved down and right by QUOTE_STEP while a shape at the top
 * level of the board already starts there, so quotes taken one after another do not hide each other. At most 12 steps.
 */
export function quoteCorner(doc: Doc, at: { x: number; y: number }): { x: number; y: number } {
  const corners = new Set<string>();
  for (const shape of doc.values()) {
    const s = boxed(shape);
    if (s?.parent.id === "root") corners.add(`${Math.round(s.x)},${Math.round(s.y)}`);
  }
  let { x, y } = at;
  for (let i = 0; i < 12 && corners.has(`${Math.round(x)},${Math.round(y)}`); i++) { x += QUOTE_STEP; y += QUOTE_STEP; }
  return { x, y };
}

/** Where a quote landed: the board (its room and copy, as one key), the sticky, and the words it landed with. */
export interface QuoteLanding { board: string; id: ShapeId; text: string }

let quotePage: string | undefined;
let quotePane = 0;

/** The landings this pane remembers for the seam's Undo: a token each (ids only), the latest LIMIT kept. */
export function createQuoteLandings(limit = 50) {
  const by = new Map<string, QuoteLanding>();
  let pane: number | undefined;
  let n = 0;
  return {
    add(l: QuoteLanding): string {
      quotePage ??= wordsNonce();
      pane ??= ++quotePane;
      const token = `canvas.q${quotePage}.${pane}.${++n}`;
      by.set(token, l);
      while (by.size > limit) { const first = by.keys().next().value; if (first === undefined) break; by.delete(first); }
      return token;
    },
    get: (token: unknown): QuoteLanding | undefined => (typeof token === "string" ? by.get(token) : undefined),
    drop: (token: string): void => { by.delete(token); },
  };
}

/**
 * Why the sticky a quote made cannot be taken back off now, in words the seam's ledger shows, or null when it can: `board`
 * is the board open here (its key, as the landing has it, or null), `text` what the sticky says now (undefined: not on it).
 */
export function quoteUndoRefusal(l: QuoteLanding, now: { board: string | null; readOnly: boolean; past: boolean; text: string | undefined }): string | null {
  if (now.board !== l.board) return "Open the board it went onto in this pane, then try again.";
  if (now.readOnly) return "That board is view only now.";
  if (now.past) return "Canvas is showing an earlier version of that board. Close it, then try again.";
  if (now.text === undefined) return "That sticky note is no longer on the board.";
  if (now.text !== l.text) return "It was changed since, so Canvas left it as it is.";
  return null;
}

/**
 * How tall a quote's sticky of width `w` must be for `text` at font size `px`: its lines as the board wraps them (with an
 * average letter width, since no font is measured here) and a little room, never shorter than `min`.
 */
export function quoteStickyHeight(text: string, w: number, min: number, px: number): number {
  const lines = wrapLines(text, Math.max(40, w - 24), (s) => s.length * px * 0.55).length;
  return Math.max(min, Math.ceil(lines * px * LINE) + 16);
}
