// "Kept about this page": opens Notes' panel beside the tab (Notes' view `about`, in the sidebar-panel slot), which
// lists what Notes already keeps about the page and takes a jotted note that links back to it.
//
// This is a place the Browser sends tab data out (docs/design/cross-app-flow.md): the page's address and title go to
// Notes as view params. So it follows the rule of every other exit: a private tab is refused before anything of it is
// read, with the same words, and nothing else of the tab goes along (no id, profile, engine, cookie or page text).
import { effect } from "@preact/signals";
import { mini } from "./mini";
import { tabs } from "./state";
import { quietToast } from "./live";
import { shareData, urlLooksSecret } from "./core/share";

export const KEPT_ABOUT_LABEL = "Where you used this page";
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
  follow.last = JSON.stringify(params);
  startFollowing();
}

// ---------------------------------------------------------------- following the tab in front
// Once the person opened the panel from here, it follows the tab in front: another page in the same tab, or another tab, and
// the open panel is told the new page (debounced, so a run of redirects asks once). The shell hands it over only while the
// panel is open (`openView` with `ifOpen`): it never opens the panel again, and never takes the focus. A private tab is
// passed over before its address or title is read, as above: the panel keeps the last page it was told. So is a page not on
// the web (the start page, history), which has nothing to look up.

/** How long the tab in front must stay on one page before the panel is told about it. */
export const KEPT_ABOUT_FOLLOW_MS = 400;

const follow: { on: boolean; last: string; timer: ReturnType<typeof setTimeout> | undefined; stop: (() => void) | undefined } = { on: false, last: "", timer: undefined, stop: undefined };

/** The params the panel would be told for the tab in front, or null to tell it nothing. Reads `private` before anything else. */
export function followParams(tab: { url: string; title?: string; private?: boolean } | null | undefined): { url: string; title: string } | null {
  if (!tab || tab.private) return null;
  return keptAboutParams(tab);
}

function tellPanel(): void {
  follow.timer = undefined;
  const { tabs: list, activeId } = tabs.peek() as { tabs: { id: string; url: string; title?: string; private?: boolean }[]; activeId?: string };
  const params = followParams(list.find((t) => t.id === activeId));
  if (!params) return;
  const key = JSON.stringify(params);
  if (key === follow.last) return;
  follow.last = key;
  try { mini.ui.openView({ app: KEPT_ABOUT_NOTES_APP, view: KEPT_ABOUT_VIEW, slot: "sidebar-panel", params, ifOpen: true }); } catch { /* outside the shell */ }
}

function startFollowing(): void {
  if (follow.on) return;
  follow.on = true;
  follow.stop = effect(() => {
    void tabs.value;
    if (follow.timer) clearTimeout(follow.timer);
    follow.timer = setTimeout(tellPanel, KEPT_ABOUT_FOLLOW_MS);
  });
}

/** Tests: forget that the panel was opened, and stop following. */
export function resetKeptAboutFollow(): void {
  follow.stop?.();
  if (follow.timer) clearTimeout(follow.timer);
  follow.on = false; follow.last = ""; follow.timer = undefined; follow.stop = undefined;
}
