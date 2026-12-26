// What the pointer is doing, as one state machine instead of a handful of flags. `step` is pure: the app turns pointer
// events into inputs (with hit tests already done) and carries out the effects (writes, selection, presence, panning).
import { COLLAB_LIMITS } from "@mini/types";
import { DEFAULT_SIZE, isInkTool, type InkTool, type PlacedKind } from "./kinds";
import { dragGroup, keepGroup, type GroupStart } from "./groupResize";
import type { Rect, ShapeId, Side } from "./model";
import { centreOf, turnTo } from "./turn";

/** `connector` drags a line between shapes, the ink tools draw by hand (ink/useInk.ts), and every other kind drags out a box. */
export type Tool = "select" | PlacedKind | "connector" | InkTool;
export interface Pt { x: number; y: number }
/** World coordinates of the view's top-left corner, and the scale: screen = (world - x, y) * zoom. */
export interface Viewport { x: number; y: number; zoom: number }
export type Handle = "nw" | "n" | "ne" | "e" | "se" | "s" | "sw" | "w";
export const HANDLES: readonly Handle[] = ["nw", "n", "ne", "e", "se", "s", "sw", "w"];
/** A box on the canvas turned by `rot` radians about its own centre, every frame above it counted. Absent or 0: upright. */
export type Turned = Rect & { rot?: number };

/** Where one end of a connector is while it is drawn or dragged: on a shape, or loose at a canvas point. */
/** Where a line's end is: on a shape (`side` when it is pinned to one, ports.ts), or at a point. */
export type Tip = { shape: ShapeId; side?: Side } | { at: Pt };

export type Mode =
  | { kind: "idle" }
  /** `to` is where the pointer is; `square` (Shift held) makes the box as wide as tall when it is let go. */
  | { kind: "drawing"; shape: PlacedKind; from: Pt; to: Pt; square?: boolean }
  /**
   * Dragging one end of a connector: a new one (`id` null; `fixed` is the end the press began on) or an existing one's
   * `end`. `tip` is where the dragged end is now. `square` (Shift held) turns a new connector's loose end onto the
   * nearest eighth of a turn about `start` when it is let go. `at` is where the pointer is now, wherever the tip is.
   */
  | { kind: "connecting"; id: ShapeId | null; end: "from" | "to"; fixed: Tip | null; start: Pt; tip: Tip; square?: boolean; at?: Pt }
  /** A pen, a highlighter or an eraser is on the board: ink/useInk.ts has the stroke, and hears when it is given up. */
  | { kind: "inking" }
  /** A marquee: what was selected before it (shift adds to it), and the corner it started from. */
  | { kind: "selecting"; from: Pt; to: Pt; base: ShapeId[] }
  /**
   * Sliding a line's label along the line. `mid` is where it stood when pressed, so it does not jump to the pointer; `spot` is
   * where it is now (`Connector.labelAt`; undefined for the middle). Nothing is written until it is let go.
   */
  | { kind: "labelling"; id: ShapeId; from: Pt; mid: Pt; spot: number | undefined; moved: boolean }
  /**
   * `written` is the part of the offset already sent as a durable write; the rest travels as live presence. `copy` (Alt
   * held): the shapes stay where they were and a copy is in hand; nothing is written until it is let go (leaveCopy.ts).
   * `straight` (Shift held) keeps the way they go flat or upright. `off` is a selected shape pressed with Shift: let go
   * without moving, it leaves the selection.
   */
  | { kind: "dragging"; ids: ShapeId[]; from: Pt; dx: number; dy: number; moved: boolean; written: Pt; writtenAt: number; copy?: boolean; straight?: boolean; off?: ShapeId }
  /**
   * `start`, `rect` and `written` are the shape's box as drawn on the canvas, each turned by `rot` about its own centre
   * (`Turned`). `keep` (Shift held) keeps the shape's proportions: `rect` is then `free`, the box as dragged, made to
   * match `start`'s. `middle` (Alt held) resizes both ways from the shape's middle, which stays where it is. `at` is where the
   * pointer is. `group`: several shapes resized together by a corner or side of the box round them (groupResize.ts); `id` is then
   * the first of them, and the boxes here are the one round them all.
   */
  | { kind: "resizing"; id: ShapeId; handle: Handle; from: Pt; start: Rect; rot: number; rect: Rect; written: Rect; writtenAt: number; free?: Rect; keep?: boolean; middle?: boolean; at?: Pt; group?: GroupStart }
  /**
   * Turning one shape about its `centre` by a corner (Turn, Labs, turn.ts). `start`, `rot` and `written` are its angle on
   * the canvas: before, now, and as last written. `step` (Shift held) turns it in 15 degree steps; `settled` says the angle
   * was rounded. `at` is where the pointer is.
   */
  | { kind: "turning"; id: ShapeId; centre: Pt; from: Pt; start: number; rot: number; written: number; writtenAt: number; step?: boolean; settled?: boolean; at?: Pt }
  /**
   * Pulling the board along. `tap` is a finger that went down on the empty board: until it moves it may still be a tap
   * (which clears the selection when let go) or, held still for `TOUCH_HOLD_MS` first, the start of a marquee.
   */
  | { kind: "panning"; from: Pt; start: Viewport; tap?: { at: Pt; since: number; moved: boolean } }
  | { kind: "editingText"; id: ShapeId };

