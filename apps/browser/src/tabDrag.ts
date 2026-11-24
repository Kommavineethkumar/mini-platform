import { mini, setTabDrag, type DragTab } from "./mini";
import { takePage } from "./pages";
import { dispatch, instanceId, refreshTabs, tabs } from "./state";
import { activate } from "./tabActions";
import { pageTitle } from "./core/url";
import type { Tab } from "./core/types";

export const TAB_MIME = "application/x-mini-browser-tab";
export function startTabDrag(event: DragEvent, tab: Tab) {
  if (!event.dataTransfer) return;
  const payload: DragTab = { appId: mini.app.id, tabId: tab.id, url: tab.url, title: pageTitle(tab), sourceInstance: instanceId() };
  event.dataTransfer.effectAllowed = "move";
  event.dataTransfer.setData(TAB_MIME, JSON.stringify(payload));
  // A private tab's address stays out of the drag data other apps can read.
  if (!tab.private) { event.dataTransfer.setData("text/plain", tab.url); event.dataTransfer.setData("text/uri-list", tab.url); }
  setTabDrag({ active: true, tab: payload });
}
export const endTabDrag = () => setTabDrag({ active: false });
export function allowTabDrop(event: DragEvent) {
  if (event.dataTransfer?.types.includes(TAB_MIME)) { event.preventDefault(); event.dataTransfer.dropEffect = "move"; }
}
export async function dropTab(event: DragEvent, before?: string) {
  const raw = event.dataTransfer?.getData(TAB_MIME);
  if (!raw) return;
  event.preventDefault(); event.stopPropagation(); endTabDrag();
  let payload: Partial<DragTab>;
  try { payload = JSON.parse(raw); } catch { return; }
  if (!payload || payload.appId !== mini.app.id || typeof payload.tabId !== "string") return;
  await refreshTabs();
  const tab = tabs.value.tabs.find((t) => t.id === payload.tabId);
  if (!tab) return;
  if (before && before !== tab.id) {
    const target = tabs.value.tabs.find((t) => t.id === before);
    if (target) await dispatch({ type: "moveTo", id: tab.id, order: tabs.value.tabs.filter((t) => t.id !== tab.id).findIndex((t) => t.id === before), groupId: target.group });
  }
  await activate(tab.id);
  await takePage(tab.id);
}
