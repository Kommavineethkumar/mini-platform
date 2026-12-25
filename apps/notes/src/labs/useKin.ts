// Kin (labs.kin, kinLinks.ts): with the lab on, a web link in a note that has a sidebar row opens in Mini's Browser naming
// that row, so the tab reads "Opened from" the note. Any other link, or the lab off, opens as a plain link, as before.
import { useCallback, useLayoutEffect, useRef } from "preact/hooks";
import { mini } from "@mini/sdk";
import { isWebLink, kinLab, kinRowOf, openFromNote, webLinkAt } from "../kinLinks";
import type { NotesRefs } from "../ui/types";

export function useKin({ selRef, shownSel, notesRef, workspace, store, navigation }: Pick<NotesRefs, "selRef" | "shownSel" | "notesRef" | "workspace" | "store" | "navigation">, keepsSpots: () => boolean) {
  const labVisit = useRef(0);
  useLayoutEffect(() => {
    const stop = kinLab.subscribe(() => { labVisit.current++; });
    return () => { labVisit.current++; stop(); };
  }, []);
  const openWebLink = useCallback((url: string): boolean => {
    if (!kinLab.on || !isWebLink(url) || !keepsSpots()) return false;
    const s = selRef.current;
    const row = s.kind === "note" ? kinRowOf(s.id, notesRef.current ?? []) : undefined;
    if (!row) return false;
    const ws = workspace.current, account = mini.context?.account, source = store.current, nav = navigation.current, lab = labVisit.current;
    const stillCurrent = () => selRef.current === s && shownSel.current === s && navigation.current === nav &&
      workspace.current === ws && mini.context?.workspace === ws && mini.context?.account === account && store.current === source &&
      kinLab.on && labVisit.current === lab && keepsSpots() && kinRowOf(row, notesRef.current ?? []) === row;
    // A fallback or a refusal belongs to this press, not the note visit that happens to be open when the handoff answers.
    void openFromNote(url, row, { stillCurrent });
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
