// Puts a to-do's line of the note just opened in sight, with the caret after its words; a line that is gone moves nothing.
import { lineStart, showSpot } from "../placeView";
import type { NotesRefs } from "../ui/types";
import { findLine, findTodo, type Todo } from "./model";

export function showTodo({ selRef, draftRef, taRef, previewRef }: Pick<NotesRefs, "selRef" | "draftRef" | "taRef" | "previewRef">, noteId: string, todo: Pick<Todo, "line" | "text">): void {
  setTimeout(() => {
    const s = selRef.current;
    if (s.kind !== "note" || s.id !== noteId) return;
    const text = draftRef.current, line = Math.max(findTodo(text, todo, false), findTodo(text, todo, true), findLine(text, todo));
    if (line < 0) return;
    const at = lineStart(text, line), end = text.indexOf("\n", at);
    const to = (end < 0 ? text.length : end) - (text[(end < 0 ? text.length : end) - 1] === "\r" ? 1 : 0);
    showSpot(text, to, to, taRef.current, previewRef.current);
  }, 0);
}
