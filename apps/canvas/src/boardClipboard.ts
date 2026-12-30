// Copy, cut and paste on the board, with nothing on screen: what a copy holds (the picked shapes, what picked frames hold and
// the lines between them, freed from the board they came from), how it is written on the clipboard and read back, and the
// one edit a paste makes. useBoardClipboard.ts listens for the keys and the menus.
//
// A copy goes on the clipboard twice: as shapes under Canvas's own type, and as plain words, so the same Mod+C also puts the
// words of the shapes in a message or a note. What comes back is checked shape by shape, as a teammate's write is. Words
// from anywhere else become a text box.
import { ROOM_MAX } from "./collab";
import { DEFAULT_SIZE } from "./kinds";
import { boundsOfAll } from "./fit";
import { copyOps } from "./history";
import { isBox, isConnector, isShapeId, MAX_TEXT, moveOps, textOf, transact, validShape, type BoxShape, type Doc, type DocOp, type Shape, type ShapeId } from "./model";
import { layerName } from "./review";
import { Layout } from "./spatial";
import { tableOf, tableText } from "./table";
import { heightFor, type Measure } from "./textFit";
import { settledMarks } from "./wordStyle";
import type { Pt, Viewport } from "./tools";

/** The clipboard type Canvas writes shapes under; every other program reads the plain words beside it. */
export const SHAPES_TYPE = "application/x-mini-canvas+json";
/** A copy longer than this (in characters) is not read back. */
const MAX_LENGTH = 8_000_000;
/** How far a paste steps aside from a shape already at the very same place. */
export const PASTE_STEP = 24;

/** Shapes on the clipboard: a small board of their own, with ids of their own, and which of them stand at its top. */
export interface CopiedShapes { doc: Doc; top: readonly ShapeId[] }

/** What copying `ids` takes, or null when nothing can come along (a line whose shapes stay behind, or nothing picked). */
/** A copy may go to another board: its marks are for the words it has now, and hold none that were taken out (wordStyle.ts). */
const settled = (s: Shape): Shape => {
  if (!isBox(s) || s.textMarks === undefined) return s;
  const { textMarks: _was, ...rest } = s, textMarks = settledMarks(s);
  return { ...rest, ...(textMarks ? { textMarks } : {}) };
};

export function takeShapes(doc: Doc, ids: readonly ShapeId[]): CopiedShapes | null {
  let n = 0;
  const { ops, ids: top } = copyOps(new Map(), doc, ids, () => `c:${++n}` as ShapeId);
  const made = new Map<ShapeId, Shape>();
  for (const op of ops) if (op.op === "create") made.set(op.id, settled(op.shape));
  return made.size ? { doc: made, top } : null;
}

export const writeShapes = (c: CopiedShapes): string => JSON.stringify({ v: 1, top: c.top, shapes: [...c.doc] });

/** Shapes as they were written, or null for anything else: one shape that does not read refuses the whole. */
export function readShapes(text: string): CopiedShapes | null {
  if (!text || text.length > MAX_LENGTH) return null;
  let raw: unknown;
  try { raw = JSON.parse(text); } catch { return null; }
  if (!raw || typeof raw !== "object") return null;
  const { v, top, shapes } = raw as { v?: unknown; top?: unknown; shapes?: unknown };
  if (v !== 1 || !Array.isArray(top) || !Array.isArray(shapes) || shapes.length > ROOM_MAX) return null;
  const doc = new Map<ShapeId, Shape>();
  for (const entry of shapes as unknown[]) {
    if (!Array.isArray(entry)) return null;
    const [id, shape] = entry as [unknown, unknown];
    if (!isShapeId(id) || validShape(id, shape) !== null) return null;
    doc.set(id, shape as Shape);
  }
  const held = (top as unknown[]).filter((id): id is ShapeId => isShapeId(id) && doc.has(id));
  return held.length ? { doc, top: held } : null;
}

/** The words that go beside the shapes, top to bottom and left to right as the board reads; the kinds when there are none. */
export function wordsOf(c: CopiedShapes): string {
  const layout = new Layout(c.doc), at = (id: ShapeId) => layout.bounds(id) ?? { x: 0, y: 0 };
  const order = [...c.doc.keys()].sort((a, b) => at(a).y - at(b).y || at(a).x - at(b).x);
  // A table alone is its cells, as a spreadsheet takes them; among other shapes its name goes over them.
  const [one] = c.top, alone = c.doc.size === 1 ? tableOf(c.doc.get(one as ShapeId) as BoxShape) : null;
  if (alone) return tableText(alone);
  const words = order.flatMap((id) => { const s = c.doc.get(id), t = tableOf(s as BoxShape); return [(textOf(s) ?? "").trim(), t ? tableText(t) : ""].filter((x) => x.trim()); });
  if (words.length) return words.join("\n");
  return c.top.map((id) => layerName(c.doc.get(id) as Shape)).join("\n");
}

