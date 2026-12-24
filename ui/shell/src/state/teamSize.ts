// Whether the person is alone in the workspace or project in front. A team's place with nobody else in it has nobody to talk to, to
// hand something to or to keep something for, so the ways into those wait until somebody is there (docs/dev/SIMPLE_FIRST.md, "Show
// it when it applies"). The Portal's list of members says so, read once the window is quiet, when the place changes and when its
// Portal is back in reach. Until it has answered, and when it does not, everything is offered: hiding a teammate's work from
// somebody would be worse than one row too many.
//
// Somebody seen here, and anything a teammate left (a comment, something on the shelf, a change), count as company, whatever the
// list of members says. What the person put there by themselves, or with a set of first items, stays in reach too, but asks for
// no more than its own list.
import { computed, effect, signal, untracked } from "@preact/signals";
import type { CollabScope } from "@mini/types";
import { peopleOf } from "./firstDayStore";
import { activeTeamScope, indexOf } from "./itemDiscussions";
import { PREVIEW } from "./packPreview";
import { peopleHere } from "./peopleHere";
import { paletteOpen } from "./store";
import { changedByOthers } from "./teamActivity";
import { reachable, shelfOf, shelfRows } from "./teamShelf";

/** Read again after this long, when the command bar opens and the person was alone: somebody may have joined. */
const AGAIN_MS = 10 * 60_000;
/** The last place that was asked about. */
const known = signal<{ key: string; alone: boolean; at: number } | null>(null);

const left = (s: CollabScope): boolean => {
  const me = s.self?.id;
  return changedByOthers(s) || [...(shelfOf(s)?.entries.values() ?? [])].some((e) => e.by.id !== me) || [...(indexOf(s)?.entries.values() ?? [])].some((e) => e.last.id !== me);
};
/** Nobody else is in the place in front, and nobody left anything there. False in a personal workspace, which has no team at all. */
export const alone = computed(() => { const s = activeTeamScope.value, k = known.value; return !!s && k?.key === s.key && k.alone && !peopleHere.value.length && !left(s); });
/** Somebody else is known to be in the place in front. While the Portal has not said, this is false, as `alone` is. */
export const company = computed(() => { const s = activeTeamScope.value, k = known.value; return !!s && ((k?.key === s.key && !k.alone) || peopleHere.value.length > 0 || left(s)); });
/** Nobody else is in this place, as far as is known: only the one in front is asked about. */
export const nobodyIn = (scope: Pick<CollabScope, "key">): boolean => alone.value && scope.key === activeTeamScope.value?.key;
/** The team place in front, when there is somebody to share it with. */
export const sharedPlace = computed<CollabScope | null>(() => (alone.value ? null : activeTeamScope.value));

/** Whether the lists of the place in front are worth a way in: there is somebody to share them with, or something in them. */
export const hasShelf = computed(() => !!sharedPlace.value || shelfRows.value.length > 0);
export const hasDiscussions = computed(() => { const s = activeTeamScope.value; return !!sharedPlace.value || (!!s && !!indexOf(s)?.entries.size); });

let turn = 0;
/** Ask who is in the place in front. */
export async function lookAlone(): Promise<void> {
  const scope = activeTeamScope.peek(), me = scope?.self?.id;
  if (!scope?.account || !me || !untracked(() => reachable(scope))) return;
  const mine = ++turn;
  try {
    const people = await peopleOf(scope, me);
    // A list without the person in it is no list of who is here.
    if (mine === turn) known.value = { key: scope.key, alone: people.some((m) => m.userId === me) && people.every((m) => m.userId === me), at: Date.now() };
  } catch { /* everything stays on offer, and it is asked again the next time */ }
}

let stops: (() => void)[] | null = null;
/** Once per window. */
export function wireAlone(): void {
  if (stops || PREVIEW) return;
  stops = [
    effect(() => { const s = activeTeamScope.value; if (s && reachable(s)) untracked(() => void lookAlone()); }),
    effect(() => { if (paletteOpen.value) untracked(() => { if (alone.peek() && Date.now() - (known.peek()?.at ?? 0) > AGAIN_MS) void lookAlone(); }); }),
    // Somebody was seen here: they are in the place, also when they go offline again.
    effect(() => { const k = known.value; if (k?.alone && k.key === activeTeamScope.value?.key && peopleHere.value.length) known.value = { ...k, alone: false }; }),
  ];
}

/** For tests: forget everything this window holds. */
export function resetAloneForTests(): void { for (const s of stops ?? []) s(); stops = null; turn++; known.value = null; }
