/**
 * Opening where you were reading (Passing paper, labs; CONTRACT § 5, "Opening where you were reading"). On the press of Hand
 * across the shell asks the pane `command view.position {}`; the first time another window shows the passed pane, it asks the
 * new frame `command view.position.set {x, y}`. The SDK answers both by itself for every app: the first reads how far the
 * view's main scroller is moved (fractions, or null at its top), the second moves it there, waiting a little for a view still
 * loading, and answers `{placed}`. Only scrolling: nothing is clicked, focused, selected or changed. An app may register its own
 * handlers (`mini.handle`) to do better; those win.
 */
import { placeSpot, readSpot, type PlacedAnswer, type ReadingSpot } from "@mini/types/viewPosition";

export { VIEW_POSITION, VIEW_POSITION_SET, type PlacedAnswer, type ReadingSpot } from "@mini/types/viewPosition";

/** The SDK's own answer to `view.position` in `doc`: where its main scroller is, or null. */
export function positionView(doc: Document | undefined): ReadingSpot | null {
  try { return readSpot(doc); } catch { return null; }
}

/** The SDK's own answer to `view.position.set` in `doc`. Not placed when the args are malformed or nothing scrolls. */
export async function placeView(doc: Document | undefined, input: unknown, waitMs?: number): Promise<PlacedAnswer> {
  try { return await placeSpot(doc, input, waitMs); } catch { return { placed: false }; }
}
