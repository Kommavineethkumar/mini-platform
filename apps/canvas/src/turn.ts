// Turn (Labs, `labsTurn`, off by default): a selected shape turns by its corners, the way design tools do it. Just
// outside each corner of one selected shape there is a turning zone: the pointer there shows a small curved arrow, and a
// drag turns the shape about its centre. The angle reads in a pill beside the pointer while it turns. It settles on an
// upright or quarter turn when it comes within a few degrees of one, and holding Shift steps it by 15 degrees. Escape
// puts the shape back as it was. Until now a shape was turned only from the Rotation field in Inspect.
import type { Rect } from "./model";
import { apply, invert, isTranslation, type Mat, type Pt } from "./transform";

/** The Canvas app's own Labs switch (manifest setting `labsTurn`): only an explicit `true` turns it on. */
export const turnLab = (settings: unknown): boolean =>
  !!settings && typeof settings === "object" && (settings as Record<string, unknown>).labsTurn === true;

/** In screen pixels: how far beyond a corner the turning zone reaches. A finger or a pen gets a little more. */
export const TURN_REACH = 18;
export const TURN_REACH_WIDE = 28;
/** Holding Shift steps the angle by this much (15 degrees). */
export const TURN_STEP = Math.PI / 12;
/** Without Shift, an angle this close to an upright or quarter turn (3 degrees) settles on it. */
export const TURN_SETTLE = Math.PI / 60;

export type Corner = "nw" | "ne" | "se" | "sw";

/**
 * The corner whose turning zone holds canvas point `at`, for a shape `w` by `h` placed on the canvas by `m`: outside the
 * shape, and within `reach` screen pixels of one of its corners. Null anywhere else.
 */
export function turnCornerAt(w: number, h: number, m: Mat, at: Pt, zoom: number, reach = TURN_REACH): Corner | null {
  const p = isTranslation(m) ? { x: at.x - m[4], y: at.y - m[5] } : apply(invert(m), at);
  if (p.x >= 0 && p.x <= w && p.y >= 0 && p.y <= h) return null;
  const r = reach / zoom;
  const corners: [Corner, number, number][] = [["nw", 0, 0], ["ne", w, 0], ["se", w, h], ["sw", 0, h]];
  let best: Corner | null = null, near = Number.POSITIVE_INFINITY;
  for (const [c, x, y] of corners) {
    const d = Math.hypot(p.x - x, p.y - y);
    if (d <= r && d < near) { best = c; near = d; }
  }
  return best;
}

/** The corner itself, on the canvas, for drawing the curved arrow there. */
export function cornerPoint(w: number, h: number, m: Mat, corner: Corner): Pt {
  const x = corner === "ne" || corner === "se" ? w : 0, y = corner === "se" || corner === "sw" ? h : 0;
  return apply(m, { x, y });
}

/** An angle put into (-π, π], so it always reads the short way round. */
export function wrap(a: number): number {
  const t = Math.PI * 2;
  let r = ((a % t) + t) % t;
  if (r > Math.PI) r -= t;
  return r;
}

/**
 * The shape's angle on the canvas once the pointer has gone from `from` to `at` about `centre`, starting at `start`.
 * `step` (Shift) rounds it to 15 degrees; otherwise it settles on a quarter turn within 3 degrees of one. `settled` says
 * whether it was rounded either way, so the readout can show it.
 */
export function turnTo(centre: Pt, from: Pt, at: Pt, start: number, step: boolean): { rot: number; settled: boolean } {
  const by = Math.atan2(at.y - centre.y, at.x - centre.x) - Math.atan2(from.y - centre.y, from.x - centre.x);
  const free = wrap(start + by);
  if (step) return { rot: wrap(Math.round(free / TURN_STEP) * TURN_STEP), settled: true };
  const quarter = wrap(Math.round(free / (Math.PI / 2)) * (Math.PI / 2));
  return Math.abs(wrap(free - quarter)) <= TURN_SETTLE ? { rot: quarter, settled: true } : { rot: free, settled: false };
}

/** What the readout says: whole degrees, the short way round, with -0 shown as 0. */
export function turnLabel(rot: number): string {
  const d = Math.round((wrap(rot) * 180) / Math.PI);
  return `${d === 180 || d === -180 ? 180 : d || 0}°`;
}

/** The centre of a turned box as `Layout.turned` gives it (the box before its rotation, turned about its centre). */
export const centreOf = (r: Rect): Pt => ({ x: r.x + r.w / 2, y: r.y + r.h / 2 });
