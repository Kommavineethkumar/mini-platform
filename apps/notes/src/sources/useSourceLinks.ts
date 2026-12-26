// The open note's sources as links: what a press on one opens, and a Cmd- or Ctrl-click on a source line in the write view.
import { useCallback } from "preact/hooks";
import type { SourceRef } from "@mini/sdk";
import { kinLab, kinRowOf } from "../kinLinks";
import { lineOf } from "../placeView";
import type { NotesRefs } from "../ui/types";
import { openSource } from "./open";
import { citesOf, sourceAtLine } from "./parse";

/** `otherLink`: what a Cmd- or Ctrl-click does anywhere else (labs/useKin.ts). */
export function useSourceLinks({ selRef, notesRef }: Pick<NotesRefs, "selRef" | "notesRef">, keepsSpots: () => boolean, otherLink: (e: MouseEvent) => void) {
  const openCited = useCallback((source: SourceRef) => {
    const s = selRef.current;
    const row = kinLab.on && s.kind === "note" && keepsSpots() ? kinRowOf(s.id, notesRef.current ?? []) : undefined;
    void openSource(source, row);
  }, []);
  const clickInWrite = useCallback((e: MouseEvent) => {
    const ta = e.currentTarget as HTMLTextAreaElement | null;
    if (ta && (e.metaKey || e.ctrlKey) && ta.selectionStart === ta.selectionEnd) {
      const at = sourceAtLine(citesOf(ta.value), lineOf(ta.value, ta.selectionStart));
      // Only the line that names the source: the words of the quote are text to put the caret in. The address under a page's
      // heading is a link like any other.
      if (at && !at.quote && at.cite.form !== "page") { e.preventDefault(); openCited(at.open); return; }
    }
    otherLink(e);
  }, [otherLink]);
  return { openCited, clickInWrite };
}
