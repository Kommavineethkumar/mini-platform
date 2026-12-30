// Sprout (Labs, `labsSprout`, off by default): one selected shape shows a small round "+" just outside each side.
// Hovering one shows, faintly, the shape that would grow there and the line to it; a click adds it, joined by an
// arrow, and selects it, so a flow can be drawn one click at a time and then typed into. It is the board's own
// quick-add (Alt or Option with an arrow key, `quickAddOps`) made visible to the pointer: the same new shape, in the
// same place, one undo step.
import { quickAddOps, type Dir } from "./connectorOps";
import { isBox, type BoxShape, type Rect, type ShapeId } from "./model";
import type { Layout } from "./spatial";
import { localMatrix, multiply, type Mat, type Pt } from "./transform";

/** The Canvas app's own Labs switch (manifest setting `labsSprout`): only an explicit `true` turns it on. */
export const sproutLab = (settings: unknown): boolean =>
  !!settings && typeof settings === "object" && (settings as Record<string, unknown>).labsSprout === true;

/** In screen pixels: how far outside the shape's side a "+" sits (beyond its resize handle), its radius, and its reach. */
export const SPROUT_OFFSET = 26;
export const SPROUT_R = 9;
export const SPROUT_HIT = 13;
/** How much a bar beside the selection leaves for the buttons, on top of its own gap. */
export const SPROUT_ROOM = 30;
/** Zoomed out further than this, the shape is too small for four buttons round it: none are shown. */
export const SPROUT_MIN_ZOOM = 0.3;

export const SPROUT_DIRS: readonly Dir[] = ["up", "right", "down", "left"];

/** One "+" button: which way it grows, and where it sits, in canvas coordinates. */
export interface SproutButton { dir: Dir; at: Pt }

/** The shape a press on a "+" would grow from: the one selected box shape, not a frame. */
export function sproutFrom(layout: Layout, selection: readonly ShapeId[]): ShapeId | null {
  if (selection.length !== 1) return null;
  const id = selection[0];
  const s = id === undefined ? undefined : layout.doc.get(id);
  return id !== undefined && isBox(s) && s.kind !== "frame" && s.kind !== "drawing" ? id : null;
}

/** The four buttons round `box` (the shape's box on the canvas) at `zoom`. */
export function sproutButtons(box: Rect, zoom: number): SproutButton[] {
  const k = SPROUT_OFFSET / zoom, mx = box.x + box.w / 2, my = box.y + box.h / 2;
  return [
    { dir: "up", at: { x: mx, y: box.y - k } },
    { dir: "right", at: { x: box.x + box.w + k, y: my } },
    { dir: "down", at: { x: mx, y: box.y + box.h + k } },
    { dir: "left", at: { x: box.x - k, y: my } },
  ];
}

/** The button under canvas point `at`, if any. */
export function sproutAt(buttons: readonly SproutButton[], at: Pt, zoom: number, slop = SPROUT_HIT): Dir | null {
  const r = slop / zoom;
  for (const b of buttons) if (Math.hypot(at.x - b.at.x, at.y - b.at.y) <= r) return b.dir;
  return null;
}

/** The buttons for the current selection, or none when it cannot sprout or the board is zoomed too far out. */
export function sproutFor(layout: Layout, selection: readonly ShapeId[], zoom: number): { from: ShapeId; buttons: SproutButton[] } | null {
  if (!(zoom >= SPROUT_MIN_ZOOM)) return null;
  const from = sproutFrom(layout, selection);
  const box = from ? layout.bounds(from) : undefined;
  return from && box ? { from, buttons: sproutButtons(box, zoom) } : null;
}

/** What growing `dir` from `from` would add, to show faintly: the new shape placed on the canvas by `m`. */
export interface SproutGhost { shape: BoxShape; m: Mat }

const GHOST_IDS = { shape: "sprout:ghost" as ShapeId, line: "sprout:line" as ShapeId };

/** The ghost of the shape a press would add, worked out by the same quick-add the press runs, or null. */
export function sproutGhost(layout: Layout, from: ShapeId, dir: Dir): SproutGhost | null {
  const ops = quickAddOps(layout, from, dir, GHOST_IDS);
  const made = ops?.find((o) => o.op === "create" && o.id === GHOST_IDS.shape);
  const shape = made && made.op === "create" ? made.shape : undefined;
  if (!isBox(shape)) return null;
  return { shape, m: multiply(layout.space(shape.parent.id), localMatrix(shape)) };
}
