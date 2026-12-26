// One walk for F8 through all that is marked in the text: what is wrong in it now (../problems, Code help among it), and what only
// the run started here (./runField) or the last run in Terminal (../runerrors) told of. Part of the lazy editor chunk.
import type { EditorView } from "@codemirror/view";
import { closeProblem, openProblem, problemsNow } from "../problems/problemsField";
import { closeRunErrors, goToRunError, lastRunStops } from "../runerrors/runErrorsField";
import { closeRunError, openRunError, runStops } from "./runField";

/** `last`: which of the last run's errors it is, when nobody else tells of it. */
export interface Stop { from: number; open: boolean; last?: number; go(): void }

/** In the order of the text. */
export function stopsNow(view: EditorView): Stop[] {
  const problems = problemsNow(view.state);
  return [
    ...problems.list.map((p) => ({ from: p.from, open: p === problems.open, go: () => { openProblem(view, p); } })),
    ...runStops(view).map(({ id, from, open }) => ({ from, open, go: () => { openRunError(view, id); } })),
    ...lastRunStops(view).map(({ i, from, open }) => ({ from, open, last: i, go: () => { goToRunError(view, i); } })),
  ].sort((a, b) => a.from - b.from);
}
/** The one after (or before) the one that is open, else the caret; undefined past the last. */
export function nextStop(view: EditorView, stops: readonly Stop[], dir: 1 | -1): Stop | undefined {
  const { head } = view.state.selection.main, at = stops.findIndex((s) => s.open);
  return at >= 0 ? stops[at + dir] : dir > 0 ? stops.find((s) => s.from >= head) : [...stops].reverse().find((s) => s.from <= head);
}

/**
 * Another file is about to take this one's place in the view: what is open over the text goes first. CodeMirror may still have a
 * look at where to draw it waiting for the next frame, and that place is not in the other file.
 */
export function putCardsAway(view: EditorView): void {
  closeProblem(view);
  closeRunError(view);
  closeRunErrors(view);
}
