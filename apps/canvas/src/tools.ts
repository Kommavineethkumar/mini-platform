// What the pointer is doing, as one state machine instead of a handful of flags. `step` is pure: the app turns pointer
// events into inputs (with hit tests already done) and carries out the effects (writes, selection, presence, panning).
import type { BoxKind, Rect, ShapeId, ShapeKind } from "./model";

/** `connector` drags a line between shapes; every other kind drags out a box. */
export type Tool = "select" | ShapeKind;
export interface Pt { x: number; y: number }
/** World coordinates of the view's top-left corner, and the scale: screen = (world - x, y) * zoom. */
export interface Viewport { x: number; y: number; zoom: number }
export type Handle = "nw" | "n" | "ne" | "e" | "se" | "s" | "sw" | "w";
export const HANDLES: readonly Handle[] = ["nw", "n", "ne", "e", "se", "s", "sw", "w"];

/** Where one end of a connector is while it is drawn or dragged: on a shape, or loose at a canvas point. */
export type Tip = { shape: ShapeId } | { at: Pt };

export type Mode =
  | { kind: "idle" }
  | { kind: "drawing"; shape: BoxKind; from: Pt; to: Pt }
  /**
   * Dragging one end of a connector: a new one (`id` null; `fixed` is the end the press began on) or an existing one's
   * `end`. `tip` is where the dragged end is now.
   */
  | { kind: "connecting"; id: ShapeId | null; end: "from" | "to"; fixed: Tip | null; start: Pt; tip: Tip }
  /** A marquee: what was selected before it (shift adds to it), and the corner it started from. */
  | { kind: "selecting"; from: Pt; to: Pt; base: ShapeId[] }
  /** `written` is the part of the offset already sent as a durable write; the rest travels as live presence. */
  | { kind: "dragging"; ids: ShapeId[]; from: Pt; dx: number; dy: number; moved: boolean; written: Pt; writtenAt: number }
  | { kind: "resizing"; id: ShapeId; handle: Handle; from: Pt; start: Rect; rect: Rect; written: Rect; writtenAt: number }
  | { kind: "panning"; from: Pt; start: Viewport }
  | { kind: "editingText"; id: ShapeId };

export type Input =
  /** `over` is the box shape under the pointer that a connector's end can attach to; `end` is the end of the one selected connector that was pressed. */
  | { type: "down"; at: Pt; screen: Pt; hit: ShapeId | null; handle: Handle | null; shift: boolean; pan: boolean; over?: ShapeId | null; end?: "from" | "to" | null }
  | { type: "move"; at: Pt; screen: Pt; over?: ShapeId | null }
  | { type: "up" }
  | { type: "cancel" }
  | { type: "edit"; id: ShapeId }
  | { type: "editDone" };

export type Live = { drag: { ids: ShapeId[]; dx: number; dy: number } };
export type Effect =
  | { type: "select"; ids: ShapeId[] }
  | { type: "create"; kind: BoxKind; rect: Rect }
  /** Make a connector from `fixed` to `tip` (`id` null), or put the `end` of connector `id` at `tip`. */
  | { type: "connect"; id: ShapeId | null; end: "from" | "to"; fixed: Tip | null; tip: Tip }
  /** Move the shapes this much further than what was written before. `final` closes the gesture (drop into frames, one undo step). */
  | { type: "move"; ids: ShapeId[]; dx: number; dy: number; final: boolean }
  | { type: "resize"; id: ShapeId; rect: Rect; final: boolean }
  | { type: "live"; live: Live | null }
  | { type: "pan"; viewport: Viewport };

export interface Ctx {
  tool: Tool;
  selection: readonly ShapeId[];
  viewport: Viewport;
  now: number;
  readOnly: boolean;
  rectOf(id: ShapeId): Rect | undefined;
  within(r: Rect): ShapeId[];
  /** Snapping (snap.ts): each takes the pointer's offset since the gesture began and returns the one to use. */
  snap?: {
    move(ids: readonly ShapeId[], dx: number, dy: number): { dx: number; dy: number };
    resize(id: ShapeId, handle: Handle, dx: number, dy: number): { dx: number; dy: number };
  };
}

