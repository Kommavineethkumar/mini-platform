// "Keep for the team": the pages of the person's own walkthrough, given to the team as one of its tab groups once it is over. What was
// shown is kept in memory only, until it was kept, another walkthrough shows its first page, or Mini goes to another workspace.
import { computed } from "@preact/signals";
import { shownOffers, shownWith } from "./core/walkthroughShown";
import type { WalkShown } from "./core/walkthroughShown";
import type { WalkthroughStep } from "./core/walkthrough";
import { createLinkNotice } from "./linkNotice";
import { mini } from "./mini";
import { uid } from "./state";
import { teamGroupAsk } from "./teamGroups";
import { askOfTeam, teamPagesStatus, teamPlace } from "./teamPages";
import { canCall } from "./walkthroughCall";

const shown = askOfTeam<WalkShown>();
/** The last walkthrough with something in it the team can have, or null. */
export const walkToKeep = computed(() => {
  const was = shown.value;
  if (!was || teamPagesStatus.value !== "ready" || teamPlace.value.readOnly) return null;
  const pages = shownOffers(was).offers.length;
  return pages ? { title: was.title, pages } : null;
});

/** A page went out in the person's own walkthrough. */
export function showedPage(walk: { room: string; title: string; scopeKey: string }, step: WalkthroughStep): void {
  if (canCall(walk.scopeKey)) shown.value = shownWith(shown.peek(), walk.room, walk.title, step);
}

/** Show what would be kept, each page to leave out. Nothing has gone anywhere yet. */
export function askKeepWalk(): void {
  const was = shown.peek();
  if (!was || !walkToKeep.peek()) return;
  teamGroupAsk.value = { groupId: uid("w"), shown: { name: was.title, ...shownOffers(was), done: () => { if (shown.peek() === was) shown.value = null; } } };
}

export const KEEP_WALK = "Keep for the team…";
let notice: ReturnType<typeof createLinkNotice> | undefined;
/** The walkthrough in `room` is over: say what is left of it, with the way to keep it. */
export function walkOver(room: string): void {
  const was = shown.peek(), keep = walkToKeep.peek();
  if (!keep || was?.room !== room) return;
  notice ??= createLinkNotice({ toast: (text, action) => mini.ui.toast(text, action), on: (fn) => mini.on("command", fn) });
  notice.say(`The walkthrough is over. You showed ${keep.pages === 1 ? "1 page" : `${keep.pages} pages`}.`, { label: KEEP_WALK, run: () => { if (shown.peek() === was) askKeepWalk(); } });
}
