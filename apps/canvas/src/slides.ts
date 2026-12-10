// Presenting frames as slides: which frames, in what order, and where Next and Back go. Pure; the component is
// PresentMode.tsx. The order is the layers tree's: the board's top-level frames as `buildTree` orders them. Nothing
// here writes to the document, and what is skipped is the presenter's own, held in the component's state.
//
// Follow the presenter (not built): `PresentState` is all a follower would need. Publishing it through presence
// (`room.setPresence({ present: state })`) and feeding a peer's copy to `slideAt` is the whole of it.
import type { Doc, ShapeId, Tree } from "./model";

/** Where a presentation stands. Small and serialisable on purpose (see the note on following above). */
export interface PresentState { slide: ShapeId | null; index: number }

/** Every top-level frame, in layers order: the deck before anything is skipped. */
export function slideOrder(doc: Doc, tree: Pick<Tree, "children">): ShapeId[] {
  return (tree.children.get("root") ?? []).filter((id) => doc.get(id)?.kind === "frame");
}

/** The deck as presented: the order without the skipped frames. */
export function slidesShown(order: readonly ShapeId[], skipped: ReadonlySet<ShapeId>): ShapeId[] {
  return order.filter((id) => !skipped.has(id));
}

/**
 * Where the presentation stands on this deck. The frame being shown stays the slide while it is in the deck, wherever
 * a teammate's reorder moved it; when it left (deleted, nested into another frame, or skipped) the slide now at its
 * old place is shown, the last one if there are fewer. An empty deck has no slide.
 */
export function slideAt(slides: readonly ShapeId[], state: PresentState): PresentState {
  if (!slides.length) return { slide: null, index: 0 };
  const at = state.slide === null ? -1 : slides.indexOf(state.slide);
  const index = at >= 0 ? at : Math.min(Math.max(0, Math.trunc(state.index) || 0), slides.length - 1);
  return { slide: slides[index] ?? null, index };
}

/** Next (`+1`) or Back (`-1`): it stops at either end. */
export function stepSlide(slides: readonly ShapeId[], state: PresentState, by: number): PresentState {
  const here = slideAt(slides, state);
  if (here.slide === null) return here;
  const index = Math.min(Math.max(0, here.index + Math.trunc(by)), slides.length - 1);
  return { slide: slides[index] ?? null, index };
}

/** Where to start: on `from` when it is in the deck (the selected frame), else on the first slide. */
export function startSlide(slides: readonly ShapeId[], from?: ShapeId | null): PresentState {
  return slideAt(slides, { slide: from ?? null, index: 0 });
}

/** The skipped set after the toggle for `id`. */
export function toggleSkip(skipped: ReadonlySet<ShapeId>, id: ShapeId): Set<ShapeId> {
  const next = new Set(skipped);
  if (!next.delete(id)) next.add(id);
  return next;
}

/** "2 of 5", or the words for an empty deck. */
export function slideCount(slides: readonly ShapeId[], state: PresentState): string {
  const here = slideAt(slides, state);
  return here.slide === null ? "No slides" : `${here.index + 1} of ${slides.length}`;
}
