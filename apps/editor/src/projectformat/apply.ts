// The one place where a formatter's answer goes into a buffer. It comes with the text editor (editorCore.ts).
import { isolateHistory } from "@codemirror/commands";
import { EditorSelection, type EditorState, type TransactionSpec } from "@codemirror/state";
import { type Edit, keepCaret } from "./model";

/** `edits` as one undo step of its own, with every caret where it was in the text. */
export function layOut(state: EditorState, edits: readonly Edit[]): TransactionSpec {
  const text = state.doc.toString(), at = (n: number) => keepCaret(text, edits, n);
  return {
    changes: edits.map((e) => ({ ...e })),
    selection: EditorSelection.create(state.selection.ranges.map((r) => EditorSelection.range(at(r.anchor), at(r.head))), state.selection.mainIndex),
    annotations: isolateHistory.of("full"), userEvent: "format",
  };
}