export type Input =
  /**
   * `over` is the box shape under the pointer that a connector's end can attach to, and `side` the side of it the
   * pointer aims at (ports.ts), if any; `end` is the end of the one selected connector that was pressed.
   */
  /** `finger`: the press is a touch, where one finger on the empty board pulls it along instead of drawing a marquee. */
  | { type: "down"; at: Pt; screen: Pt; hit: ShapeId | null; handle: Handle | null; shift: boolean; pan: boolean; over?: ShapeId | null; side?: Side | null; end?: "from" | "to" | null; finger?: boolean; turn?: boolean; /** The line whose label was pressed, and where that label stands. */ label?: { id: ShapeId; mid: Pt } }
  /** `shift` is whether Shift is held, when the move says; a press or let go of Shift alone comes as a move where the pointer is. */
  /** `alt` is the same for Alt. */
  | { type: "move"; at: Pt; screen: Pt; over?: ShapeId | null; side?: Side | null; shift?: boolean; alt?: boolean }
  | { type: "up"; release?: { at: Pt; over: ShapeId | null; side?: Side | null } }
  | { type: "cancel" }
  | { type: "edit"; id: ShapeId }
  | { type: "editDone" };

export type Live = { drag: { ids: ShapeId[]; dx: number; dy: number } };
export type Effect =
  | { type: "select"; ids: ShapeId[] }
  | { type: "create"; kind: PlacedKind; rect: Rect }
  /** Make a connector from `fixed` to `tip` (`id` null), or put the `end` of connector `id` at `tip`. */
  | { type: "connect"; id: ShapeId | null; end: "from" | "to"; fixed: Tip | null; tip: Tip }
  /** Move the shapes this much further than what was written before. `final` closes the gesture (drop into frames, one undo step). */
  | { type: "move"; ids: ShapeId[]; dx: number; dy: number; final: boolean }
  /** Put a copy of the shapes this far from them, and leave them where they are; no distance puts none, and only ends the gesture. */
  | { type: "copy"; ids: ShapeId[]; dx: number; dy: number }
  | { type: "resize"; id: ShapeId; rect: Rect; final: boolean; group?: GroupStart }
  /** Put the label of a line where it was slid to; undefined for the middle. */
  | { type: "label"; id: ShapeId; at: number | undefined }
  /** Turn the shape to `rot`, its angle on the canvas. `final` closes the gesture (one undo step). */
  | { type: "turn"; id: ShapeId; rot: number; final: boolean }
  | { type: "live"; live: Live | null }
  | { type: "pan"; viewport: Viewport };

export interface Ctx {
  tool: Tool;
  selection: readonly ShapeId[];
  viewport: Viewport;
  now: number;
  readOnly: boolean;
  /** The shape's box as drawn on the canvas (spatial.ts `Layout.turned`): what a resize starts from. */
  rectOf(id: ShapeId): Turned | undefined;
  within(r: Rect): ShapeId[];
  /** Where a label put at a canvas point stands on line `id` (connector.ts `labelSpot`). */
  labelSpot?(id: ShapeId, p: Pt): number | undefined;
  /** What resizing the selected shapes together starts from (groupResize.ts); null when they cannot be. */
  group?(ids: readonly ShapeId[]): GroupStart | null;
  /** Snapping (snap.ts): each takes the pointer's offset since the gesture began and returns the one to use. */
  snap?: {
    /** `copy`: a copy is in hand, and the shapes themselves stay as something to line it up with. `along`: only that way may give. */
    move(ids: readonly ShapeId[], dx: number, dy: number, copy?: boolean, along?: "x" | "y"): { dx: number; dy: number };
    /** `group`: the box round several shapes is what is resized. `free`: the size dragged out is the one it gets, neither Shift nor Alt held. */
    resize(id: ShapeId, handle: Handle, dx: number, dy: number, group?: GroupStart, free?: boolean): { dx: number; dy: number };
  };
}

