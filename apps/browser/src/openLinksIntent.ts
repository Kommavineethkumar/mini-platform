// `open.links` (CONTRACT § 3.8; docs/design/open-links.md): another app hands the Browser several links, and they open as one tab group
// named after what they came from: the first page in front, the others asleep until visited. While the lab is on, the group keeps the
// way back (groupBack.ts), and opening links from the same place again brings that group forward with only the links it lacks.
//
// The data comes from another app, so it is read with `parseOpenLinks` and only the app Mini names as the sender (`from`) is ever gone
// back to. The person's press is never lost: with the lab off, or from a sender Mini does not name, the links open as a plain group.
// Tabs open elsewhere are left alone, nothing opens in a private tab, and an agent's tabs are never touched. An organisation's site
// rules hold as for any tab: a page they stop shows its card when it is visited (orgPolicy.ts).
import { OPEN_LINKS_INTENT, OPEN_LINKS_MAX, parseOpenLinks, type OpenLink } from "@mini/sdk";
import { bookmarkUrlKey } from "./core/bookmarks";
import { pageHash, readGroupFrom, sameGroupFrom, type GroupFrom } from "./core/groupFrom";
import { groupNameLine } from "./core/sidebar";
import type { Tab } from "./core/types";
import { CLOSE_UNDO_MS } from "./closeUndo";
import { openLinksOn } from "./groupBack";
import { quietToast } from "./live";
import { mini } from "./mini";
import { dispatch, refreshTabs, tabs } from "./state";
import { closeGroupTabs, openPagesAsGroup, openTab } from "./tabActions";
import { handleViewParams } from "./viewHandoff";
import { APP_ID } from "./widgets";

const count = (n: number) => `${n} ${n === 1 ? "page" : "pages"}`;

/** A group's own tabs that are there to go to: an agent's, a private or a snoozed one is not. */
const membersOf = (groupId: string): Tab[] => tabs.peek().tabs.filter((t) => t.group === groupId && !t.private && !t.agent && !t.peek && !t.snoozedUntil);

/**
 * The links the group has no tab for. A tab counts for a link when it shows its page, or was opened for it: many addresses send you on
 * to another one, and the person may have read on from there.
 */
function missing(links: readonly OpenLink[], members: readonly Tab[], from: GroupFrom | undefined): OpenLink[] {
  const shown = new Set(members.map((t) => bookmarkUrlKey(t.url))), ids = new Set(members.map((t) => t.id));
  return links.filter((l) => !shown.has(bookmarkUrlKey(l.url)) && !ids.has(from?.pages?.[pageHash(l.url)] ?? ""));
}

/** Say what opened, with an Undo that closes just those tabs, except one the person has pinned or moved out since. */
function sayOpened(text: string, ids: readonly string[], groupId: string, made: boolean): void {
  quietToast(text, ids.length ? {
    label: "Undo",
    run: () => {
      void closeGroupTabs(groupId)(ids).then(async ({ closed }) => {
        if (!closed.length) { mini.ui.toastError("Those tabs couldn't be closed just now."); return; }
        // The group this press made goes with its last tab, as "Close group" does.
        if (made && !tabs.peek().tabs.some((t) => t.group === groupId)) await dispatch({ type: "removeGroup", id: groupId });
      });
    },
  } : undefined, CLOSE_UNDO_MS);
}

/** One at a time, in order: a second press right behind the first finds the group the first one made. */
let queue: Promise<void> = Promise.resolve();

export function handleOpenLinksIntent(i: { intent: string; data: unknown; from?: unknown }): Promise<void> {
  if (i.intent !== OPEN_LINKS_INTENT) return Promise.resolve();
  queue = queue.then(() => open(i)).catch((e) => { mini.ui.toastError(`Couldn't open the links. ${(e as Error).message}`); });
  return queue;
}

async function open(i: { data: unknown; from?: unknown }): Promise<void> {
  const ask = parseOpenLinks(i.data);
  if (!ask) { quietToast("There were no web links to open."); return; }
  await refreshTabs().catch(() => {}); // this view's own list is good enough when storage does not answer
  const from = openLinksOn.peek() && ask.back && typeof i.from === "string" && i.from !== APP_ID
    ? readGroupFrom({ appId: i.from, view: ask.back.view, params: ask.back.params, title: ask.title }) : undefined;
  const group = from && tabs.peek().groups.find((g) => sameGroupFrom(g.from, from));
  const left = ask.left ? ` ${ask.left} more ${ask.left === 1 ? "link was" : "links were"} left out: at most ${OPEN_LINKS_MAX} open at once.` : "";
  const members = group ? membersOf(group.id) : [];

  if (from && group && members.length) {
    // What it is called now, and the tabs it already knows.
    const known: GroupFrom = { ...from, ...(group.from?.pages ? { pages: group.from.pages } : {}) };
    const more = missing(ask.links, members, group.from);
    const added = more.length ? await openPagesAsGroup({ name: group.name, pages: more, into: group.id, from: known, viewerId: members[0]?.id }) : null;
    if (!added && known.title !== group.from?.title) await dispatch({ type: "setGroupFrom", id: group.id, from: known });
    const front = tabs.peek().activeId, show = members.find((t) => t.id === front) ?? members.reduce((a, b) => (b.lastActive > a.lastActive ? b : a));
    await handleViewParams({ tabId: show.id }); // a tab another pane shows comes forward there
    if (added?.ids.length) sayOpened(`Added ${count(added.ids.length)} to ${groupNameLine(group.name)}.${left}`, added.ids, group.id, false);
    else if (left) quietToast(left.trim());
    return;
  }

  const only = ask.links.length === 1 ? ask.links[0] : undefined;
  if (only && !group) { await openTab(only.url); return; }
  const { ids, groupId, name } = await openPagesAsGroup({ name: ask.title, pages: ask.links, front: true, ...(from ? { from } : {}), ...(group ? { into: group.id } : {}) });
  // The first message of a new group also says where the way back is; what was left out is the more useful second sentence.
  const back = from && !group && !left ? " The “…” menu takes you back." : "";
  if (ids.length) sayOpened(`Opened ${count(ids.length)} in ${groupNameLine(name)}.${left}${back}`, ids, groupId, !group);
}
