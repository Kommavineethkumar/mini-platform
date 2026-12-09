// Living seams (labs, core setting `labs.seams`; CONTRACT § 5 "Seam crossings"): tell the shell when a paste or drop lands
// in Notes (the note being written, the search field), by kind only, never the words. The shell records it as a seam only
// when another Mini pane copied it or dragged it; a paste from another program is not one.
import { mini, type SeamUi } from "@mini/sdk";

export function watchSeams(seam: Partial<SeamUi> | undefined = (mini as { seam?: SeamUi }).seam): () => void {
  return seam?.watch?.() ?? (() => {});
}
