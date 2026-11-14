import { owners, pages, takePage } from "./pages";
import { activate, openTab } from "./tabActions";
import { refreshTabs, tabs } from "./state";
import { isWebUrl } from "./core/url";
import { ownerOf } from "./core/ownership";
import { openBrowserView } from "./mini";

/** Initial and warm deliveries use the same path, including adoption of live pages. */
export async function handleViewParams(params: Record<string, unknown>) {
  await refreshTabs();
  const tab = typeof params.tabId === "string"
    ? tabs.value.tabs.find((t) => t.id === params.tabId)
    : tabs.value.tabs.find((t) => t.url === params.url && !t.private && !t.agent);
  if (!tab) {
    if (typeof params.tabId !== "string" && typeof params.url === "string" && isWebUrl(params.url)) await openTab(params.url);
    return;
  }
  await activate(tab.id);
  const owner = ownerOf(owners.value, tab.id, Date.now());
  if (params.moveTab || params.adoptFrom || (owner && params.routedTo === owner) || (!pages.value[tab.id]?.wvId && !owner)) await takePage(tab.id);
  else if (owner && !pages.value[tab.id]?.wvId) openBrowserView({ view: "main", params: { tabId: tab.id, routedTo: owner }, instance: owner });
}
