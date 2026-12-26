// Which resize handle the pointer is over, shared between pointer input (which hit-tests it) and the draw loop (which
// grows it): both are handed the same mode ref by the board, so that ref is the key and the board needs no new wiring.
// The same goes for whether the gesture in hand is a finger's, so the size beside it is drawn where the finger does not hide it.
import type { ShapeId } from "./model";
import type { Handle, Mode } from "./tools";

/** The handle under the pointer and since when; and the one it last left, and since when, so it shrinks back. */
export interface HandleHover { on: Handle | null; onSince: number; off: Handle | null; offSince: number }

const hovers = new WeakMap<object, HandleHover>();

/** What is known of the handle hover for this board (keyed by its mode ref). */
export const hoverOf = (key: { current: Mode }): HandleHover | undefined => hovers.get(key);

/** The pointer is now over `handle` (null: over none) at `t`. True when that changed. */
export function setHover(key: { current: Mode }, handle: Handle | null, t: number): boolean {
  const was = hovers.get(key);
  if ((was?.on ?? null) === handle) return false;
  hovers.set(key, { on: handle, onSince: t, off: was?.on ?? null, offSince: t });
  return true;
}

const shapes = new WeakMap<object, ShapeId | null>();

/** The shape the pointer rests on, which a press would select (keyed by the board's mode ref); null over none. */
export const shapeUnder = (key: { current: Mode }): ShapeId | null => shapes.get(key) ?? null;

/** The pointer is now over shape `id` (null: over none). True when that changed. */
export function setShapeUnder(key: { current: Mode }, id: ShapeId | null): boolean {
  if (shapeUnder(key) === id) return false;
  shapes.set(key, id);
  return true;
}

const fingers = new WeakMap<object, boolean>();

/** Whether the press in hand on this board (keyed by its mode ref) is a finger's. */
export const fingerOf = (key: { current: Mode }): boolean => fingers.get(key) ?? false;

/** A press began: by a finger (true) or a mouse or a pen (false). */
export function setFinger(key: { current: Mode }, finger: boolean): void { fingers.set(key, finger); }
