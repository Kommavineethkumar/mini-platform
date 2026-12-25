// Presenting frames as slides: which frames, in what order, and where Next and Back go. Pure; the component is
// PresentMode.tsx. The order is the layers tree's: the board's top-level frames as `buildTree` orders them. Where a
// show stands is the presenter's own and never written; which frames are skipped is the board's (`BoxShape.skip`),
// so the deck is the same for everyone and is still there after a reload.
//
// Following a presenter: the presenter's `PresentState` travels on their presence (collab.ts `liveOf`,
// `livePresent`), never in the document, and `followSlide` says where a follower stands.
import type { ExportScope } from "./exportScope";
import { isHidden } from "./layerFlags";
import { isBox, type Doc, type DocOp, type ShapeId, type Tree } from "./model";

/** Where a presentation stands. Small and serialisable on purpose (see the note on following above). */
export interface PresentState { slide: ShapeId | null; index: number }

/** Every top-level frame, in layers order: the deck before anything is skipped. */
export function slideOrder(doc: Doc, tree: Pick<Tree, "children">): ShapeId[] {
  return (tree.children.get("root") ?? []).filter((id) => { const s = doc.get(id); return s?.kind === "frame" && !isHidden(s); });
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

/** The frames of the deck the board says to pass over (`BoxShape.skip`). */
export function slidesSkipped(doc: Doc, order: readonly ShapeId[]): Set<ShapeId> {
  return new Set(order.filter((id) => { const s = doc.get(id); return !!s && isBox(s) && s.skip === true; }));
}

/** The change that skips the frame `id`, or shows it again when it is skipped: one undo step. None when it is no frame. */
export function toggleSkip(doc: Doc, id: ShapeId): DocOp[] {
  const s = doc.get(id);
  if (!s || !isBox(s) || s.kind !== "frame") return [];
  return [{ op: "update", id, patch: { skip: s.skip !== true } }];
}

/**
 * Where someone following a presenter stands. `theirs` is the presenter's state as their presence carries it; `mine`
 * is where the follower stood. The follower goes to the presenter's frame when this board has it as a top-level
 * frame (`order`, skipped or not: the presenter is showing it). When it does not (not yet synced here, or deleted)
 * the follower stays where they are, and catches up when a later call finds it.
 */
export function followSlide(order: readonly ShapeId[], slides: readonly ShapeId[], theirs: PresentState, mine: PresentState): PresentState {
  if (theirs.slide === null || !order.includes(theirs.slide)) return mine;
  const at = slides.indexOf(theirs.slide);
  return { slide: theirs.slide, index: at >= 0 ? at : theirs.index };
}

/** "2 of 5", or the words for an empty deck. */
export function slideCount(slides: readonly ShapeId[], state: PresentState): string {
  const here = slideAt(slides, state);
  return here.slide === null ? "No slides" : `${here.index + 1} of ${slides.length}`;
}

/**
 * The frames an export makes slides of: with the whole board, the deck as it presents; with a selection, its frames in
 * the deck's order; with one frame, that one. A frame picked by hand is a slide even when presenting skips it.
 */
export function slidesIn(doc: Doc, tree: Tree, scope: ExportScope): ShapeId[] {
  if (scope.kind === "frame") return doc.get(scope.id)?.kind === "frame" ? [scope.id] : [];
  const order = slideOrder(doc, tree);
  if (scope.kind === "selection") { const ids = new Set(scope.ids); return order.filter((id) => ids.has(id)); }
  return slidesShown(order, slidesSkipped(doc, order));
}