/** Durable writes during a long drag or resize: at most this often (design: "Live drags flood the numbered feed"). */
export const WRITE_EVERY_MS = 250;
/** Screen pixels a press may wander and still be a click. */
export const CLICK_SLOP = 3;
/** A finger held this long on the empty board before it moves draws a marquee, as a mouse drag does, instead of pulling the board. */
export const TOUCH_HOLD_MS = 500;
export { DEFAULT_SIZE };

const idle: Mode = { kind: "idle" };
const none = (mode: Mode) => ({ mode, effects: [] as Effect[] });

export function rectFrom(a: Pt, b: Pt): Rect {
  return { x: Math.min(a.x, b.x), y: Math.min(a.y, b.y), w: Math.abs(b.x - a.x), h: Math.abs(b.y - a.y) };
}

/** Where `to` goes for a box from `from` held square: the longer side kept on both, still the way the pointer went. */
export function squareTo(from: Pt, to: Pt): Pt {
  const dx = to.x - from.x, dy = to.y - from.y, side = Math.max(Math.abs(dx), Math.abs(dy));
  return { x: from.x + (dx < 0 ? -side : side), y: from.y + (dy < 0 ? -side : side) };
}

/** `to` turned about `from` onto the nearest eighth of a turn (flat, upright or at 45 degrees), as far from `from` as before. */
export function angleTo(from: Pt, to: Pt): Pt {
  const dx = to.x - from.x, dy = to.y - from.y, len = Math.hypot(dx, dy);
  if (!len) return to;
  const eighth = Math.round(Math.atan2(dy, dx) / (Math.PI / 4)), a = eighth * (Math.PI / 4);
  // Flat and upright come out exact, not a hair off from rounding.
  const c = eighth % 2 === 0 ? Math.round(Math.cos(a)) : Math.cos(a), n = eighth % 2 === 0 ? Math.round(Math.sin(a)) : Math.sin(a);
  return { x: from.x + len * c, y: from.y + len * n };
}

/** Where a box being drawn ends when let go: held square or not. */
export const drawnTo = (m: { from: Pt; to: Pt; square?: boolean }): Pt => (m.square ? squareTo(m.from, m.to) : m.to);

/** Drag one handle of `r` by (dx, dy); dragging past the opposite edge flips the box instead of going negative. */
export function resizeRect(r: Rect, h: Handle, dx: number, dy: number): Rect {
  let x0 = r.x, y0 = r.y, x1 = r.x + r.w, y1 = r.y + r.h;
  if (h.includes("w")) x0 += dx;
  if (h.includes("e")) x1 += dx;
  if (h.includes("n")) y0 += dy;
  if (h.includes("s")) y1 += dy;
  return rectFrom({ x: x0, y: y0 }, { x: x1, y: y1 });
}

/** One side of a box `size` long, dragged out to `from`..`from + len` by a handle: whole units, at least one, with the side the handle does not hold kept where it was. */
function wholeSide(from: number, len: number, size: number, near: boolean, far: boolean): { from: number; len: number } {
  if (!near && !far) return { from, len };
  const whole = Math.max(1, Math.round(len)), fixed = near ? size : 0;
  // The fixed side is the far end of what was dragged out, unless the handle crossed it (the box flipped).
  const before = near ? from + len <= size + 1e-9 : from < -1e-9;
  return { from: before ? fixed - whole : fixed, len: whole };
}

/**
 * Drag one handle of a box turned by `rot` about its centre. The pointer's offset (dx, dy) is read along the box's own
 * sides, so the handle's side or corner follows the pointer and the opposite one stays where it is on the canvas. The
 * size comes out in whole units, never under one: rounded here rather than when written, so the fixed side does not
 * drift. An upright box is `resizeRect`, unchanged.
 */
