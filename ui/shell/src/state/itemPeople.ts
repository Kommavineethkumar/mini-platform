// Who else has the very item open that a pane here shows (docs/design/collaboration-framework.md, "On the item itself"). It is
// "Who is here" (state/peopleHere.ts) looked at from the item: nothing is sent, asked or timed for it, and whoever keeps what they
// have open to themselves is not in it, because their heartbeat never said.
import { computed } from "@preact/signals";
import { peopleHere, peopleScope } from "./peopleHere";
import { peopleAt, type Person } from "./peopleHereLogic";
import { viewsOnShow, type SharedView } from "./sharedItems";

/**
 * Apps that draw the faces of everyone at the item in a header of their own, and do not say so yet. The word of an app counts over
 * this list, so an app that says `ownPresence` in `shared.show` needs no entry, and the list is to go once these do.
 *  - Creative: the header of an open session has a row of the people in it for as long as it is open.
 */
const OWN_FACES: ReadonlySet<string> = new Set(["dev.mini.creative"]);
export const drawsOwn = (v: Pick<SharedView, "appId" | "ownPresence">): boolean => v.ownPresence ?? OWN_FACES.has(v.appId);

let was: ReadonlyMap<string, readonly Person[]> = new Map();
/**
 * By view, the teammates at the item it shows: only views in this window's panes, and only items of the place in front, since that is
 * where people are heard from. Someone with several windows is at the item they used last.
 */
export const peopleOnItems = computed<ReadonlyMap<string, readonly Person[]>>(() => {
  const scope = peopleScope.value?.key, next = new Map<string, readonly Person[]>();
  if (scope) for (const v of viewsOnShow.value) {
    const at = v.scope.key === scope ? peopleAt(peopleHere.value, v, was.get(v.itemId)) : [];
    if (at.length) next.set(v.itemId, at);
  }
  if (next.size !== was.size || [...next].some(([id, at]) => was.get(id) !== at)) was = next;
  return was;
});
