// Small motions on the live board that confirm what just happened: the view easing to where a zoom button or key
// sends it, a shape just placed settling in, and a selection outline fading in instead of popping. All of it is
// pure arithmetic over elapsed time, so the draw loop and the viewport stay in charge of when frames are asked for,
// and pictures and exports never see any of it.
import type { Viewport } from "./tools";

/** How long the view takes to ease to a zoom button's, a zoom key's or Zoom to fit's destination. */
export const ZOOM_EASE_MS = 220;
/** How long a shape just placed takes to settle in. */
export const ARRIVE_MS = 140;
/** How long a selection outline and its handles take to fade in. */
export const SELECT_FADE_MS = 120;
/** A placed shape starts this much smaller and grows to its size. */
export const ARRIVE_FROM_SCALE = 0.9;

const unit = (t: number): number => (Number.isFinite(t) ? Math.min(1, Math.max(0, t)) : 1);

/** Fast at first and gentle at the end: 0 at 0, 1 at 1, never outside 0..1. */
export const easeOutCubic = (t: number): number => { const u = 1 - unit(t); return 1 - u * u * u; };

/**
 * The viewport `t` (0..1, already eased) of the way from `from` to `to` in a `w` by `h` stage. The zoom moves by equal
 * ratios, so zooming in and out feel alike, and the world point in the middle of the stage moves in a straight line, so
 * a zoom about the middle keeps that point still the whole way.
 */
export function tweenViewport(from: Viewport, to: Viewport, t: number, w: number, h: number): Viewport {
  const k = unit(t);
  if (k >= 1) return to;
  if (k <= 0) return from;
  const zoom = from.zoom * Math.pow(to.zoom / from.zoom, k);
  const fx = from.x + w / 2 / from.zoom, fy = from.y + h / 2 / from.zoom;
  const tx = to.x + w / 2 / to.zoom, ty = to.y + h / 2 / to.zoom;
  const cx = fx + (tx - fx) * k, cy = fy + (ty - fy) * k;
  return { zoom, x: cx - w / 2 / zoom, y: cy - h / 2 / zoom };
}

/** Whether two viewports are the same picture, give or take less than a pixel. */
export function sameView(a: Viewport, b: Viewport): boolean {
  return Math.abs(a.zoom - b.zoom) < 1e-6 && Math.abs((a.x - b.x) * b.zoom) < 0.5 && Math.abs((a.y - b.y) * b.zoom) < 0.5;
}

/** How a shape placed `elapsed` ms ago is drawn: a little smaller and fainter at first; null once it has settled. */
export function arrival(elapsed: number): { scale: number; alpha: number } | null {
  if (!(elapsed < ARRIVE_MS)) return null;
  const e = easeOutCubic(Math.max(0, elapsed) / ARRIVE_MS);
  return { scale: ARRIVE_FROM_SCALE + (1 - ARRIVE_FROM_SCALE) * e, alpha: e };
}

/** How opaque a selection outline shown `elapsed` ms ago is; null once it is fully shown. */
export function selectionFade(elapsed: number): number | null {
  if (!(elapsed < SELECT_FADE_MS)) return null;
  return easeOutCubic(Math.max(0, elapsed) / SELECT_FADE_MS);
}
