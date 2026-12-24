// Which of an app's open views the person means, when several could take what they did: the one in front, else one they can see,
// else the one they used last. A view behind a column or kept running out of sight comes after every one on screen: what lands
// there is seen by nobody.
import { effect } from "@preact/signals";
import { visibleFrames } from "./frames";
import { touchMru } from "./glide";
import { focusedId } from "./store";

/** Views by when they last had focus, latest first (this window only, never saved). */
let used: string[] = [];
effect(() => { used = touchMru(used, focusedId.value); });

export const onScreen = (id: string): boolean => visibleFrames.peek().has(id);
/** How recently the view `id` had focus: 0 is the latest, and one that never had it comes last. */
export const usedRank = (id: string): number => { const at = used.indexOf(id); return at < 0 ? used.length : at; };

/** `views` with the one the person means first. Stable: views that are alike keep their order. */
export function meantFirst<T extends { id: string }>(views: readonly T[]): T[] {
  return [...views].sort((a, b) => Number(onScreen(b.id)) - Number(onScreen(a.id)) || usedRank(a.id) - usedRank(b.id));
}
