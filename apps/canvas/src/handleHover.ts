// Which resize handle the pointer is over, shared between pointer input (which hit-tests it) and the draw loop (which
// grows it): both are handed the same mode ref by the board, so that ref is the key and the board needs no new wiring.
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
