// An item's new name reaches what Mini keeps about it for the team: its place on the team shelf and its line in the index of
// discussions (docs/design/collaboration-framework.md, "Names follow the item"). No app takes part and nobody is told; a name
// that could not be written is tried again the next time the item is opened.
//
// Several teammates may have the item open when it is renamed, and one window can still show the old name. So a window acts only on
// what its own view says (the item coming up, or its title changing), never because an entry changed; it does so once for each
// title, after a while of its own, and only if the entry still has the name it had.
import { effect } from "@preact/signals";
import { entryOf, indexOf, retitleDiscussion, talkScope } from "./itemDiscussions";
import { showOpen } from "./peopleHere";
import { sharedRef, sharedViews, type SharedView } from "./sharedItems";
import { keptEntry, reachable, retitleOnShelf, shelfOf } from "./teamShelf";

/** A title counts once it has stood this long: a name being typed is said letter by letter. */
export const SETTLE_MS = 3000;
/** Each window waits up to this much longer, so that one of them is first and the others find it done. */
export const SPREAD_MS = 5000;

interface Place {
  /** The name the team's entry has; undefined when there is none, or it was not read yet. */
  name(v: SharedView): string | undefined;
  write(v: SharedView, from: string): Promise<void>;
}
const PLACES: Record<string, Place> = {
  shelf: { name: (v) => (shelfOf(v.scope)?.status === "ready" ? keptEntry(v)?.title : undefined), write: retitleOnShelf },
  items: { name: (v) => (indexOf(talkScope(v))?.status === "ready" ? entryOf(v)?.title : undefined), write: retitleDiscussion },
};

const says = (v: SharedView): string => JSON.stringify([sharedRef(v.scope.key, v.appId, v.key), v.title]);
/** What each view said when it was last compared, by place and view. */
const compared = new Map<string, string>();
const waits = new Map<string, ReturnType<typeof setTimeout>>();

function follow(at: string, place: Place, v: SharedView): void {
  const from = place.name(v), ref = `${at}/${v.itemId}`, said = says(v);
  if (from === undefined || compared.get(ref) === said) return;
  compared.set(ref, said);
  clearTimeout(waits.get(ref));
  waits.delete(ref);
  if (from === v.title) return;
  waits.set(ref, setTimeout(() => {
    waits.delete(ref);
    const now = sharedViews.peek().get(v.itemId);
    if (now && says(now) === said && may(now)) void place.write(now, from).catch(() => { /* the next time it is opened */ });
  }, SETTLE_MS + Math.random() * SPREAD_MS));
}

/** Not for someone who may only look. A write says who made it, so not for someone who keeps what they have open to themselves either. */
const may = (v: SharedView): boolean => v.scope.capabilities.canWrite && showOpen.value === true && reachable(v.scope);

let wired = false;
/** Once per window. */
export function wireTitles(): void {
  if (wired) return;
  wired = true;
  effect(() => {
    const views = sharedViews.value;
    for (const ref of compared.keys()) if (!views.has(ref.slice(ref.indexOf("/") + 1))) compared.delete(ref);
    for (const v of views.values()) if (may(v)) for (const [at, place] of Object.entries(PLACES)) follow(at, place, v);
  });
}

/** For tests: forget what was compared, and what waits. */
export function resetTitlesForTests(): void { for (const t of waits.values()) clearTimeout(t); waits.clear(); compared.clear(); }
