// The tab groups the team shares: what a press does, and how a group here keeps step with the team's set. What may be shared and what
// is believed is in core/teamGroups.ts; the room is the reading list's (teamPages.ts); the rows are ui/TeamGroups.tsx and the dialog
// that lists what goes is ui/TeamGroupDialog.tsx.
//
// Keeping step is one-way by itself: pages teammates add come here as sleeping tabs. The other way always waits for a press, because
// a group is a place people go on browsing in, and where they went is not the team's to know.
import { computed, effect, signal } from "@preact/signals";
import {
  TEAM_GROUPS_MAX, TEAM_GROUP_PAGES_MAX, arrivals, arrivedWords, canShareGroup, cleanGroupName, follows, groupEntryId, groupPageEntryId, groupsFor, unshared,
  type TeamGroup, type TeamGroupPage, type TeamGroupRow,
} from "./core/teamGroups";
import { addedPages, looked, seenGroupsFrom, untoldPages, type SeenGroups } from "./core/teamGroupNews";
import { choiceEntryId } from "./core/teamPicks";
import { uniqueGroupName } from "./core/groupName";
import { teamOffer, type Offer } from "./core/teamPages";
import type { ShownOffer } from "./core/walkthroughShown";
import type { Group } from "./core/types";
import { mini } from "./mini";
import { dispatch, tabs, uid } from "./state";
import { activate, openTab } from "./tabActions";
import { goToPassage } from "./teamPassages";
import { TEAM_CLOSED, askOfTeam, said, teamGroups, teamHere, teamPagesStatus, teamPlace, teamWhy } from "./teamPages";

/** The dialog is asked about this group. */
/** What the dialog is asked to share: a tab group here, or the pages of a walkthrough (`shown`), which are in no group yet. */
export const teamGroupAsk = askOfTeam<{ groupId: string; shown?: { name: string; offers: readonly ShownOffer[]; left: number; done(): void } }>();

const FULL = `The team has ${TEAM_GROUPS_MAX} shared tab groups already. Stop sharing one, then share this one.`;
const localGroup = (id: string): Group | undefined => tabs.value.groups.find((g) => g.id === id);
/** The team's set that a tab group here follows. */
export const followed = (groupId: string): TeamGroupRow | undefined => (follows(localGroup(groupId), tabs.value.tabs) ? teamGroups.value.find((r) => r.id === groupId) : undefined);

/** What a group's header menu offers, for each group that has something to share. Empty outside a team, or where the person may only look. */
export const shareGroupRows = computed<ReadonlyMap<string, string>>(() => {
  const out = new Map<string, string>();
  if (teamPagesStatus.value !== "ready" || teamPlace.value.readOnly) return out;
  const { groups, tabs: list } = tabs.value;
  for (const g of groups) {
    if (!canShareGroup(g, list)) continue;
    const row = teamGroups.value.find((r) => r.id === g.id), n = unshared(g.id, list, row).offers.length;
    if (n) out.set(g.id, row ? `Share ${n} more with the team…` : "Share group with the team…");
  }
  return out;
});

export function askTeamGroup(groupId: string): void {
  if (shareGroupRows.peek().has(groupId)) teamGroupAsk.value = { groupId };
  else mini.ui.toast(teamPagesStatus.peek() === "ready" ? "This group has nothing to share." : TEAM_CLOSED);
}

/** The profile new tabs of a group open in: the one its tabs use. */
const profileOf = (groupId: string) => tabs.peek().tabs.find((t) => t.group === groupId && !t.private && !t.agent)?.profile;

/**
 * Give the team these pages of a group: the whole set the first time, only more pages after that. Answers why it did not happen, or null.
 * `loose`: the pages are in no tab group here, and stay so until somebody opens the set.
 * The pages go first and the set last, so nobody sees a group before it has its pages.
 */
