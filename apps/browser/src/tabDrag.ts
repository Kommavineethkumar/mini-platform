import { mini, setTabDrag, type DragTab } from "./mini";
import { takePage } from "./pages";
import { dispatch, instanceId, refreshTabs, tabs } from "./state";
import { activate } from "./tabActions";
import { pageTitle } from "./core/url";
import type { Tab } from "./core/types";

export const TAB_MIME = "application/x-mini-browser-tab";
export function startTabDrag(event: DragEvent, tab: Tab) {
  if (!event.dataTransfer) return;
  // A private tab's address and title stay out of the payload too: any app can read the drag data, and the shell only needs the ids to move the tab.
  const payload: DragTab = { appId: mini.app.id, tabId: tab.id, url: tab.private ? "" : tab.url, title: tab.private ? "" : pageTitle(tab), sourceInstance: instanceId() };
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
/** The keyboard's way to what a drop does: put a tab right before (or after) another one. False when either has gone meanwhile. */
export async function moveTabBeside(id: string, beside: string, after: boolean): Promise<boolean> {
  await refreshTabs();
  const all = tabs.value.tabs, rest = all.filter((t) => t.id !== id), at = rest.findIndex((t) => t.id === beside);
  if (at < 0 || rest.length === all.length) return false;
  await dispatch({ type: "moveTo", id, order: after ? at + 1 : at });
  return true;
}
export async function dropTab(event: DragEvent, before?: string) {
  const raw = event.dataTransfer?.getData(TAB_MIME);
  if (!raw) return;
  event.preventDefault(); event.stopPropagation(); endTabDrag();
  let payload: Partial<DragTab>;
  try { payload = JSON.parse(raw); } catch { return; }
  if (!payload || payload.appId !== mini.app.id || typeof payload.tabId !== "string" || before === payload.tabId) return;
  await refreshTabs();
  const tab = tabs.value.tabs.find((t) => t.id === payload.tabId);
  if (!tab) return;
  if (before) {
    const target = tabs.value.tabs.find((t) => t.id === before);
    if (!target) return; // The specific row the person dropped on is gone.
    await dispatch({ type: "moveTo", id: tab.id, order: tabs.value.tabs.filter((t) => t.id !== tab.id).findIndex((t) => t.id === before), groupId: target.group });
  }
  await activate(tab.id);
  await takePage(tab.id);
}