export function resizeTurned(r: Rect, rot: number, h: Handle, dx: number, dy: number): Rect {
  if (!rot) return resizeRect(r, h, dx, dy);
  const c = Math.cos(rot), n = Math.sin(rot);
  // The box dragged out, measured from the shape's own top-left corner along its own sides.
  const own = resizeRect({ x: 0, y: 0, w: r.w, h: r.h }, h, c * dx + n * dy, c * dy - n * dx);
  const across = wholeSide(own.x, own.w, r.w, h.includes("w"), h.includes("e")), down = wholeSide(own.y, own.h, r.h, h.includes("n"), h.includes("s"));
  // The turn is about the centre, so the new box sits around where its centre lands.
  const ox = across.from + across.len / 2 - r.w / 2, oy = down.from + down.len / 2 - r.h / 2;
  return { x: r.x + r.w / 2 + c * ox - n * oy - across.len / 2, y: r.y + r.h / 2 + n * ox + c * oy - down.len / 2, w: across.len, h: down.len };
}

/** `resizeTurned` with the middle of the box held: the side or corner across from the handle goes as far the other way. */
export function resizeMiddle(r: Rect, rot: number, h: Handle, dx: number, dy: number): Rect {
  const c = Math.cos(rot), n = Math.sin(rot), ox = c * dx + n * dy, oy = c * dy - n * dx;
  const side = (size: number, by: number, near: boolean, far: boolean) => (near || far ? Math.max(1, Math.round(Math.abs(size + (near ? -2 : 2) * by))) : size);
  return around(r, side(r.w, ox, h.includes("w"), h.includes("e")), side(r.h, oy, h.includes("n"), h.includes("s")));
}
/** A `w` by `h` box about the middle of `r`. */
const around = (r: Rect, w: number, h: number): Rect => ({ x: r.x + (r.w - w) / 2, y: r.y + (r.h - h) / 2, w, h });

/** One side of a kept-proportion box: where it starts, given the side the handle does not hold. */
function keptSide(start: number, size: number, was: { from: number; len: number }, len: number, near: boolean, far: boolean): number {
  // A side the handle does not pull on grows about its middle.
  if (!near && !far) return start + size / 2 - len / 2;
  const fixed = near ? start + size : start;
  // The box flipped past the fixed side when what was dragged lies on the other side of it.
  const before = near ? was.from + was.len <= fixed + 1e-6 : was.from < fixed - 1e-6;
  return before ? fixed - len : fixed;
}

/**
 * `rect`, a box dragged out of `start` by `h` (as `resizeTurned` gives it, turned by `rot` about its centre), made to
 * keep `start`'s proportions: a corner follows whichever way the pointer went further, a side takes the other side
 * along about its middle. The side or corner across from the handle stays where it is on the canvas, or, with `middle`
 * (`resizeMiddle`), the shape's middle does.
 */
export function keepAspect(start: Rect, rot: number, h: Handle, rect: Rect, middle = false): Rect {
  if (!(start.w > 0 && start.h > 0)) return rect;
  const ratio = start.w / start.h, sides = h.length === 2;
  let w = rect.w, ht = rect.h;
  if (sides ? rect.w / start.w >= rect.h / start.h : h === "e" || h === "w") ht = w / ratio; else w = ht * ratio;
  if (rot || middle) { w = Math.max(1, Math.round(w)); ht = Math.max(1, Math.round(ht)); }
  if (middle) return around(start, w, ht);
  const c = Math.cos(rot), n = Math.sin(rot), sx = start.x + start.w / 2, sy = start.y + start.h / 2;
  // In the shape's own frame, from its centre as it started.
  const dx = rect.x + rect.w / 2 - sx, dy = rect.y + rect.h / 2 - sy, ox = c * dx + n * dy, oy = c * dy - n * dx;
  const x0 = -start.w / 2, y0 = -start.h / 2;
  const nx = keptSide(x0, start.w, { from: ox - rect.w / 2, len: rect.w }, w, h.includes("w"), h.includes("e"));
  const ny = keptSide(y0, start.h, { from: oy - rect.h / 2, len: rect.h }, ht, h.includes("n"), h.includes("s"));
  const cx = nx + w / 2, cy = ny + ht / 2;
  return { x: sx + c * cx - n * cy - w / 2, y: sy + n * cx + c * cy - ht / 2, w, h: ht };
}

