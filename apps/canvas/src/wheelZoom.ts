// How far one wheel event zooms the board. A pinch on a trackpad comes as many small steps; one notch of a mouse wheel comes as
// one step of 100 or more on Windows, which by the pinch's rule is 2.7 times closer in a single click of the wheel.
import type { PlatformKind } from "@mini/kit";

/** One notch of a mouse wheel on Windows: a fifth closer or further. */
export const NOTCH_ZOOM = 1.2;
const NOTCH = 100;
/** Steps shorter than this come from a pinch on a precision touchpad. */
const PINCH_BELOW = 50;

export function wheelZoom(deltaY: number, platform: PlatformKind): number {
  if (platform !== "windows" || Math.abs(deltaY) < PINCH_BELOW) return Math.exp(-deltaY * 0.01);
  return NOTCH_ZOOM ** Math.max(-3, Math.min(3, -deltaY / NOTCH));
}
