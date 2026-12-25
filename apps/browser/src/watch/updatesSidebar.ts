// Page updates in Mini's sidebar, from the worker, where no Browser view may be open. An open view publishes the same rows from the same
// storage (../updatesView.ts, ../sidebar.ts), so the two agree whoever is first.
import { placeUpdates, updateOfNews } from "../core/pageUpdates";
import { updatePublish, type SidebarEntry } from "../core/sidebar";
import { KV, type TabsState } from "../core/types";
import { get } from "./store";
import { readUpdates, type UpdatesCtx } from "./updates";

export async function publishUpdates(ctx: UpdatesCtx): Promise<void> {
  const [news, tabs, icons, listed] = await Promise.all([
    readUpdates(ctx), get<TabsState>(ctx, KV.tabs), get<Record<string, string>>(ctx, KV.icons).catch(() => undefined), ctx.cap("shell.sidebar", "list", {}),
  ]);
  const { upsert, remove } = updatePublish((listed?.entries ?? []) as SidebarEntry[], placeUpdates(news.map(updateOfNews), Array.isArray(tabs?.tabs) ? tabs.tabs : []), icons);
  if (remove.length) await ctx.cap("shell.sidebar", "remove", { ids: remove });
  if (upsert.length) await ctx.cap("shell.sidebar", "upsert", { entries: upsert });
}