/** The box in hand with the proportions it started with: one shape's (`keepAspect`), or the box round several (groupResize.ts). */
export const keptBox = (m: Pick<Extract<Mode, { kind: "resizing" }>, "start" | "rot" | "handle" | "middle" | "group"> & { free: Rect }): Rect =>
  m.group ? keepGroup(m.group, m.handle, m.free, m.middle) : keepAspect(m.start, m.rot, m.handle, m.free, m.middle);

/** The way each handle pulls on an upright box: eighths of a turn clockwise from east, as the canvas turns (y runs down). */
const HANDLE_EIGHTH: Record<Handle, number> = { e: 0, se: 1, s: 2, sw: 3, w: 4, nw: 5, n: 6, ne: 7 };
const RESIZE_CURSORS = ["ew-resize", "nwse-resize", "ns-resize", "nesw-resize"] as const;
/**
 * The cursor for a handle of a shape turned by `rot`. The standard cursors point four ways (each also means its
 * opposite), so the one nearest the way the handle pulls is used: right for turns of an eighth, at most a sixteenth off between.
 */
export function handleCursor(h: Handle, rot = 0): (typeof RESIZE_CURSORS)[number] {
  const eighth = HANDLE_EIGHTH[h] + Math.round(rot / (Math.PI / 4));
  return RESIZE_CURSORS[((eighth % 4) + 4) % 4] ?? "ew-resize";
}

const same = (a: Rect, b: Rect) => a.x === b.x && a.y === b.y && a.w === b.w && a.h === b.h;
const tipAt = (at: Pt, over: ShapeId | null | undefined, side?: Side | null): Tip => (over ? { shape: over, ...(side ? { side } : {}) } : { at });

function down(e: Extract<Input, { type: "down" }>, c: Ctx): { mode: Mode; effects: Effect[] } {
  if (e.pan) return none({ kind: "panning", from: e.screen, start: c.viewport });
  // Drawing by hand begins in ink/useInk.ts, never here.
  if (isInkTool(c.tool) && !c.readOnly) return none(idle);
  const square = e.shift ? { square: true } : {};
  if (c.tool === "connector" && !c.readOnly) return none({ kind: "connecting", id: null, end: "to", fixed: tipAt(e.at, e.over, e.side), start: e.at, tip: { at: e.at }, ...square });
  if (c.tool !== "select" && c.tool !== "connector" && !isInkTool(c.tool) && !c.readOnly) return none({ kind: "drawing", shape: c.tool, from: e.at, to: e.at, ...square });
  const only = c.selection.length === 1 ? c.selection[0] : undefined;
  if (e.end && only !== undefined && !c.readOnly) return none({ kind: "connecting", id: only, end: e.end, fixed: null, start: e.at, tip: { at: e.at } });
  // A press in a corner's turning zone (Turn, Labs): the pointer layer only says so when the switch is on.
  const one = c.selection.length === 1 ? c.selection[0] : undefined;
  if (e.turn && !e.handle && one !== undefined && !c.readOnly) {
    const id = one, box = c.rectOf(id);
    if (box) {
      const rot = box.rot ?? 0;
      return none({ kind: "turning", id, centre: centreOf(box), from: e.at, start: rot, rot, written: rot, writtenAt: c.now });
    }
  }
  if (e.handle && c.selection.length === 1 && !c.readOnly) {
    const id = c.selection[0], box = c.rectOf(id);
    if (box) {
      const start: Rect = { x: box.x, y: box.y, w: box.w, h: box.h };
      return none({ kind: "resizing", id, handle: e.handle, from: e.at, start, rot: box.rot ?? 0, rect: start, written: start, writtenAt: c.now });
    }
  }
  if (e.handle && c.selection.length > 1 && !c.readOnly) {
    const group = c.group?.(c.selection), id = c.selection[0];
    if (group && id !== undefined) return none({ kind: "resizing", id, handle: e.handle, from: e.at, start: group.box, rot: 0, rect: group.box, written: group.box, writtenAt: c.now, group });
  }
  // A finger on the empty board pulls it along (a phone has no scroll wheel or Space); a tap still clears the selection.
  if (!e.hit && e.finger) return none({ kind: "panning", from: e.screen, start: c.viewport, tap: { at: e.at, since: c.now, moved: false } });
  if (!e.hit) return { mode: { kind: "selecting", from: e.at, to: e.at, base: e.shift ? [...c.selection] : [] }, effects: e.shift ? [] : [{ type: "select", ids: [] }] };
  const had = c.selection.includes(e.hit);
  // A press on a line's label takes hold of the label; with more selected, or with Shift, it is a press on the line like any other.
  if (e.label && e.label.id === e.hit && !e.shift && !c.readOnly && (!had || c.selection.length === 1)) {
    return { mode: { kind: "labelling", id: e.hit, from: e.at, mid: e.label.mid, spot: undefined, moved: false }, effects: had ? [] : [{ type: "select", ids: [e.hit] }] };
  }
  const ids = e.shift ? (had ? c.selection.filter((x) => x !== e.hit) : [...c.selection, e.hit]) : had ? [...c.selection] : [e.hit];
  const effects: Effect[] = e.shift || !had ? [{ type: "select", ids }] : [];
  if (c.readOnly) return { mode: idle, effects };
  const drag = { kind: "dragging" as const, from: e.at, dx: 0, dy: 0, moved: false, written: { x: 0, y: 0 }, writtenAt: c.now, ...(e.shift ? { straight: true } : {}) };
  // Shift on a shape already selected: a click takes it out of the selection, a drag moves them all in a straight line.
  if (e.shift && had) return none({ ...drag, ids: [...c.selection], off: e.hit });
  return { mode: { ...drag, ids }, effects };
}

