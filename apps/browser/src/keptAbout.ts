// "Kept about this page": opens Notes' panel beside the tab (Notes' view `about`, in the sidebar-panel slot), which
// lists what Notes already keeps about the page and takes a jotted note that links back to it.
//
// This is a place the Browser sends tab data out (docs/design/cross-app-flow.md): the page's address and title go to
// Notes as view params. So it follows the rule of every other exit: a private tab is refused before anything of it is
// read, with the same words, and nothing else of the tab goes along (no id, profile, engine, cookie or page text).
import { mini } from "./mini";
import { tabs } from "./state";
import { quietToast } from "./live";
import { shareData, urlLooksSecret } from "./core/share";

export const KEPT_ABOUT_LABEL = "Kept about this page";
export const KEPT_ABOUT_NOTES_APP = "dev.mini.notes";
export const KEPT_ABOUT_VIEW = "about";

/**
 * What the panel is told about a tab: its address and title, or null for a private tab or a page that is not on the web
 * (`shareData`). The fragment is left out (Notes matches on site and path), and so is the query when the address looks
 * like it carries a password, key or token (`urlLooksSecret`): a note jotted in the panel keeps the address. Pure.
 */
export function keptAboutParams(tab: { url: string; title?: string; private?: boolean } | null | undefined): { url: string; title: string } | null {
  const data = shareData(tab);
  if (!data) return null;
  let url = data.url.replace(/#.*$/, "");
  if (urlLooksSecret(data.url)) {
    try { const u = new URL(data.url); url = `${u.protocol}//${u.host}${u.pathname}`; } catch { return null; }
  }
  return { url, title: data.title ?? url };
}

/** The menu item's action. Refuses a private tab before its address or title is read. */
export function openKeptAbout(tabId: string): void {
  const tab = tabs.value.tabs.find((t) => t.id === tabId);
  if (!tab) return;
  if (tab.private) { quietToast("Private pages are not shared with other apps."); return; }
  const params = keptAboutParams(tab);
  if (!params) { quietToast("Only pages on the web can be looked up in Notes."); return; }
  mini.ui.openView({ app: KEPT_ABOUT_NOTES_APP, view: KEPT_ABOUT_VIEW, slot: "sidebar-panel", params });
}