/** Whether two pieces of clipboard text say the same: a clipboard may write its line ends another way. */
export const sameWords = (a: string, b: string): boolean => a.replace(/\r\n?/g, "\n").trim() === b.replace(/\r\n?/g, "\n").trim();

/** "1 shape", "3 shapes". Lines are counted only when there is nothing else. */
export function countWords(c: CopiedShapes): string {
  const boxes = c.top.filter((id) => !isConnector(c.doc.get(id))).length, n = boxes || c.top.length;
  return `${n} ${n === 1 ? "shape" : "shapes"}`;
}
/** "Copied 1 shape." */
export const copiedWords = (c: CopiedShapes): string => `Copied ${countWords(c)}.`;

/**
 * The edit that puts a copy on the board with its middle at `at`: new shapes in front, each in the frame under its own
 * middle as if it had been dropped there, moved aside by `PASTE_STEP` while one already starts at the very same place. One
 * list of ops, so one undo step. `ids` are the shapes to select: the lines between them are left out unless lines are all there is.
 */
export function pasteOps(layout: Layout, copied: CopiedShapes, at: Pt, newId: () => ShapeId): { ops: DocOp[]; ids: ShapeId[] } {
  const made = copyOps(layout.doc, copied.doc, copied.top, newId);
  const loose = new Layout(transact(layout.doc, made.ops).doc), box = boundsOfAll(loose, made.ids), first = made.ids[0];
  if (!box || !first) return { ops: [], ids: [] };
  let dx = at.x - (box.x + box.w / 2), dy = at.y - (box.y + box.h / 2);
  const taken = new Set([...layout.doc.keys()].flatMap((id) => { const b = layout.bounds(id); return b ? [`${Math.round(b.x)},${Math.round(b.y)}`] : []; }));
  const lead = loose.bounds(first) ?? box;
  // One place more than are taken is enough. So far out that a step is lost in rounding, no number of them would be.
  for (let tries = taken.size; tries > 0 && taken.has(`${Math.round(lead.x + dx)},${Math.round(lead.y + dy)}`); tries--) { dx += PASTE_STEP; dy += PASTE_STEP; }
  const doc = transact(loose.doc, moveOps(loose, made.ids, dx, dy, true)).doc;
  const ops = made.ops.map((op): DocOp => (op.op === "create" ? { ...op, shape: doc.get(op.id) ?? op.shape } : op));
  const boxes = made.ids.filter((id) => !isConnector(doc.get(id)));
  return { ops, ids: boxes.length ? boxes : made.ids };
}

/** The widest a pasted text box is made; longer lines wrap. */
export const WORDS_WIDTH = 480;

/**
 * The text box that holds pasted words: as wide as its longest line within reason, and tall enough for every line. Null for
 * blank text, and `"long"` for more than a shape holds.
 */
export function wordsBox(pasted: string, measure: Measure): { words: string; w: number; h: number } | "long" | null {
  const words = pasted.replace(/\r\n?/g, "\n").replace(/^(?:[^\S\n]*\n)+/, "").trimEnd();
  if (!words.trim()) return null;
  if (words.length > MAX_TEXT) return "long";
  const widest = Math.max(...words.split("\n").map(measure));
  // A little to spare, so a line measured to the last unit does not wrap its last word.
  const w = Math.min(WORDS_WIDTH, Math.max(DEFAULT_SIZE.text.w, Math.ceil(widest) + 8));
  return { words, w, h: heightFor("text", words, w, DEFAULT_SIZE.text.h, measure) };
}

/** Where a paste goes: the board point under the pointer while it is over the stage, else the middle of the view. */
export function pastePoint(stage: HTMLElement | null, v: Viewport, pointer: Pt | null): Pt {
  const r = stage?.getBoundingClientRect(), w = r?.width || stage?.clientWidth || 0, h = r?.height || stage?.clientHeight || 0;
  const over = r && pointer && pointer.x >= r.left && pointer.x <= r.left + w && pointer.y >= r.top && pointer.y <= r.top + h;
  const at = over ? { x: pointer.x - r.left, y: pointer.y - r.top } : { x: w / 2, y: h / 2 };
  return { x: v.x + at.x / v.zoom, y: v.y + at.y / v.zoom };
}
