// Choosing one of the team's items to put in words (docs/design/collaboration-framework.md, "Putting an item in what you write"): which
// items there are, and which of them the typed letters name. What is sent for one is in itemThreadLogic.ts. The list under "#" (frame/MentionList.tsx) and the
// one an app asks for (frame/ItemPick.tsx) are both this one.
import { untracked } from "@preact/signals";
import type { CollabScope } from "@mini/types";
import { appWords, discussionEntryId } from "@mini/types/itemDiscussion";
import { activeTeamScope, indexOf, loadIndex } from "./itemDiscussions";
import { linkOf } from "./itemLinks";
import { peopleHere } from "./peopleHere";
import { sharedViews, viewsOnShow } from "./sharedItems";
import { appById } from "./store";
import { NO_TEAM, nameFits, teamIndex, teamSub, type TeamItem } from "./teamFind";
import { blockedWords, loadShelf, shelfOf } from "./teamShelf";
import { shelfOrder } from "./teamShelfLogic";

/** An item as it is offered: its link, what it is called, its app in words, and why it is in the list. */
export interface TeamPick { id: string; appId: string; title: string; app: string; sub: string; link: string }

/**
 * What a person would mean, the likeliest first: what is open here, what teammates have open, the open discussions with the latest
 * comment first, and the shelf in its own order. Settled discussions are left out, unless the item is there for another reason.
 */
function itemsIn(scope: CollabScope): TeamItem[] {
  if (scope.kind === "personal" || !scope.capabilities.canRead) return [];
  const apps = appById.value, app = (id: string) => ({ name: apps.get(id)?.manifest.name, blocked: blockedWords(apps.get(id)) });
  const here = viewsOnShow.value.filter((v) => v.scope.key === scope.key);
  const { items } = teamIndex({
    shelf: shelfOrder(shelfOf(scope)?.entries.values() ?? []),
    discussions: [...(indexOf(scope)?.entries.values() ?? [])].filter((e) => !e.resolved),
    activity: [],
    // Who is here is known for the place on screen alone.
    people: activeTeamScope.value?.key === scope.key ? peopleHere.value : [],
    views: [...sharedViews.value.values()].filter((v) => v.scope.key === scope.key),
    me: scope.self?.id, app,
  }, NO_TEAM);
  const out = new Map<string, TeamItem>();
  for (const v of here) {
    const id = discussionEntryId(v.appId, v.key), { name, blocked } = app(v.appId), had = items.get(id);
    out.set(id, had ? { ...had, open: had.open ?? "open here" } : { id, appId: v.appId, viewId: v.viewId, key: v.key, title: v.title, open: "open here", ...(name ? { app: name } : {}), ...(blocked ? { blocked } : {}) });
  }
  for (const i of items.values()) if (i.open && !out.has(i.id)) out.set(i.id, i);
  for (const i of items.values()) if (!out.has(i.id)) out.set(i.id, i);
  return [...out.values()];
}

/** Up to `limit` items of `scope` whose name fits `query`; all kinds for none. `except`: the item that is written about. Reads signals. */
export function teamPicks(scope: CollabScope, query: string, limit: number, except?: { appId: string; key: string }): TeamPick[] {
  const not = except && discussionEntryId(except.appId, except.key), now = Date.now();
  const ranked = itemsIn(scope).flatMap((i) => { const at = i.id === not ? null : nameFits(i.title, query); return at === null ? [] : [{ i, at }]; }).sort((a, b) => a.at - b.at);
  const out: TeamPick[] = [];
  for (const { i } of ranked) {
    if (out.length >= limit) break;
    const link = linkOf({ ...i, scope });
    if (link) out.push({ id: i.id, appId: i.appId, title: i.title, app: i.app ?? appWords(i.appId), sub: teamSub(i, now), link });
  }
  return out;
}

/** Read the shelf and the discussions of `scope` when they are not here yet. */
export function loadPicks(scope: CollabScope): void {
  if (scope.kind === "personal") return;
  untracked(() => {
    for (const [have, load] of [[shelfOf, loadShelf], [indexOf, loadIndex]] as const) {
      const status = have(scope)?.status;
      if (status !== "loading" && status !== "ready") void load(scope);
    }
  });
}
/** Where that reading is: still under way, or not everything could be read. Reads signals. */
export function picksStatus(scope: CollabScope): "loading" | "failed" | "ready" {
  const all = [shelfOf(scope)?.status ?? "loading", indexOf(scope)?.status ?? "loading"];
  return all.includes("loading") ? "loading" : all.includes("failed") ? "failed" : "ready";
}
