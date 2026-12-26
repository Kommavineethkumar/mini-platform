// What the island shows, in its order, for whoever is looking: the one list both the shell's built-in island (frame/Island.tsx)
// and the Pointer tail (labs.pointertail, state/pointerTail.ts) draw, so the two never disagree about what is running.
import type { PresentedActivity } from "@mini/sdk/island";
import { activityNow, activityState, buildPresented, givenBack, type ShownEntry } from "./islandActivities";
import { pinnedKeys, pinsFirst, quietInBand, shownLegacy, shownState } from "./inProgress";
import { audienceContext } from "./audience";
import { glanceRequest, shields } from "./glanceSafe";
import { glanceAudience } from "./glanceSafeStore";
import { appWords, askerOf } from "./askWords";
import { islandEntries, livePending } from "./store";

export const nameOf = (id: string) => (id.startsWith("core") ? "Mini" : appWords(id));

/** While anyone else may be looking, a request says only who asks, and an app's own line (a page title, a step, a file) is just the app's
 *  name. Mini's own lines and the count of several requests stay: they carry no words from an app. */
export function forGlance<T extends PresentedActivity>(list: T[]): T[] {
  const who = glanceAudience.value;
  if (!shields(who)) return list;
  return list.map((a) => {
    if (a.legacy?.state === "needs") {
      const id = a.legacy.requestId;
      if (!id) return a;
      const r = livePending.value.find((x) => x.id === id);
      return { ...a, title: glanceRequest({ summary: a.title, actor: (r && askerOf(r)) ?? nameOf(r?.appId ?? a.appId), kindLabel: r?.kind ?? "Request" }, who).text, subtitle: undefined };
    }
    return a.appId.startsWith("core") ? a : { ...a, title: nameOf(a.appId), subtitle: undefined, expanded: undefined, ...(a.steps ? { steps: { total: a.steps.total, done: a.steps.done } } : {}) };
  });
}

/** The band's list now, in its own words: what the person lets it show, pinned first. */
export const bandNow = (): ShownEntry[] => {
  const st = shownState.value, back = givenBack.value, now = activityNow.value;
  return pinsFirst(buildPresented(st, shownLegacy.value, nameOf, now, audienceContext.value).filter((a) => !quietInBand(a, back, now)), pinnedKeys.value);
};
/** The island's list now. Reads signals, so a component or computed that calls it follows every change. */
export const presented = () => forGlance(bandNow());
/** Everything that is running, also of an app that may not show it: for a question before closing, which must not leave any out. */
export const everything = () => forGlance(buildPresented(activityState.value, islandEntries.value, nameOf, activityNow.value, audienceContext.value));
