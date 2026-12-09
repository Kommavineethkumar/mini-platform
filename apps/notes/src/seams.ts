// Living seams (labs, core setting `labs.seams`; CONTRACT § 5 "Seam crossings"): tell the shell when a paste or drop lands
// in Notes (the note being written, the search field), by kind only, never the words. The shell records it as a seam only
// when another Mini pane copied it or dragged it; a paste from another program is not one.
import { mini, type SeamUi } from "@mini/sdk";

export function watchSeams(seam: Partial<SeamUi> | undefined = (mini as { seam?: SeamUi }).seam): () => void {
  return seam?.watch?.() ?? (() => {});
}

/**
 * Round fifteen: say which note a copy or drag in Notes comes from (`{ noteId }`, the id only, never the words), so the
 * seam's ledger can open that note again with "Go to where it came from" (through `view.params`, which Notes already takes).
 * `noteId` is asked at each copy or drag start; null when no note is open. Returns a function that stops it.
 */
export function placeSeams(noteId: () => string | null, seam: Partial<SeamUi> | undefined = (mini as { seam?: SeamUi }).seam): () => void {
  return seam?.place?.(() => { const id = noteId(); return id ? { noteId: id } : null; }) ?? (() => {});
}