export async function shareTeamGroup(groupId: string, name: string, offers: readonly ShownOffer[], loose = false): Promise<string | null> {
  const at = teamHere();
  if (!at?.self) return TEAM_CLOSED;
  const g = localGroup(groupId);
  if (!g && !loose) return "That group is gone.";
  const { room, self } = at, by = { id: self.id, name: self.name }, row = teamGroups.peek().find((r) => r.id === groupId);
  if (!row && teamGroups.peek().length >= TEAM_GROUPS_MAX) return FULL;
  if ((row?.pages.length ?? 0) + offers.length > TEAM_GROUP_PAGES_MAX) return `A shared tab group holds up to ${TEAM_GROUP_PAGES_MAX} pages. Untick some.`;
  const now = Date.now(), pages = offers.map((o, i) => ({ id: uid("t"), url: o.url, title: o.title, ...(o.quote ? { quote: o.quote } : {}), at: now + i }));
  const sent: string[] = [];
  try {
    for (const { id, ...p } of pages) {
      const key = groupPageEntryId(groupId, id);
      await room.update(key, { v: 1, ...p, by } satisfies TeamGroupPage);
      sent.push(key);
    }
    if (!row) await room.update(groupEntryId(groupId), { v: 1, name: cleanGroupName(name) || cleanGroupName(g?.name ?? "") || "Tab group", at: now, by } satisfies TeamGroup);
  } catch (e) {
    // Half a group is worse than none: what went is taken back, as far as the connection allows.
    if (!row) await Promise.allSettled(sent.map((key) => room.remove(key)));
    return teamWhy(e, row && sent.length ? `${sent.length} of ${pages.length} pages were shared.` : "The group was not shared.", FULL);
  }
  // From here on the group keeps step. Its own pages count as handed over, so they do not come back as second tabs.
  if (g) await dispatch({ type: "teamPages", groupId, pages: [...(row?.pages ?? []), ...pages], now: Date.now(), ...(followed(groupId) ? {} : { follow: true as const }) });
  const words = row ? `Shared ${pages.length === 1 ? "1 more page" : `${pages.length} more pages`} with the team.` : `Shared “${cleanGroupName(name) || g?.name || "Tab group"}” with the team.`;
  mini.ui.toast(sent.some((key) => room.get(key)?.pending) ? `${words} The team sees it when you’re back online.` : words);
  return null;
}

/** Put one page in a group the team shares already. Whoever has the group open gets it there, this person too. Answers why it did not happen, or null. */
export async function addToTeamGroup(groupId: string, offer: Offer, title: string): Promise<string | null> {
  const at = teamHere();
  if (!at?.self) return TEAM_CLOSED;
  // The dialog may have stood open a while: a group that is gone is not made again by adding to it.
  const row = teamGroups.peek().find((r) => r.id === groupId);
  if (!row) return "That tab group is no longer shared. Pick another.";
  if (row.pages.length >= TEAM_GROUP_PAGES_MAX) return `“${row.name}” is full (${TEAM_GROUP_PAGES_MAX} pages). Pick another.`;
  if (!groupsFor([row], offer.url).open.length) return `That page is in “${row.name}” already.`;
  // Its title goes through the same cleaning as the page's own.
  const named = teamOffer({ url: offer.url, title }), key = groupPageEntryId(groupId, uid("t"));
  try {
    await at.room.update(key, { v: 1, url: offer.url, title: typeof named === "object" ? named.title : "", at: Date.now(), by: { id: at.self.id, name: at.self.name } } satisfies TeamGroupPage);
  } catch (e) { return teamWhy(e, "That page was not added.", "The team’s list is full. Remove some pages, then add this one."); }
  said(at.room, key, `Added to “${row.name}”.`);
  return null;
}

/** Open the team's set as a tab group here, or go to the one that follows it already. Nothing loads but the page that comes in front. */
export async function openTeamGroup(row: TeamGroupRow, viewerId?: string): Promise<void> {
  if (!row.pages.length) { mini.ui.toast("Nobody has a page in this group now."); return; }
  try {
    const was = localGroup(row.id), inIt = tabs.peek().tabs.filter((t) => t.group === row.id && !t.snoozedUntil);
    if (follows(was, tabs.peek().tabs) && inIt[0]) { await activate(inIt.reduce((a, b) => (b.lastActive > a.lastActive ? b : a)).id); return; }
    const viewer = tabs.peek().tabs.find((t) => t.id === viewerId);
    const profile = profileOf(row.id) ?? (viewer && !viewer.private && !viewer.agent ? viewer.profile : undefined);
    await dispatch(
      { type: "createGroup", id: row.id, name: uniqueGroupName(row.name, tabs.peek().groups.filter((g) => g.id !== row.id).map((g) => g.name)), ifMissing: true },
      { type: "teamPages", groupId: row.id, pages: row.pages, follow: true, now: Date.now(), ...(profile ? { profile } : {}) },
    );
    const first = tabs.peek().tabs.find((t) => t.group === row.id);
    if (first) await activate(first.id);
  } catch { mini.ui.toastError("Couldn’t open that group. Try again."); }
}

/** Open one page of the set, in the tab of the group that has it when there is one, at the words shown on it. */
export async function openTeamGroupPage(row: TeamGroupRow, { url, quote }: { url: string; quote?: string }): Promise<void> {
  const key = (u: string) => { const o = teamOffer({ url: u, title: "" }); return typeof o === "object" ? o.url : ""; };
  const open = tabs.peek().tabs.find((t) => t.group === row.id && !t.snoozedUntil && key(t.url) === url);
  try {
    let tab = open?.id;
    if (tab) await activate(tab); else tab = await openTab(url, {});
    if (quote) await goToPassage(tab, quote);
  } catch { mini.ui.toastError("Couldn’t open that page. Try again."); }
}

