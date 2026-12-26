// The Browser's widget actions on their own: a second, small worker (manifest `entry.widgetWorker`, docs/CONTRACT.md § 3.7). A worker
// call loads its whole file before it runs, and the 700 KB of worker.ts cost more than a widget may use, so Mini paused all four.
// worker.ts has these too, for a host that does not know the field. Import nothing here that a widget does not need.
import { readClosed } from "./core/closed";
import { TEAM_PAGES_ROOM } from "./core/teamPages";
import { teamRoomProblem } from "./core/teamRoom";
import { teamWidget } from "./core/teamWidget";
import { KV, type BookmarksState, type HistoryEntry, type TabsState } from "./core/types";
import { readTeamCopy } from "./teamCopy";
import { dataChoices, dataWidget } from "./siteData/widget";
import type { Ctx } from "./watch/worker";
import { updateOfNews } from "./core/pageUpdates";
import { readUpdatesAndWatching } from "./watch/news";
import { recentPagesWidget, tabsWidget, updatesWidget } from "./widgets";

const get = async <T>(ctx: Ctx, key: string): Promise<T | undefined> => ((await ctx.cap("storage.kv", "get", { key })) as { value?: T } | null)?.value ?? undefined;

export default {
  /** The "Open tabs" widget: the same tab list the UI keeps (never private tabs), and whether a closed tab can come back. */
  async "browser.widget.tabs.v1"(_input: unknown, ctx: Ctx) {
    const [tabs, closed] = await Promise.all([get<TabsState>(ctx, KV.tabs), get<unknown>(ctx, KV.closed)]);
    return tabsWidget(tabs, Date.now(), readClosed(closed).length > 0);
  },

  /** The "Recent pages" widget: the newest pages from the stored history (private tabs are never recorded there). */
  async "browser.widget.recent.v1"(_input: unknown, ctx: Ctx) {
    const [history, bookmarks] = await Promise.all([get<HistoryEntry[]>(ctx, KV.history), get<BookmarksState>(ctx, KV.bookmarks)]);
    return recentPagesWidget(history, bookmarks);
  },

  /** The "Team pages" widget: what the person is still to read of the team's pages, from the copy this device keeps. */
  async "browser.widget.team.v1"(_input: unknown, ctx: Ctx) {
    return teamWidget(await readTeamCopy(ctx, TEAM_PAGES_ROOM, teamRoomProblem), Date.now());
  },

  /** The "Page updates" widget. Page words: the manifest has it `reads: "sealed"`, so an agent or another app is asked about first. */
  async "browser.widget.updates.v1"(_input: unknown, ctx: Ctx) {
    const { updates, watching } = await readUpdatesAndWatching(ctx);
    return updatesWidget(updates.map(updateOfNews), watching);
  },

  /** The "Website data" widget, and what it can be set to. The rows are a public page's; which ones the person follows is theirs. */
  "browser.widget.data.v1": (input: { source?: unknown } | undefined, ctx: Ctx) => dataWidget(ctx, input),
  "browser.widget.data.sources.v1": (_input: unknown, ctx: Ctx) => dataChoices(ctx),
};
