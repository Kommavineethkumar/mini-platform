// Kin (labs.kin, kinLinks.ts): with the lab on, a web link in a note that has a sidebar row opens in Mini's Browser naming
// that row, so the tab reads "Opened from" the note. Any other link, or the lab off, opens as a plain link, as before,
// but for a link to a moment of a video, which goes back to the Browser it came from.
import { useCallback } from "preact/hooks";
import { isMoment, isWebLink, kinLab, kinRowOf, openFromNote, webLinkAt } from "../kinLinks";
import { openSource } from "../sources/open";
import type { NotesRefs } from "../ui/types";

export function useKin({ selRef, notesRef }: Pick<NotesRefs, "selRef" | "notesRef">, keepsSpots: () => boolean) {
  const openWebLink = useCallback((url: string): boolean => {
    const s = selRef.current;
    const row = kinLab.on && isWebLink(url) && keepsSpots() && s.kind === "note" ? kinRowOf(s.id, notesRef.current ?? []) : undefined;
    if (row) { void openFromNote(url, row); return true; }
    if (!isMoment(url)) return false;
    void openSource({ kind: "page", url });
    return true;
  }, []);
  // The same in the write view, on the person's own Cmd- or Ctrl-click: the web link under the caret opens as the preview's
  // would. No link there, the lab off or a note without a row, and the click only places the caret, as before.
  const openLinkInWrite = useCallback((e: MouseEvent) => {
    if (!(e.metaKey || e.ctrlKey)) return;
    const ta = e.currentTarget as HTMLTextAreaElement | null;
    if (!ta || ta.selectionStart !== ta.selectionEnd) return;
    const url = webLinkAt(ta.value, ta.selectionStart);
    if (url && openWebLink(url)) e.preventDefault();
  }, [openWebLink]);
  return { openWebLink, openLinkInWrite };
}
