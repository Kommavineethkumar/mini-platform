// Layouts a team keeps: a frame, or a few shapes, put away under a name, for everyone in the workspace or project to start from
// beside the built-in ones (starters.ts). They are in one room of that place, `canvas.layouts`, one entry each, with that place's
// own permissions; in a personal workspace the room is this device's and the layouts are the person's own.
//
// Only shapes and their words are kept. What a shape can carry besides (a lock, a link to an app or a chat, speaker notes, where
// its words came from) is left behind, here and again when one is read, whoever wrote it. Votes, comments and tasks are in rooms
// of their own and never get here. Placing one makes ordinary shapes with ids of their own, as a paste does.
// Pure: no DOM, no host.
import type { CollabEntry } from "@mini/sdk";
import { pasteOps, readShapes, takeShapes, type CopiedShapes } from "./boardClipboard";
import { cleanTitle, TITLE_MAX } from "./boards";
import { boundsOfAll } from "./fit";
import { offBoard } from "./layerFlags";
import { buildTree, isBox, isConnector, textOf, withContents, type Doc, type DocOp, type Rect, type Shape, type ShapeId } from "./model";
import { Layout } from "./spatial";
import { clearMiddle } from "./starters";
import type { TeamPerson } from "./teamBoards";

export const LAYOUTS_ROOM = "canvas.layouts";
/** Layouts one place keeps, and the most one of them holds. An entry of a room is at most 32 KB (COLLAB_LIMITS). */
export const MAX_LAYOUTS = 30, LAYOUT_SHAPES = 200, LAYOUT_BYTES = 30 * 1024;
const LAYOUT_ID = /^layout\.[a-z0-9][a-z0-9-]{5,39}$/;
const MAX_NAME = 120, MAX_ID = 200;
export const newLayoutId = (random: () => string = () => crypto.randomUUID()): string => `layout.${random().toLowerCase()}`;

/** The shapes of a layout as they are kept: ids of their own, and which stand at the top. */
export interface Drawing { top: ShapeId[]; shapes: [ShapeId, Shape][] }
export interface LayoutEntry extends Drawing { v: 1; title: string; by: TeamPerson; /** When it was saved (ms). */ at: number }
export interface TeamLayout { id: string; title: string; by: TeamPerson; at: number; drawing: CopiedShapes }

const BOX_KEEPS = ["kind", "parent", "x", "y", "w", "h", "rot", "fill", "stroke", "text", "textSize", "textMarks", "textAlign", "textPlace", "textFont", "mind", "skip", "clip", "table", "weight", "dash", "corners", "sheer", "shadow"] as const;
const LINE_KEEPS = ["kind", "parent", "from", "to", "route", "fromHead", "toHead", "stroke", "line", "text", "labelAt", "curve", "fromMark", "toMark", "weight", "dash"] as const;
const only = (s: Shape, keys: readonly string[]): Shape => Object.fromEntries(keys.flatMap((k) => { const v = (s as unknown as Record<string, unknown>)[k]; return v === undefined ? [] : [[k, v]]; })) as unknown as Shape;

/** `doc` with nothing but plain shapes: no picture, no card of another app's thing, nothing hidden, no kind this Canvas does not know. */
function plain(doc: Doc): Map<ShapeId, Shape> {
  const off = offBoard(doc, buildTree(doc)), out = new Map<ShapeId, Shape>();
  for (const [id, s] of doc) {
    if (off.has(id)) continue;
    if (isConnector(s)) out.set(id, only(s, LINE_KEEPS));
    else if (isBox(s) && s.picture === undefined && s.thing === undefined) out.set(id, only(s, BOX_KEEPS));
  }
  return out;
}

export interface Taken {
  drawing: Drawing;
  /** Shapes that stay behind: pictures, cards of other apps' things, hidden ones. */
  left: number;
  /** Sticky notes with words on them. */
  worded: number;
}
/** What a layout of `ids` holds, the sticky notes with their words or empty; null when nothing of it can be kept. */
export function takeLayout(doc: Doc, ids: readonly ShapeId[], words: boolean): Taken | null {
  const shapes = plain(doc);
  const taken = takeShapes(shapes, ids);
  if (!taken) return null;
  const left = withContents(buildTree(doc), ids.filter((id) => doc.has(id))).filter((id) => !shapes.has(id)).length;
  let worded = 0;
  const kept = [...taken.doc].map(([id, s]): [ShapeId, Shape] => {
    if (!isBox(s) || s.kind !== "sticky" || !textOf(s)?.trim()) return [id, s];
    worded++;
    // The marks go with the words they were made for (wordStyle.ts keeps those words beside them).
    const { text, textMarks, ...rest } = s;
    return [id, words ? s : rest];
  });
  return { drawing: { top: [...taken.top], shapes: kept }, left, worded };
}

const bytes = (v: unknown): number => new TextEncoder().encode(JSON.stringify(v)).length;
/** Whether a layout holds more than one entry may. */
export const tooLarge = (d: Drawing): boolean => d.shapes.length > LAYOUT_SHAPES || bytes(d) > LAYOUT_BYTES - 1024;

const person = (v: unknown): v is TeamPerson => {
  const p = v as Partial<TeamPerson> | null | undefined;
  return !!p && typeof p === "object" && typeof p.id === "string" && p.id.length > 0 && p.id.length <= MAX_ID && typeof p.name === "string" && p.name.length <= MAX_NAME;
};