/** Take a page the person added out of the team's set. Tabs that are open stay. */
export async function removeTeamGroupPage(groupId: string, page: string): Promise<string | null> {
  const at = teamHere();
  if (!at) return TEAM_CLOSED;
  try { await at.room.remove(groupPageEntryId(groupId, page)); return null; } catch (e) { return teamWhy(e, "That page was not removed."); }
}
/** Stop sharing: the set goes with every page in it, the set first so that nobody sees it empty out. Everyone keeps the tabs they have. */
export async function stopTeamGroup(groupId: string): Promise<string | null> {
  const at = teamHere();
  if (!at) return TEAM_CLOSED;
  const { room } = at;
  try {
    if (room.get(groupEntryId(groupId))) await room.remove(groupEntryId(groupId));
  } catch (e) { return teamWhy(e, "The group is still shared."); }
  await Promise.allSettled(room.entries().filter((e) => e.id.startsWith(`t:${groupId}:`) || e.id === choiceEntryId(groupId)).map((e) => room.remove(e.id)));
  await dispatch({ type: "leaveTeam", groupId });
  return null;
}

// ---------------------------------------------------------------- what is new, kept on this computer

const SEEN_KEY = "browser.teamGroupsSeen", SEEN_MAX = 200, LOOKED_KEY = "browser.teamGroupsLooked";
/** The shared groups the person has seen on the list. Null until it was read, so nothing is called new before that is known. */
const seen = signal<ReadonlySet<string> | null>(null);
/** The groups teammates shared that the person has neither seen on the list nor opened here. */
export const newTeamGroups = computed<readonly TeamGroupRow[]>(() => {
  const known = seen.value;
  return known ? teamGroups.value.filter((r) => !r.mine && !known.has(r.id) && !localGroup(r.id)) : [];
});
/** The pages the person has seen in each group. Null until it was read. */
const lookedAt = signal<SeenGroups | null>(null);
type Added = { row: TeamGroupRow; pages: TeamGroupRow["pages"] };
const added = (find: (row: TeamGroupRow, all: SeenGroups) => TeamGroupRow["pages"]) => computed<readonly Added[]>(() => {
  const all = lookedAt.value;
  return all ? teamGroups.value.map((row) => ({ row, pages: find(row, all) })).filter((x) => x.pages.length) : [];
});
/** The pages teammates added to a group since the person last looked into it. */
export const teamGroupAdded = added(addedPages);
/** Of those, what the list has not pointed out yet, for the new tab page. */
export const teamGroupUntold = added(untoldPages);
function look(rows: readonly TeamGroupRow[], into: boolean): void {
  const all = lookedAt.peek(), next = all && looked(all, rows, into);
  if (!all || !next || next === all) return;
  lookedAt.value = next;
  void mini.kv.set(LOOKED_KEY, next).catch(() => { /* they count as new once more after a restart */ });
}
/** The person has these groups' pages in front of them. */
export const lookIntoGroups = (rows: readonly TeamGroupRow[]): void => look(rows, true);

/** Everything on the list now has been seen. */
export function seeTeamGroups(): void {
  look(teamGroups.peek(), false);
  const known = seen.peek() ?? new Set<string>(), fresh = teamGroups.peek().filter((r) => !known.has(r.id));
  if (!fresh.length) return;
  const next = [...known, ...fresh.map((r) => r.id)].slice(-SEEN_MAX);
  seen.value = new Set(next);
  void mini.kv.set(SEEN_KEY, next).catch(() => { /* the line shows once more after a restart */ });
}

/** Hand over what teammates added since, to every group here that follows a set. Every view does this; the tab list takes each page once. */
export function startTeamGroups(): () => void {
  void Promise.resolve(mini.kv.get<unknown>(SEEN_KEY)).catch(() => undefined).then((v) => {
    seen.value = new Set([...(Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : []), ...(seen.peek() ?? [])]);
  });
  void Promise.resolve(mini.kv.get<unknown>(LOOKED_KEY)).catch(() => undefined).then((v) => { lookedAt.value ??= seenGroupsFrom(v); });
  return effect(() => {
    const { groups, tabs: list } = tabs.value;
    // In a group that is among the tabs here, a page is seen when it comes.
    if (lookedAt.value) lookIntoGroups(teamGroups.value.filter((row) => followed(row.id)));
    for (const row of teamGroups.value) {
      const g = groups.find((x) => x.id === row.id), pages = g ? arrivals(g, row, list) : [];
      if (g && pages.length) void hand(row, g, pages.filter((p) => !p.mine));
    }
  });
}
async function hand(row: TeamGroupRow, g: Group, news: TeamGroupRow["pages"]): Promise<void> {
  const now = Date.now(), profile = profileOf(row.id);
  await dispatch({ type: "teamPages", groupId: row.id, pages: row.pages, now, ...(profile ? { profile } : {}) });
  // Another view may have been first: only the one whose tabs were kept says so.
  const came = news.filter((p) => tabs.peek().tabs.some((t) => t.id === `tm_${p.id}` && t.openedAt === now));
  if (came.length && document.visibilityState === "visible") mini.ui.toast(arrivedWords(came, g.name));
}