/** Durable writes during a long drag or resize: at most this often (design: "Live drags flood the numbered feed"). */
export const WRITE_EVERY_MS = 250;
/** Screen pixels a press may wander and still be a click. */
const CLICK_SLOP = 3;
export const DEFAULT_SIZE: Record<BoxKind, { w: number; h: number }> = {
  rect: { w: 120, h: 90 }, ellipse: { w: 100, h: 100 }, text: { w: 200, h: 40 }, frame: { w: 400, h: 300 },
  diamond: { w: 120, h: 100 }, pill: { w: 140, h: 56 }, hexagon: { w: 140, h: 100 }, cylinder: { w: 100, h: 120 }, sticky: { w: 160, h: 160 },
};

const idle: Mode = { kind: "idle" };
const none = (mode: Mode) => ({ mode, effects: [] as Effect[] });

export function rectFrom(a: Pt, b: Pt): Rect {
  return { x: Math.min(a.x, b.x), y: Math.min(a.y, b.y), w: Math.abs(b.x - a.x), h: Math.abs(b.y - a.y) };
}

/** Drag one handle of `r` by (dx, dy); dragging past the opposite edge flips the box instead of going negative. */
export function resizeRect(r: Rect, h: Handle, dx: number, dy: number): Rect {
  let x0 = r.x, y0 = r.y, x1 = r.x + r.w, y1 = r.y + r.h;
  if (h.includes("w")) x0 += dx;
  if (h.includes("e")) x1 += dx;
  if (h.includes("n")) y0 += dy;
  if (h.includes("s")) y1 += dy;
  return rectFrom({ x: x0, y: y0 }, { x: x1, y: y1 });
}

const same = (a: Rect, b: Rect) => a.x === b.x && a.y === b.y && a.w === b.w && a.h === b.h;
const tipAt = (at: Pt, over: ShapeId | null | undefined): Tip => (over ? { shape: over } : { at });

function down(e: Extract<Input, { type: "down" }>, c: Ctx): { mode: Mode; effects: Effect[] } {
  if (e.pan) return none({ kind: "panning", from: e.screen, start: c.viewport });
  if (c.tool === "connector" && !c.readOnly) return none({ kind: "connecting", id: null, end: "to", fixed: tipAt(e.at, e.over), start: e.at, tip: { at: e.at } });
  if (c.tool !== "select" && c.tool !== "connector" && !c.readOnly) return none({ kind: "drawing", shape: c.tool, from: e.at, to: e.at });
  if (e.end && c.selection.length === 1 && !c.readOnly) return none({ kind: "connecting", id: c.selection[0]!, end: e.end, fixed: null, start: e.at, tip: { at: e.at } });
  if (e.handle && c.selection.length === 1 && !c.readOnly) {
    const id = c.selection[0]!, start = c.rectOf(id);
    if (start) return none({ kind: "resizing", id, handle: e.handle, from: e.at, start, rect: start, written: start, writtenAt: c.now });
  }
  if (!e.hit) return { mode: { kind: "selecting", from: e.at, to: e.at, base: e.shift ? [...c.selection] : [] }, effects: e.shift ? [] : [{ type: "select", ids: [] }] };
  const had = c.selection.includes(e.hit);
  const ids = e.shift ? (had ? c.selection.filter((x) => x !== e.hit) : [...c.selection, e.hit]) : had ? [...c.selection] : [e.hit];
  const effects: Effect[] = e.shift || !had ? [{ type: "select", ids }] : [];
  if (c.readOnly || (e.shift && had)) return { mode: idle, effects };
  return { mode: { kind: "dragging", ids, from: e.at, dx: 0, dy: 0, moved: false, written: { x: 0, y: 0 }, writtenAt: c.now }, effects };
}

