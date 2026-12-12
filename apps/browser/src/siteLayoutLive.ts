// Layout editor, phase 3, wired to the Browser (docs/design/layout-editor/PHASE3.md). Two jobs:
//
// APPLY: the shell tells the Browser frame what applies to websites (`layoutEdit.sites`, proposed); every page of an ordinary tab gets
//   its site's sheet through `host.webview` eval when it commits, finishes loading, or changes title/URL in place (SPA navigation), and
//   again whenever what applies changes. The script checks the page is still at the site first.
// EDIT:  the shell's messages for the page (`layoutEdit.page {msg}`, proposed) go to a PageEditRelay on the active tab's page; what it
//   validates comes back to the shell as `layoutEdit.page {site, msg}`. Never as the Browser's own `layoutEdit.*`: the shell files
//   those under the Browser's app id, which would save a website's edits as edits to the Browser's chrome.
import { computed, effect, signal } from "@preact/signals";
import type { LayoutEditFromApp, LayoutEditToApp } from "@mini/types/layoutEdit";
import { activeTab, tabs } from "./state";
import { evalIn, pages } from "./pages";
import { wv, type WebviewEvent } from "./webview";
import { mini } from "./mini";
import { postShell } from "./shell";
import { applyScript, cssForUrl, overridesForUrl, parseApplyReply, parseSitesMessage, siteKey, tabGetsLayout, type SiteMap } from "./siteLayout";
import { PageEditRelay } from "./siteLayoutRelay";

/** What applies to websites now (validated, workspace rule applied). */
export const sites = signal<SiteMap>({});

/** What each page was last given, by webview id ("" = nothing). */
const given = new Map<string, string>();

const tabOf = (wvId: string) => {
  for (const [tabId, info] of Object.entries(pages.peek())) if (info.wvId === wvId) return tabs.peek().tabs.find((t) => t.id === tabId);
  return undefined;
};

/** The latest URL a page's own events reported (the tab record catches up asynchronously, pages.ts `dispatch`). */
const eventUrl = new Map<string, string>();
/** Where a tab's page is, as the Browser knows it: its view's latest event URL, else the tab record. */
function urlOf(tabId: string): string | undefined {
  const tab = tabs.peek().tabs.find((t) => t.id === tabId);
  const wvId = pages.peek()[tabId]?.wvId;
  return (wvId && eventUrl.get(wvId)) || tab?.url;
}

const applying = new Map<string, Promise<void>>();

/** Bring one page up to date. Order its writes and read the desired sheet after the previous one answers. */
export async function applyToPage(tabId: string): Promise<void> {
  const wvId = pages.peek()[tabId]?.wvId;
  if (!wvId) return;
  const next = (applying.get(wvId) ?? Promise.resolve()).then(() => applyCurrentSheet(tabId, wvId));
  applying.set(wvId, next);
  try { await next; }
  finally { if (applying.get(wvId) === next) applying.delete(wvId); }
}

async function applyCurrentSheet(tabId: string, wvId: string): Promise<void> {
  const tab = tabs.peek().tabs.find((t) => t.id === tabId);
  if (!tab || pages.peek()[tabId]?.wvId !== wvId || relay?.tabId === tabId) return; // an edit session owns the sheet while it lasts
  const url = urlOf(tabId);
  const key = siteKey(url);
  const css = tabGetsLayout(tab) && key ? cssForUrl(sites.peek(), url) : "";
  if (!key || (!css && !given.get(wvId))) return;
  try {
    const r = parseApplyReply(await evalIn(tabId, applyScript(key, css)));
    if (r && r.key === key && pages.peek()[tabId]?.wvId === wvId) given.set(wvId, r.applied ? css : "");
  } catch { /* a page that is navigating or blocks scripts: the next event tries again */ }
}
const applyAll = () => { for (const t of tabs.peek().tabs) void applyToPage(t.id); };

export function onPageEvent(e: WebviewEvent) {
  if (e.event === "closed") { given.delete(e.id); eventUrl.delete(e.id); if (relay && pages.peek()[relay.tabId]?.wvId === e.id) void endSession(relay.tabId); return; }
  // `loading` with `loading: false` is how some engines say a load finished (pages.ts `isLoadFinished`).
  const finished = e.event === "loading" && e.loading === false;
  if (e.event !== "navigated" && e.event !== "loaded" && e.event !== "title" && !finished) return;
  if (e.url) eventUrl.set(e.id, e.url);
  // A new document starts with no sheet of ours.
  if (e.event === "navigated" && e.loading !== false) given.delete(e.id);
  const tab = tabOf(e.id);
  if (tab) void applyToPage(tab.id);
}

