// Where the run marks of a file sit in a buffer (marksField.ts). On its own, so the part of the Editor that is always there stays
// small: empty until Run and fix (Labs, `labsRun`) has looked at a file.
import { Compartment } from "@codemirror/state";
import type { EditorView } from "@codemirror/view";

export const runMarksSlot = new Compartment();
/** Take the marks out of the buffer in front. */
export function clearRunMarks(view: EditorView): void {
  const now = runMarksSlot.get(view.state);
  if (Array.isArray(now) ? now.length : now) view.dispatch({ effects: runMarksSlot.reconfigure([]) });
}