export function step(mode: Mode, e: Input, c: Ctx): { mode: Mode; effects: Effect[] } {
  if (e.type === "edit") return none({ kind: "editingText", id: e.id });
  switch (mode.kind) {
    case "idle":
      return e.type === "down" ? down(e, c) : none(mode);

    case "editingText":
      if (e.type === "editDone" || e.type === "cancel") return none(idle);
      return e.type === "down" ? down(e, c) : none(mode);

    case "panning":
      if (e.type === "move") {
        const z = mode.start.zoom;
        return { mode, effects: [{ type: "pan", viewport: { zoom: z, x: mode.start.x - (e.screen.x - mode.from.x) / z, y: mode.start.y - (e.screen.y - mode.from.y) / z } }] };
      }
      return e.type === "up" || e.type === "cancel" ? none(idle) : none(mode);

    case "drawing": {
      if (e.type === "move") return none({ ...mode, to: e.at });
      if (e.type === "cancel") return none(idle);
      if (e.type !== "up") return none(mode);
      const slop = CLICK_SLOP / c.viewport.zoom;
      let rect = rectFrom(mode.from, mode.to);
      if (rect.w < slop && rect.h < slop) rect = { x: mode.from.x, y: mode.from.y, ...DEFAULT_SIZE[mode.shape] };
      return { mode: idle, effects: [{ type: "create", kind: mode.shape, rect }] };
    }

    case "connecting": {
      if (e.type === "move") return none({ ...mode, tip: tipAt(e.at, e.over) });
      if (e.type === "cancel") return none(idle);
      if (e.type !== "up") return none(mode);
      // Released on the shape it started from: a shape is not joined to itself, nor to a point inside itself.
      if (mode.fixed && "shape" in mode.fixed && "shape" in mode.tip && mode.fixed.shape === mode.tip.shape) return none(idle);
      const slop = CLICK_SLOP / c.viewport.zoom, at = "at" in mode.tip ? mode.tip.at : null;
      // A press that did not go anywhere is not a connector (and leaves a pressed end where it was).
      if (at && Math.abs(at.x - mode.start.x) < slop && Math.abs(at.y - mode.start.y) < slop) return none(idle);
      return { mode: idle, effects: [{ type: "connect", id: mode.id, end: mode.end, fixed: mode.fixed, tip: mode.tip }] };
    }

    case "selecting": {
      if (e.type === "move") {
        const next = { ...mode, to: e.at };
        const ids = [...new Set([...mode.base, ...c.within(rectFrom(mode.from, e.at))])];
        return { mode: next, effects: [{ type: "select", ids }] };
      }
      if (e.type === "cancel") return { mode: idle, effects: [{ type: "select", ids: mode.base }] };
      return e.type === "up" ? none(idle) : none(mode);
    }

    case "dragging": {
      if (e.type === "move") {
        const rawX = e.at.x - mode.from.x, rawY = e.at.y - mode.from.y;
        const slop = CLICK_SLOP / c.viewport.zoom;
        const moved = mode.moved || Math.abs(rawX) > slop || Math.abs(rawY) > slop;
        if (!moved) return none(mode);
        const { dx, dy } = c.snap?.move(mode.ids, rawX, rawY) ?? { dx: rawX, dy: rawY };
        const effects: Effect[] = [];
        let { written, writtenAt } = mode;
        if (c.now - writtenAt >= WRITE_EVERY_MS && (dx !== written.x || dy !== written.y)) {
          effects.push({ type: "move", ids: mode.ids, dx: dx - written.x, dy: dy - written.y, final: false });
          written = { x: dx, y: dy };
          writtenAt = c.now;
        }
        effects.push({ type: "live", live: { drag: { ids: mode.ids, dx: dx - written.x, dy: dy - written.y } } });
        return { mode: { ...mode, dx, dy, moved, written, writtenAt }, effects };
      }
      if (e.type === "up") {
        if (!mode.moved) return none(idle);
        return { mode: idle, effects: [{ type: "move", ids: mode.ids, dx: mode.dx - mode.written.x, dy: mode.dy - mode.written.y, final: true }, { type: "live", live: null }] };
      }
      if (e.type === "cancel") {
        const back: Effect[] = mode.written.x || mode.written.y ? [{ type: "move", ids: mode.ids, dx: 0 - mode.written.x, dy: 0 - mode.written.y, final: true }] : [];
        return { mode: idle, effects: [...back, { type: "live", live: null }] };
      }
      return none(mode);
    }

    case "resizing": {
      if (e.type === "move") {
        const rawX = e.at.x - mode.from.x, rawY = e.at.y - mode.from.y;
        const by = c.snap?.resize(mode.id, mode.handle, rawX, rawY) ?? { dx: rawX, dy: rawY };
        const rect = resizeRect(mode.start, mode.handle, by.dx, by.dy);
        if (c.now - mode.writtenAt >= WRITE_EVERY_MS && !same(rect, mode.written)) {
          return { mode: { ...mode, rect, written: rect, writtenAt: c.now }, effects: [{ type: "resize", id: mode.id, rect, final: false }] };
        }
        return none({ ...mode, rect });
      }
      if (e.type === "up") return { mode: idle, effects: same(mode.rect, mode.start) && same(mode.written, mode.start) ? [] : [{ type: "resize", id: mode.id, rect: mode.rect, final: true }] };
      if (e.type === "cancel") return { mode: idle, effects: same(mode.written, mode.start) ? [] : [{ type: "resize", id: mode.id, rect: mode.start, final: true }] };
      return none(mode);
    }
  }
}
