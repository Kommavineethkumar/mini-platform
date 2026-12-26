// Draw on the pages: from a place on screen to a place on the page and back. A mark is kept in points from the left and top of the
// page as the PDF means it to be seen, so the zoom and the turn a person gives it on screen never touch it. Pure.
import type { Rotation } from "../core";

export interface Sheet { width: number; height: number }
export interface At { x: number; y: number }

/** The page without the person's turn, in points, from its box as drawn now. */
export function sheetOf(box: { w: number; h: number; scale: number }, rotation: Rotation): Sheet {
  const w = box.w / box.scale, h = box.h / box.scale;
  return rotation === 90 || rotation === 270 ? { width: h, height: w } : { width: w, height: h };
}
/** A place on the page from where it is in the page's box on screen, both 0 to 1 across and down. */
export function toSheet(u: number, v: number, rotation: Rotation, sheet: Sheet): At {
  const [x, y] = rotation === 90 ? [v, 1 - u] : rotation === 180 ? [1 - u, 1 - v] : rotation === 270 ? [1 - v, u] : [u, v];
  return { x: x * sheet.width, y: y * sheet.height };
}
/** And back: where a place on the page is in its box on screen. */
export function toBox({ x, y }: At, rotation: Rotation, sheet: Sheet): { u: number; v: number } {
  const a = x / sheet.width, b = y / sheet.height;
  const [u, v] = rotation === 90 ? [1 - b, a] : rotation === 180 ? [1 - a, 1 - b] : rotation === 270 ? [b, 1 - a] : [a, b];
  return { u, v };
}
/** A step on screen as a step on the page: an arrow key goes the way the person sees it. */
export function toSheetStep(dx: number, dy: number, rotation: Rotation): At {
  const [x, y] = rotation === 90 ? [dy, -dx] : rotation === 180 ? [-dx, -dy] : rotation === 270 ? [-dy, dx] : [dx, dy];
  return { x: x + 0, y: y + 0 }; // never -0
}
/** What lays an unturned sheet of this many px over the page as it is turned. The sheet turns about its own upper left corner. */
export function turnOf(rotation: Rotation, w: number, h: number): string | undefined {
  return rotation === 90 ? `translate(${h}px, 0) rotate(90deg)` : rotation === 180 ? `translate(${w}px, ${h}px) rotate(180deg)` : rotation === 270 ? `translate(0, ${w}px) rotate(270deg)` : undefined;
}
