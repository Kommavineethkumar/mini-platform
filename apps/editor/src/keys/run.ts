// Does one of the editing keys' work without the key (list.ts), for "Find any action". It is in the text editor's own chunk.
import { addCursorAbove, addCursorBelow, copyLineDown, copyLineUp, cursorMatchingBracket, deleteLine, indentLess, indentMore, insertBlankLine, moveLineDown, moveLineUp, redo, simplifySelection, undo } from "@codemirror/commands";
import { foldCode, unfoldCode } from "@codemirror/language";
import { openSearchPanel, selectNextOccurrence } from "@codemirror/search";
import type { Command, EditorView } from "@codemirror/view";
import { selectAllLike } from "./editKeys";
import { toggleComment } from "@codemirror/commands";

const DOES: Readonly<Record<string, Command>> = {
  undo, redo, lineUp: moveLineUp, lineDown: moveLineDown, copyUp: copyLineUp, copyDown: copyLineDown, deleteLine, newLine: insertBlankLine, comment: toggleComment, in: indentMore, out: indentLess,
  next: selectNextOccurrence, all: selectAllLike, above: addCursorAbove, below: addCursorBelow, one: simplifySelection, find: openSearchPanel, bracket: cursorMatchingBracket, fold: foldCode, unfold: unfoldCode,
};
/** False when there was nothing to do it to: no bracket at the caret, nothing to undo. */
export function runEdit(view: EditorView, id: string): boolean {
  view.focus();
  return DOES[id.replace(/^edit\./, "")]?.(view) ?? false;
}