/** Edits saved for the site of `url` (for the page menu). */
export const siteEditCount = (url: string) => Object.keys(overridesForUrl(sites.value, url)).length;
export const activeSite = computed(() => { const t = activeTab.value; return t && tabGetsLayout(t) ? siteKey(t.url) : null; });

/** "Revert this site": the shell owns the store, so the Browser asks it (proposed `layoutEdit.siteRevert`). */
export function revertSite(site: string) { postShell({ type: "layoutEdit.siteRevert", site }); }
/** "Change This Site's Layout…" (flow BRW-23): the shell starts the same edit mode as ⇧⌘E, in Pane scope on this pane, and the session
 *  reaches the active page as for any other start. */
export function editSite() { postShell({ type: "layoutEdit.siteEdit" }); }

// ---------------------------------------------------------------- edit sessions

let relay: (PageEditRelay & { tabId: string }) | null = null;
let runtimeSource: () => Promise<string> = () => Promise.reject(new Error("The page editor is not part of this build."));
/** Where the runtime's IIFE text comes from (the build has to ship sdk/js/dist/layout-edit.iife.js; see PHASE3.md). */
export function setRuntimeSource(fn: () => Promise<string>) { runtimeSource = fn; }

const toShell = (site: string, msg: LayoutEditFromApp) => postShell({ type: "layoutEdit.page", site, msg });

async function endSession(tabId: string) {
  if (relay?.tabId !== tabId) return;
  const r = relay; relay = null;
  await r.stop(); // the runtime takes its sheet with it ...
  given.delete(pages.peek()[tabId]?.wvId ?? "");
  await applyToPage(tabId); // ... so the saved one goes back after, never before
}

export function handleShellPageMessage(msg: LayoutEditToApp) {
  if (msg.type === "layoutEdit.enter" && !relay) {
    const tab = activeTab.peek();
    const site = tab && tabGetsLayout(tab) ? siteKey(urlOf(tab.id)) : null;
    const wvId = tab ? pages.peek()[tab.id]?.wvId : undefined;
    if (!tab || !site || !wvId) return; // nothing editable: the shell shows the pane as unsupported
    const tabId = tab.id;
    const r = Object.assign(new PageEditRelay({
      evalPage: (s) => evalIn(tabId, s), site,
      currentSite: () => siteKey(urlOf(tabId)),
      runtimeSource: () => runtimeSource(), emit: (m) => toShell(site, m),
      onEnd: () => { if (relay === r) { toShell(site, { type: "layoutEdit.selected", region: null }); void endSession(tabId); } },
    }), { tabId });
    relay = r;
    r.send(msg);
    // The saved sheet comes off first (the runtime draws the draft itself; a constructed sheet it does not know would linger).
    void evalIn(tabId, applyScript(site, "")).catch(() => {}).then(() => r.start());
    return;
  }
  if (!relay) return;
  if (msg.type === "layoutEdit.exit") { relay.send(msg); void endSession(relay.tabId); return; }
  relay.send(msg);
}

/** Tests: forget every page and session. */
export function resetSiteLayoutForTests() { given.clear(); eventUrl.clear(); relay = null; sites.value = {}; }

// ---------------------------------------------------------------- start

let started = false;
export function startSiteLayout() {
  if (started || typeof window === "undefined" || window.parent === window) return;
  started = true;
  window.addEventListener("message", (ev: MessageEvent) => {
    if (ev.source !== window.parent) return; // only the shell
    const d = ev.data as Record<string, unknown> | null;
    if (!d || d.mini !== 1) return;
    if (d.type === "layoutEdit.sites") sites.value = parseSitesMessage(d, mini.context?.workspace ?? null);
    else if (d.type === "layoutEdit.page" && d.msg && typeof d.msg === "object") handleShellPageMessage(d.msg as LayoutEditToApp);
  });
  wv.onEvent(onPageEvent);
  effect(() => { void sites.value; applyAll(); });
  // Ask for what applies (a shell that does not know the message ignores it).
  postShell({ type: "layoutEdit.sitesWanted" });
}
