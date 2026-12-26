// "Tell me what is new" on a shared item (docs/design/collaboration-framework.md, "What is yours"): the choice, kept on this computer
// and shown to nobody, and what it comes to together with what the person wrote and what is with them. The rules are in
// itemYoursLogic.ts. Nothing here notifies: it decides what comes first on the home page, in the discussions and in "What changed".
import { signal } from "@preact/signals";
import type { CollabScope } from "@mini/types";
import type { DiscussionEntry } from "@mini/types/discussionIndex";
import { muteKey, type Mute } from "./inboxMuteLogic";
import { mutes, unmute } from "./inboxMutes";
import { isYours, parseYours, tidied, withChoice, type Choices, type Why } from "./itemYoursLogic";

const KEY = "mini.discussions.yours.v1";
const ls = typeof localStorage === "undefined" ? undefined : localStorage;
function stored(): Record<string, Choices> { try { return parseYours(JSON.parse(ls?.getItem(KEY) ?? "{}")); } catch { return {}; } }
const choices = signal<Record<string, Choices>>(stored());

/** The person and the workspace or project. */
const placeOf = (s: Pick<CollabScope, "key" | "self">): string => JSON.stringify([s.self?.id ?? "", s.key]);
/** Another window may have changed one since: start from what is stored. */
function change(next: (all: Record<string, Choices>) => Record<string, Choices>): void {
  const now = ls ? stored() : choices.peek(), then = next(now);
  choices.value = then;
  if (then !== now) try { ls?.setItem(KEY, JSON.stringify(then)); } catch { /* kept for this session */ }
}
const keep = (scope: CollabScope, id: string, why: Why): void => { if (scope.self) change((all) => withChoice(all, placeOf(scope), id, why, Date.now())); };

const muteOf = (s: CollabScope, e: Pick<DiscussionEntry, "conversation">): string => muteKey({ account: s.account ?? "", org: s.orgId ?? "", kind: "conversation", id: e.conversation } satisfies Pick<Mute, "account" | "org" | "kind" | "id">);
const muted = (key: string): boolean => mutes.value.some((m) => muteKey(m) === key);

/** Is this item one they hear about? `e`: its entry in the index, if it has a discussion. One muted in the inbox is not. */
export const yours = (scope: CollabScope, id: string, e: DiscussionEntry | undefined): boolean =>
  !(e && muted(muteOf(scope, e))) && isYours(choices.value[placeOf(scope)]?.[id], e, scope.self?.id);

/** They pressed the button. Asking for an item that is muted in the inbox ends the mute: the last word counts. */
export function setYours(scope: CollabScope, id: string, on: boolean, e: DiscussionEntry | undefined): void {
  keep(scope, id, on ? "asked" : "off");
  const key = e && muteOf(scope, e);
  if (on && key && muted(key)) void unmute(key);
}
/** They wrote in the item's discussion. */
export const saidThere = (scope: CollabScope, id: string): void => keep(scope, id, "said");
/** The index of this place was read whole. */
export const tidyYours = (scope: CollabScope, has: (id: string) => boolean): void => { if (scope.self) change((all) => tidied(all, placeOf(scope), has, Date.now())); };

/** What other windows change is heard here. Called once, with the discussions. */
export function wireYours(): void {
  try { window.addEventListener("storage", (e) => { if (e.key === KEY) choices.value = stored(); }); } catch { /* no window */ }
}
/** Tests: nothing chosen. */
export function resetYoursForTests(): void { choices.value = {}; try { ls?.removeItem(KEY); } catch { /* none */ } }
