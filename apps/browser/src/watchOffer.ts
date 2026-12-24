// "Tell me when this page changes…" in the Browser's menu: hands the page's address and title to Recipes, which keeps the watch,
// its schedule and the list of watched pages (apps/recipes/src/ui/WatchSheet.tsx). Nothing starts until the person presses Start
// there. A private tab's page is never handed on, nor is one an agent has open.
import type { Tab } from "./core/types";
import { isWebUrl } from "./core/url";
import { mini } from "./mini";

export const canWatch = (tab: Tab | null | undefined): tab is Tab => !!tab && !tab.private && !tab.agent && !tab.peek && isWebUrl(tab.url);

export function offerWatch(tab: Tab | null | undefined): boolean {
  if (!canWatch(tab)) return false;
  mini.ui.openView({ app: "dev.mini.recipes", view: "main", slot: "pane", params: { tab: "routines", watch: { url: tab.url, title: tab.name || tab.title, at: Date.now() } } });
  return true;
}
