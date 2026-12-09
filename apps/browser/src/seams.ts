// Living seams (labs, core setting `labs.seams`; CONTRACT § 5 "Seam crossings"): tell the shell when a paste or drop lands
// in the Browser (the address bar, the find bar, a page drawn by an off-screen engine, a tab dropped on the strip), by kind
// only. The shell records it as a seam only when another Mini pane copied it or dragged it; one from outside Mini is not.
// Never while the tab in front is private, as Kin never links to or from one (DECISIONS.md R11). Pastes inside a native
// page are not seen by the Browser at all.
import type { SeamUi } from "@mini/sdk";
import { mini } from "./mini";
import { activeTab } from "./state";

export function watchSeams(seam: Partial<SeamUi> | undefined = (mini as { seam?: SeamUi }).seam, isPrivate: () => boolean = () => activeTab.peek()?.private === true): () => void {
  return seam?.watch?.(undefined, { skip: isPrivate }) ?? (() => {});
}
