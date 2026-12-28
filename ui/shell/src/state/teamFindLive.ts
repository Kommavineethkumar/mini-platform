// A team's shared items in Mini's search, from what this window holds (teamFind.ts has the rules): the list for the workspace or
// project on screen, asking for what it does not hold yet when the search opens, and finding an item again by its id to open it.
import { computed, untracked } from "@preact/signals";
import type { CollabScope } from "@mini/types";
import { decidedIn, loadDecided } from "./decidedStore";
import { activeTeamScope, indexOf, loadIndex, openDiscussion, openItemOf } from "./itemDiscussions";
import { copyItemLink, linkOf } from "./itemLinks";
import { peopleHere } from "./peopleHere";
import { sharedViews } from "./sharedItems";
import type { TeamKnown } from "./byTeam";
import { appById, toast } from "./store";
import { activityOf, loadActivity } from "./teamActivity";
import { NO_TEAM, teamIndex, type TeamIndex, type TeamItem } from "./teamFind";
import { blockedWords, loadShelf, shelfOf } from "./teamShelf";
import { shelfOrder } from "./teamShelfLogic";

let last: { scope: string; index: TeamIndex } | null = null;
/** Made when a search first asks for it, and again only when one of its sources changed. Empty in a personal workspace. */
export const teamItems = computed<TeamIndex>(() => {
  const scope = activeTeamScope.value;
  if (!scope) { last = null; return NO_TEAM; }
  const apps = appById.value;
  const index = teamIndex({
    shelf: shelfOrder(shelfOf(scope)?.entries.values() ?? []),
    discussions: indexOf(scope)?.entries.values() ?? [],
    activity: [...(activityOf(scope)?.slots.values() ?? [])].flatMap((s) => (s.entry ? [s.entry] : [])),
    decided: decidedIn(scope)?.things,
    people: peopleHere.value,
    views: [...sharedViews.value.values()].filter((v) => v.scope.key === scope.key),
    me: scope.self?.id,
    app: (id) => ({ name: apps.get(id)?.manifest.name, blocked: blockedWords(apps.get(id)) }),
  }, last?.scope === scope.key ? last.index : undefined);
  last = { scope: scope.key, index };
  return index;
});

/** Who and which apps a phrase about the team may name ("what Priya shared in Canvas"); null in a personal workspace. */
export const teamKnown = computed<(TeamKnown & { /** Who did something with an item here. */ did: ReadonlySet<string> }) | null>(() => {
  const scope = activeTeamScope.value;
  if (!scope) return null;
  return { people: teamItems.value.people, apps: [...appById.value.values()].map((a) => ({ id: a.id, name: a.manifest.name })), me: scope.self?.id, did: new Set(teamItems.value.events.map((e) => e.by.id)) };
});
/** Whether what the team did is here: "looking" until each of its lists has answered, "failed" when one could not be read. */
export const teamRead = computed<"looking" | "ready" | "failed">(() => {
  const scope = activeTeamScope.value, all = scope ? [shelfOf(scope), indexOf(scope), activityOf(scope)].map((x) => x?.status ?? "loading") : [], came = scope && decidedIn(scope);
  // Read again now and then: what was known before stands meanwhile, so only the first time is waited for.
  if (scope) all.push(!came || (came.status === "loading" && !came.at) ? "loading" : came.status === "failed" ? "failed" : "ready");
  return all.includes("loading") ? "looking" : all.includes("failed") ? "failed" : "ready";
});

/** Nothing tells this window of a new decision, so what meetings and polls came to is asked for again after this long. */
const DECIDED_FRESH = 60_000;
/**
 * The search was opened: read what is not here yet, once. A window that hears no changes (`deaf`, the floating launcher) asks for
 * what is new each time it is shown. Nothing that fails is said: what is known is searched.
 */
export function loadTeamItems(deaf = false): void {
  const scope = activeTeamScope.peek();
  if (!scope) return;
  untracked(() => {
    for (const [have, load] of [[shelfOf, loadShelf], [indexOf, loadIndex], [activityOf, loadActivity]] as const) {
      const status = have(scope)?.status;
      if (status !== "loading" && (deaf || status !== "ready")) void load(scope);
    }
    void loadDecided(scope, DECIDED_FRESH);
  });
}

const find = (id: string): { item: TeamItem; scope: CollabScope } | null => {
  const scope = activeTeamScope.peek(), item = teamItems.peek().items.get(id);
  return scope && item ? { item, scope } : null;
};
const gone = (): false => { toast("Mini cannot find that item any more.", { icon: "warn" }); return false; };

/** Open the item as the team's lists do, or say why it cannot be. With `talk`, its discussion beside it, which can also be read without its app. */
export function openTeamItem(id: string, talk = false): boolean {
  const f = find(id);
  if (!f) return gone();
  const { item: i, scope } = f;
  const opened = !i.blocked && openItemOf(i, scope);
  if (talk) { openDiscussion({ ...i, scope }); return true; }
  if (!opened) toast(`${i.title} cannot be opened. ${i.blocked ?? "Its app did not open it."}`, { icon: "warn" });
  return opened;
}

/** Whether this person can discuss it: they may write here, or there is something to read. */
export const canDiscuss = (i: TeamItem): boolean => !!i.discussed || activeTeamScope.peek()?.capabilities.canWrite === true;
export const canLink = (i: TeamItem): boolean => { const scope = activeTeamScope.peek(); return !!scope && untracked(() => linkOf({ ...i, scope })) !== null; };
export function copyTeamLink(i: TeamItem): void { const scope = activeTeamScope.peek(); if (scope) void copyItemLink({ ...i, scope }); }
