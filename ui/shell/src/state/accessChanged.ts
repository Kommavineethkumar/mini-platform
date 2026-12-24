// Somebody changed what this person can do where they are working: it is said once, at that moment. What is open follows by itself.
// Moving to another place is no change of access, and neither is being taken out of one: Mini leaves that place, and the inbox says why.
import { effect, untracked } from "@preact/signals";
import type { CollabScope } from "@mini/types";
import { activeTeamScope } from "./itemDiscussions";
import { placeName } from "./starters";
import { toast } from "./store";
import { openWhoSees } from "./whoCanSeeStore";

/** What to say when `now` follows `was`, or null when the person did not get or lose anything. */
export function accessWords(was: CollabScope | null, now: CollabScope | null): string | null {
  if (!was || !now || was.key !== now.key || was.self?.id !== now.self?.id || was.capabilities.canWrite === now.capabilities.canWrite) return null;
  return now.capabilities.canWrite ? `You can change things in ${placeName(now)} now` : `You can only look at ${placeName(now)} now`;
}

/** Say it in this window from now on. Returns what stops it. */
export function watchAccess(): () => void {
  let was: CollabScope | null = null;
  return effect(() => {
    const now = activeTeamScope.value, words = accessWords(was, now);
    was = now;
    if (!words || !now) return;
    untracked(() => toast(words, now.capabilities.canWrite ? {} : { icon: "lock", action: "See why", onAction: () => openWhoSees(now) }));
  });
}