export function step(mode: Mode, e: Input, c: Ctx): { mode: Mode; effects: Effect[] } {
  if (e.type === "edit") return none({ kind: "editingText", id: e.id });
  switch (mode.kind) {
    case "idle":
      return e.type === "down" ? down(e, c) : none(mode);

    case "editingText":
      if (e.type === "editDone" || e.type === "cancel") return none(idle);
      return e.type === "down" ? down(e, c) : none(mode);

    case "panning": {
      const tap = mode.tap;
      if (e.type === "move") {
        let next: Mode = mode;
        if (tap && !tap.moved) {
          // A finger that has not gone past a tap yet: held still long enough first, it draws a marquee from where it went down.
          if (Math.max(Math.abs(e.screen.x - mode.from.x), Math.abs(e.screen.y - mode.from.y)) <= CLICK_SLOP) return none(mode);
          if (c.now - tap.since >= TOUCH_HOLD_MS) {
            const ids = c.within(rectFrom(tap.at, e.at));
            return { mode: { kind: "selecting", from: tap.at, to: e.at, base: [] }, effects: [{ type: "select", ids }] };
          }
          next = { ...mode, tap: { ...tap, moved: true } };
        }
        const z = mode.start.zoom;
        return { mode: next, effects: [{ type: "pan", viewport: { zoom: z, x: mode.start.x - (e.screen.x - mode.from.x) / z, y: mode.start.y - (e.screen.y - mode.from.y) / z } }] };
      }
      if (e.type === "up" && tap && !tap.moved && c.selection.length) return { mode: idle, effects: [{ type: "select", ids: [] }] };
      return e.type === "up" || e.type === "cancel" ? none(idle) : none(mode);
    }

    case "inking":
      return e.type === "up" || e.type === "cancel" ? none(idle) : none(mode);

    case "drawing": {
      if (e.type === "move") return none({ ...mode, to: e.at, ...(e.shift !== undefined ? { square: e.shift } : {}) });
      if (e.type === "cancel") return none(idle);
      if (e.type !== "up") return none(mode);
      const slop = CLICK_SLOP / c.viewport.zoom;
      let rect = rectFrom(mode.from, drawnTo(mode));
      if (rect.w < slop && rect.h < slop) rect = { x: mode.from.x, y: mode.from.y, ...DEFAULT_SIZE[mode.shape] };
      return { mode: idle, effects: [{ type: "create", kind: mode.shape, rect }] };
    }

    case "connecting": {
      if (e.type === "move") return none({ ...mode, at: e.at, tip: tipAt(e.at, e.over, e.side), ...(e.shift !== undefined && mode.id === null ? { square: e.shift } : {}) });
      if (e.type === "cancel") return none(idle);
      if (e.type !== "up") return none(mode);
      // Pointerup can be newer than the last move, including which box was actually under the pointer.
      const raw = e.release ? tipAt(e.release.at, e.release.over, e.release.side) : mode.tip;
      // Held with Shift, a new connector's loose end lies flat, upright or at 45 degrees from where it started.
      const tip: Tip = mode.square && mode.id === null && "at" in raw ? { at: angleTo(mode.start, raw.at) } : raw;
      // Released on the shape it started from: a shape is not joined to itself, nor to a point inside itself.
      if (mode.fixed && "shape" in mode.fixed && "shape" in tip && mode.fixed.shape === tip.shape) return none(idle);
      const slop = CLICK_SLOP / c.viewport.zoom, at = e.release?.at ?? ("at" in tip ? tip.at : null);
      // A press that did not go anywhere is not a connector (and leaves a pressed end where it was).
      if (at && Math.abs(at.x - mode.start.x) < slop && Math.abs(at.y - mode.start.y) < slop) return none(idle);
      return { mode: idle, effects: [{ type: "connect", id: mode.id, end: mode.end, fixed: mode.fixed, tip }] };
    }

    case "selecting": {
      if (e.type === "move") {
        const next = { ...mode, to: e.at };
        const ids = [...new Set([...mode.base, ...c.within(rectFrom(mode.from, e.at))])];
        const same = ids.length === c.selection.length && ids.every((id, i) => id === c.selection[i]);
        return same ? none(next) : { mode: next, effects: [{ type: "select", ids }] };
      }
      if (e.type === "cancel") return { mode: idle, effects: [{ type: "select", ids: mode.base }] };
      return e.type === "up" ? none(idle) : none(mode);
    }

    case "labelling": {
      if (e.type === "move") {
        const dx = e.at.x - mode.from.x, dy = e.at.y - mode.from.y;
        if (!mode.moved && Math.hypot(dx, dy) <= CLICK_SLOP / c.viewport.zoom) return none(mode);
        return none({ ...mode, moved: true, spot: c.labelSpot?.(mode.id, { x: mode.mid.x + dx, y: mode.mid.y + dy }) });
      }
      if (e.type === "up") return { mode: idle, effects: mode.moved ? [{ type: "label", id: mode.id, at: mode.spot }] : [] };
      return e.type === "cancel" ? none(idle) : none(mode);
    }

    case "dragging": {
      if (e.type === "move") {
        const rawX = e.at.x - mode.from.x, rawY = e.at.y - mode.from.y;
        const slop = CLICK_SLOP / c.viewport.zoom;
        const copy = e.alt ?? !!mode.copy;
        const moved = mode.moved || Math.abs(rawX) > slop || Math.abs(rawY) > slop;
        if (!moved) return none(mode);
        const straight = e.shift ?? !!mode.straight;
        const along = straight ? (Math.abs(rawX) >= Math.abs(rawY) ? "x" as const : "y" as const) : undefined;
        const goX = along === "y" ? 0 : rawX, goY = along === "x" ? 0 : rawY;
        const { dx, dy } = c.snap?.move(mode.ids, goX, goY, copy, along) ?? { dx: goX, dy: goY };
        const effects: Effect[] = [];
        if (copy) {
          // Alt pressed part way: the shapes go back to where the drag found them, here and for everyone else.
          if (!mode.copy) {
            if (mode.written.x || mode.written.y) effects.push({ type: "move", ids: mode.ids, dx: 0 - mode.written.x, dy: 0 - mode.written.y, final: false });
            effects.push({ type: "live", live: null });
          }
          return { mode: { ...mode, dx, dy, moved, copy, written: { x: 0, y: 0 }, writtenAt: c.now, ...(straight || mode.straight ? { straight } : {}) }, effects };
        }
        let { written, writtenAt } = mode;
        // Each SDK batch can trigger a refetch per peer. Space out large drags, but checkpoint at least
        // once a second while moving because the full selection may not fit in live presence.
        const batches = Math.ceil(mode.ids.length / COLLAB_LIMITS.opsPerRequest);
        const interval = Math.min(1000, WRITE_EVERY_MS * batches);
        if (c.now - writtenAt >= interval && (dx !== written.x || dy !== written.y)) {
          effects.push({ type: "move", ids: mode.ids, dx: dx - written.x, dy: dy - written.y, final: false });
          written = { x: dx, y: dy };
          writtenAt = c.now;
        }
        effects.push({ type: "live", live: { drag: { ids: mode.ids, dx: dx - written.x, dy: dy - written.y } } });
        return { mode: { ...mode, dx, dy, moved, written, writtenAt, ...(mode.copy ? { copy } : {}), ...(straight || mode.straight ? { straight } : {}) }, effects };
      }
      if (e.type === "up") {
        if (!mode.moved) return mode.off ? { mode: idle, effects: [{ type: "select", ids: c.selection.filter((x) => x !== mode.off) }] } : none(idle);
        if (mode.copy) return { mode: idle, effects: [{ type: "copy", ids: mode.ids, dx: mode.dx, dy: mode.dy }] };
        return { mode: idle, effects: [{ type: "move", ids: mode.ids, dx: mode.dx - mode.written.x, dy: mode.dy - mode.written.y, final: true }, { type: "live", live: null }] };
      }
      if (e.type === "cancel" && mode.copy) return { mode: idle, effects: [{ type: "copy", ids: mode.ids, dx: 0, dy: 0 }] };
      if (e.type === "cancel") {
        const back: Effect[] = mode.written.x || mode.written.y ? [{ type: "move", ids: mode.ids, dx: 0 - mode.written.x, dy: 0 - mode.written.y, final: true }] : [];
        return { mode: idle, effects: [...back, { type: "live", live: null }] };
      }
      return none(mode);
    }

    case "turning": {
      if (e.type === "move") {
        const step = e.shift ?? !!mode.step, turned = turnTo(mode.centre, mode.from, e.at, mode.start, step);
        const next: Mode = { ...mode, rot: turned.rot, settled: turned.settled, step, at: e.at };
        if (c.now - mode.writtenAt >= WRITE_EVERY_MS && turned.rot !== mode.written) {
          return { mode: { ...next, written: turned.rot, writtenAt: c.now }, effects: [{ type: "turn", id: mode.id, rot: turned.rot, final: false }] };
        }
        return none(next);
      }
      if (e.type === "up") return { mode: idle, effects: mode.rot === mode.start && mode.written === mode.start ? [] : [{ type: "turn", id: mode.id, rot: mode.rot, final: true }] };
      if (e.type === "cancel") return { mode: idle, effects: mode.written === mode.start ? [] : [{ type: "turn", id: mode.id, rot: mode.start, final: true }] };
      return none(mode);
    }

    case "resizing": {
      const group = mode.group ? { group: mode.group } : {};
      // As for a drag: many shapes at once are written less often.
      const everyMs = Math.min(1000, WRITE_EVERY_MS * Math.ceil((mode.group?.boxes.length ?? 1) / COLLAB_LIMITS.opsPerRequest));
      if (e.type === "move") {
        const rawX = e.at.x - mode.from.x, rawY = e.at.y - mode.from.y;
        const keep = e.shift ?? !!mode.keep, middle = e.alt ?? !!mode.middle;
        const by = c.snap?.resize(mode.id, mode.handle, rawX, rawY, mode.group, !keep && !middle) ?? { dx: rawX, dy: rawY };
        const free = mode.group ? dragGroup(mode.group, mode.handle, by.dx, by.dy, middle) : (middle ? resizeMiddle : resizeTurned)(mode.start, mode.rot, mode.handle, by.dx, by.dy);
        const rect = keep || mode.group?.keep ? keptBox({ ...mode, free, middle }) : free, next = { ...mode, rect, free, keep, middle, at: e.at };
        if (c.now - mode.writtenAt >= everyMs && !same(rect, mode.written)) {
          return { mode: { ...next, written: rect, writtenAt: c.now }, effects: [{ type: "resize", id: mode.id, ...group, rect, final: false }] };
        }
        return none(next);
      }
      if (e.type === "up") return { mode: idle, effects: same(mode.rect, mode.start) && same(mode.written, mode.start) ? [] : [{ type: "resize", id: mode.id, ...group, rect: mode.rect, final: true }] };
      if (e.type === "cancel") return { mode: idle, effects: same(mode.written, mode.start) ? [] : [{ type: "resize", id: mode.id, ...group, rect: mode.start, final: true }] };
      return none(mode);
    }
  }
}
