// Tab operations shared by the main view and the sidebar view.
import { useEffect } from "preact/hooks";
import { KV } from "./core/types";
import { INTERNAL_SCHEME, isInternal } from "./core/url";
import { mini } from "./host";
import { closePage, navigate, overlays, sleepTab } from "./pages";
import { activeTab, dispatch, homeUrl, instanceId, tabs, uid } from "./state";

const isSidebar = () => mini.init?.view.id === "sidebar";

/** Ask the main view the person last used to show `tabId` (sidebar -> main), or open one. */
export async function requestShow(tabId: string) {
  const focus = await mini.kv.get<{ instance: string; at: number }>(KV.focus);
  if (focus && Date.now() - focus.at < 6000) await mini.kv.set(KV.nav, { target: focus.instance, tabId, n: Date.now() });
  else mini.ui.openView({ view: "main", slot: "pane", params: { tabId } });
}

export async function openTab(url: string, opts: { private?: boolean; after?: string; activate?: boolean; group?: string | null } = {}) {
  const id = uid("t");
  await dispatch({ type: "open", id, url, private: !!opts.private, after: opts.after, group: opts.group, activate: opts.activate ?? true, now: Date.now() });
  if (isSidebar()) await requestShow(id);
  return id;
}

export const newTab = (opts: { private?: boolean } = {}) => openTab(INTERNAL_SCHEME + "newtab", { private: opts.private });
export const newHomeTab = () => openTab(homeUrl());

export async function activate(id: string) {
  await dispatch({ type: "activate", id, now: Date.now() });
  if (isSidebar()) await requestShow(id);
}

export async function closeTab(id: string) {
  const t = tabs.value.tabs.find((x) => x.id === id);
  if (!t) return;
  await dispatch({ type: "close", id });
  await closePage(id);
  if (isSidebar() && tabs.value.activeId) await requestShow(tabs.value.activeId);
}

export async function duplicateTab(id: string) {
  const t = tabs.value.tabs.find((x) => x.id === id);
  if (t) await openTab(t.url, { private: t.private, after: id, group: t.group });
}

export const pinTab = (id: string, pinned: boolean) => dispatch({ type: "pin", id, pinned });
export const sleepNow = (id: string) => sleepTab(id);
export const reopenOrNavigate = (id: string, url: string) => (isInternal(url) ? dispatch({ type: "update", id, patch: { url } }) : navigate(id, url));

export async function addToNewGroup(tabId: string, name = "New group") {
  await dispatch({ type: "createGroup", id: uid("g"), name, tabId });
}

/** Registers an open popover so native webviews step aside while it is shown. */
export function useOverlay(open: boolean) {
  useEffect(() => {
    if (!open) return;
    overlays.value = overlays.value + 1;
    return () => { overlays.value = Math.max(0, overlays.value - 1); };
  }, [open]);
}

export { instanceId };

/** Copy text; falls back to a hidden textarea when the Clipboard API is blocked in the sandbox. */
export async function copyText(text: string): Promise<boolean> {
  try { await navigator.clipboard.writeText(text); return true; } catch { /* fall through */ }
  try {
    const ta = document.createElement("textarea");
    ta.value = text; ta.style.cssText = "position:fixed;opacity:0;left:-999px";
    document.body.appendChild(ta); ta.select();
    const ok = document.execCommand("copy");
    ta.remove();
    return ok;
  } catch { return false; }
}
