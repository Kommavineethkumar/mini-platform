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

/** How near 100% a zoom has to pass to rest there: about a twenty-fifth either way. */
const ACTUAL_REACH = 0.04;
/** The zoom a pinch or a turn of the wheel shows when it is at `zoom` and began at `from`: 100% when it comes near it from further away, so the true size is easy to hit. One that began there is free at once. */
export function restAtActual(zoom: number, from: number): number {
  return Math.abs(Math.log(zoom)) <= ACTUAL_REACH && Math.abs(Math.log(from)) > ACTUAL_REACH ? 1 : zoom;
}
/** Steps of the wheel further apart than this are two gestures. */
export const WHEEL_REST_MS = 250;