/** Why this is not an entry of the list, or null. */
export function layoutProblem(id: string, value: unknown): string | null {
  if (!LAYOUT_ID.test(id)) return "a layout's id is layout.<id>";
  const v = value as Partial<LayoutEntry> | null | undefined;
  if (!v || typeof v !== "object" || Array.isArray(v) || v.v !== 1) return "a layout is an object with v: 1";
  if (typeof v.title !== "string" || !v.title || v.title.length > TITLE_MAX || cleanTitle(v.title) !== v.title) return `a title is 1 to ${TITLE_MAX} characters on one line`;
  if (!person(v.by)) return "by is who saved it: {id, name}";
  if (typeof v.at !== "number" || !Number.isFinite(v.at) || v.at < 0) return "at is a time in milliseconds";
  if (!Array.isArray(v.shapes) || v.shapes.length > LAYOUT_SHAPES) return `a layout has at most ${LAYOUT_SHAPES} shapes`;
  if (bytes(v) > LAYOUT_BYTES) return "the layout is too large";
  return read(v as LayoutEntry) ? null : "the shapes do not read";
}

/** The shapes of an entry, plain whatever was written there. */
function read(v: Drawing): CopiedShapes | null {
  const stored = readShapes(JSON.stringify({ v: 1, top: v.top, shapes: v.shapes }));
  return stored && takeShapes(plain(stored.doc), stored.top);
}

/** The layouts of a room, by name. */
export const readLayouts = (entries: readonly Pick<CollabEntry<LayoutEntry>, "id" | "value">[]): TeamLayout[] =>
  entries.flatMap(({ id, value }) => {
    if (layoutProblem(id, value)) return [];
    const drawing = read(value);
    return drawing ? [{ id, title: value.title, by: value.by, at: value.at, drawing }] : [];
  }).sort((a, b) => a.title.localeCompare(b.title) || a.at - b.at || (a.id < b.id ? -1 : 1));

/**
 * The create ops that put a layout on the board, as a built-in one goes: its middle at `at`, or beside what is there when that is
 * taken, in front, with new ids. One list of ops, so one undo step.
 */
export function placeLayout(board: Layout, drawing: CopiedShapes, at: { x: number; y: number }, nextId: () => ShapeId): { ops: DocOp[]; top: ShapeId[]; bounds: Rect } | null {
  const own = new Layout(drawing.doc), room = boundsOfAll(own, drawing.top);
  if (!room) return null;
  const taken = [...board.doc.keys()].flatMap((k) => { const b = isBox(board.doc.get(k)) ? board.bounds(k) : undefined; return b ? [b] : []; });
  const middle = clearMiddle(at, room, taken), { ops, ids } = pasteOps(board, drawing, middle, nextId);
  return ops.length ? { ops, top: ids, bounds: { x: Math.round(middle.x - room.w / 2), y: Math.round(middle.y - room.h / 2), w: room.w, h: room.h } } : null;
}

/** A layout's sketch, in a box `w` by `h`: what to draw, back to front. */
export type SketchPart = { id: ShapeId } & ({ as: "frame" | "note" | "ink" | "line"; x: number; y: number; w: number; h: number; r: number } | { as: "arrow"; d: string });
const SKETCH_MOST = 60;
export function layoutSketch(drawing: CopiedShapes, w: number, h: number): SketchPart[] {
  const own = new Layout(drawing.doc), all = boundsOfAll(own, drawing.top);
  if (!all) return [];
  const pad = 4, scale = Math.min((w - 2 * pad) / Math.max(all.w, 1), (h - 2 * pad) / Math.max(all.h, 1), 0.16);
  const n = (v: number) => Math.round(v * 10) / 10;
  const x = (v: number) => n(w / 2 + (v - all.x - all.w / 2) * scale), y = (v: number) => n(h / 2 + (v - all.y - all.h / 2) * scale);
  return own.tree.order.slice(0, SKETCH_MOST).flatMap((id): SketchPart[] => {
    const s = drawing.doc.get(id), b = own.bounds(id);
    if (isConnector(s)) { const p = own.path(id)?.points; return p?.length ? [{ id, as: "arrow", d: `M${p.map((q) => `${x(q.x)} ${y(q.y)}`).join("L")}` }] : []; }
    if (!isBox(s) || !b) return [];
    const at = { id, x: x(b.x), y: y(b.y), w: n(Math.max(b.w * scale, 1)), h: n(Math.max(b.h * scale, 1)) };
    // Words are a line of ink, as on the built-in sketches.
    if (s.kind === "text") return [{ as: "ink", ...at, h: Math.min(at.h, 3), r: 1 }];
    return [{ as: s.kind === "frame" ? "frame" : s.kind === "sticky" ? "note" : "line", ...at, r: s.kind === "ellipse" || s.kind === "pill" ? n(Math.min(at.w, at.h) / 2) : Math.min(2, at.w / 4, at.h / 4) }];
  });
}

export const LAYOUTS_FULL = `There are ${MAX_LAYOUTS} layouts here, as many as Canvas keeps. Remove one first.`;
export const LAYOUTS_OFFLINE = "You are offline. Saved layouts can be changed when you are back online.";
export const LAYOUT_GONE = "That layout is not here any more.";
export const LAYOUT_NOTHING = "None of this can be kept in a layout. Pictures and cards from other apps stay on this board.";
/** Why this is too much for one layout, and what would help. */
export const tooLargeWords = (without: boolean): string => `This is too much for one layout. ${without ? "Leave the words on the sticky notes out, or select" : "Select"} fewer shapes.`;
/** What stays behind. */
export const leftWords = (n: number): string => `${n === 1 ? "1 shape is" : `${n} shapes are`} left out: pictures, cards from other apps and hidden shapes are not kept in a layout.`;
