// Opening a note at one of its lines (view param `line`), as Files does from "Where a file is used".
import { lineStart, showSpot } from "../placeView";
import type { NotesRefs } from "../ui/types";

export const lineParam = (v: unknown): number | null => (typeof v === "number" && Number.isSafeInteger(v) && v >= 0 ? v : null);

/** Bring line `line` (from 0) of the note that was just opened into view, with the caret at its end. A line it no longer has shows nothing special. */
export function showLine({ selRef, draftRef, taRef, previewRef }: Pick<NotesRefs, "selRef" | "draftRef" | "taRef" | "previewRef">, noteId: string, line: number): void {
  setTimeout(() => {
    const s = selRef.current, text = draftRef.current;
    if (s.kind !== "note" || s.id !== noteId || line >= text.split("\n").length) return;
    const end = text.indexOf("\n", lineStart(text, line)), to = end < 0 ? text.length : end;
    showSpot(text, to, to, taRef.current, previewRef.current);
  }, 0);
}
