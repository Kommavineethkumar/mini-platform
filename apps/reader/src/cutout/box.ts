// "Cut out a figure" (Labs, `labsCutOut`): the arithmetic of the cut line. A box is a part of a page, 0 to 1 from its left and
// top, with the PDF's own turn applied and the person's not, so a box stays on its figure when the page is turned or zoomed.
// Pure: numbers in, numbers out.
import { turnBox, type TableBox } from "../labs/tables";

export type Box = TableBox;
export interface Size { w: number; h: number }
/** Which edges of the box a handle holds: -1 the left or top one, 1 the right or bottom one, 0 neither. */
export interface Grip { x: -1 | 0 | 1; y: -1 | 0 | 1 }

/** The least a cut may measure, in px as drawn: smaller is a slip of the hand. */
export const LEAST = 12;
const clamp = (v: number, a: number, b: number) => Math.min(b, Math.max(a, v));

/** A box as the page is drawn now, turned by the person, and back. */
export const drawn = (box: Box, turn: number): Box => turnBox(box, turn);
export const undrawn = (box: Box, turn: number): Box => turnBox(box, 360 - (((turn % 360) + 360) % 360));

/** The box between two points, wherever they are, kept on the page. */
export function between(a: { x: number; y: number }, b: { x: number; y: number }): Box {
  const x0 = clamp(Math.min(a.x, b.x), 0, 1), y0 = clamp(Math.min(a.y, b.y), 0, 1);
  return { x: x0, y: y0, w: clamp(Math.max(a.x, b.x), 0, 1) - x0, h: clamp(Math.max(a.y, b.y), 0, 1) - y0 };
}
/** Whether a box is large enough to be meant, on a page drawn at `page` px. */
export const meant = (box: Box, page: Size): boolean => box.w * page.w >= LEAST && box.h * page.h >= LEAST;

/** The whole box moved, up to the edge of the page and no further. */
export const moved = (box: Box, dx: number, dy: number): Box => ({ ...box, x: clamp(box.x + dx, 0, 1 - box.w), y: clamp(box.y + dy, 0, 1 - box.h) });

/** One edge or corner moved. The other side stays where it is, and an edge stops short of it by `least`. */
export function pulled(box: Box, grip: Grip, dx: number, dy: number, least: Size): Box {
  const side = (at: number, size: number, g: -1 | 0 | 1, by: number, min: number): [number, number] => {
    if (g === 0) return [at, size];
    const end = at + size;
    if (g > 0) return [at, clamp(end + by, Math.min(1, at + min), 1) - at];
    const from = clamp(at + by, 0, Math.max(0, end - min));
    return [from, end - from];
  };
  const [x, w] = side(box.x, box.w, grip.x, dx, least.w), [y, h] = side(box.y, box.h, grip.y, dy, least.h);
  return { x, y, w, h };
}

/** A box in the middle of what shows of a page, for a cut line that is placed without a pointer. `seen`: that part of the page. */
export const middle = (seen: Box): Box => ({ x: seen.x + seen.w / 5, y: seen.y + seen.h / 4, w: (seen.w * 3) / 5, h: seen.h / 2 });

/** How much of the smaller of two boxes lies in the other. */
export function shared(a: Box, b: Box): number {
  const w = Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x), h = Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y), least = Math.min(a.w * a.h, b.w * b.h);
  return w > 0 && h > 0 && least > 0 ? (w * h) / least : 0;
}

// ---------------------------------------------------------------- the picture

/** How large a cut is drawn: three times the page's own size, so that small print stays sharp on a good screen, and no side
 *  longer than this. */
export const SCALE = 3, LONGEST = 2400;
/** What a picture may weigh. One that weighs more is drawn again smaller. */
export const HEAVIEST = 2_000_000;
/** Under this the words in it could not be read any more: it is kept as it is. */
const COARSEST = 0.75;

/** What pdf.js draws: a canvas of `w` by `h`, and how far the page is moved so that the box starts at its corner. */
export interface Plan { scale: number; w: number; h: number; dx: number; dy: number }
/** `page`: the page's size at scale 1, turned as it is drawn; `box`: as it is drawn too. */
export function plan(box: Box, page: Size, scale = SCALE): Plan {
  const long = Math.max(box.w * page.w, box.h * page.h), s = Math.min(scale, LONGEST / Math.max(long, 1));
  return { scale: s, w: Math.max(1, Math.round(box.w * page.w * s)), h: Math.max(1, Math.round(box.h * page.h * s)), dx: -box.x * page.w * s, dy: -box.y * page.h * s };
}
/** The next scale to try for a picture of `bytes`, or null when it is light enough, or cannot usefully be smaller. */
export function lighter(scale: number, bytes: number, most = HEAVIEST): number | null {
  if (bytes <= most || scale <= COARSEST) return null;
  // Weight goes with the area; a little less than that, so that one more try is nearly always the last.
  return Math.max(COARSEST, scale * clamp(Math.sqrt(most / bytes) * 0.92, 0.4, 0.92));
}
