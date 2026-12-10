// Labs: X-ray, cut a site (BRW-20, browse.html#xray). In the X-ray panel each other site has a Cut button: from then on,
// pages of this page's site load nothing more from it. The engine does the blocking, for loads from another site only
// (CONTRACT `setBlocked`), so a page is never cut off from itself. Cuts are kept per page site on this device
// (storage.kv), except those made in a private tab, which last until the Browser closes. Each page is told its list as it
// navigates, and again when a cut changes. With the Labs switch off, every page is told to block nothing.
// Pause (BRW-20, "turned off for this site only"): when cuts break a site, the person can pause them for that site on a
// press. Its pages are then told to block nothing, and the list stays for Resume. Kept like the cuts: saved, except a
// pause made in a private tab. A pause saved from a regular tab also holds in private tabs; it is resumed from there.
import { effect } from "@preact/signals";
import { cutsFor, MAX_HOSTS, pageSiteOf, readCuts, readPaused, withCut, withPaused, type Cuts } from "./core/cuts";
import { KV } from "./core/types";
import { mini } from "./mini";
import { control, pages } from "./pages";
import { settings, tabs } from "./state";
import { wv, type WebviewEvent } from "./webview";
import { cuts, cutUnsupported, paused, privateCuts, privatePaused } from "./xrayCutsState";

export { cuts, cutUnsupported, paused, privateCuts, privatePaused };

let started = false;
/** What each page was last told, as a joined list ("" for nothing), so an unchanged list costs no call. */
const sent = new Map<string, string>();
/** The latest URL a page's own events reported (the tab record catches up later). */
const eventUrl = new Map<string, string>();

const tabOfPage = (wvId: string) => {
  for (const [tabId, info] of Object.entries(pages.peek())) if (info.wvId === wvId) return tabs.peek().tabs.find((t) => t.id === tabId);
  return undefined;
};

export interface PageCuts {
  page: string;
  sites: string[];
  isPrivate: boolean;
  /** This site's cuts are paused: its pages are told to block nothing. */
  paused: boolean;
  /** Paused from a regular tab while this is a private one: it is resumed there, since a private tab saves nothing. */
  pausedOutside: boolean;
}

/** The sites cut for a page, or [] while the Labs switch is off. */
export function cutsForPage(wvId: string): PageCuts {
  const tab = tabOfPage(wvId);
  const page = pageSiteOf(eventUrl.get(wvId) ?? tab?.url);
  const isPrivate = tab?.private === true;
  if (settings.peek().labsXray !== true || !page) return { page, sites: [], isPrivate, paused: false, pausedOutside: false };
  const sites = [...new Set([...cutsFor(cuts.peek(), page), ...(isPrivate ? cutsFor(privateCuts.peek(), page) : [])])];
  const saved = paused.peek().includes(page);
  const here = isPrivate && privatePaused.peek().includes(page);
  return { page, sites, isPrivate, paused: saved || here, pausedOutside: isPrivate && saved && !here };
}

function tell(wvId: string) {
  const now = cutsForPage(wvId);
  const hosts = now.paused ? [] : now.sites.slice(0, MAX_HOSTS);
  const key = hosts.join(",");
  if ((sent.get(wvId) ?? "") === key) return;
  sent.set(wvId, key);
  wv.setBlocked(wvId, hosts).then(
    () => {},
    (e: { code?: string }) => {
      sent.delete(wvId);
      if (e?.code === "unsupported" || e?.code === "unsupported_role") cutUnsupported.value = new Set([...cutUnsupported.peek(), wvId]);
    },
  );
}

const pageIds = () => [...new Set(Object.values(pages.peek()).map((p) => p.wvId).filter((id): id is string => !!id))];

function onPageEvent(e: WebviewEvent) {
  if (e.event === "closed") { sent.delete(e.id); eventUrl.delete(e.id); return; }
  if (e.event !== "navigated") return;
  if (e.url) eventUrl.set(e.id, e.url);
  if (!pageIds().includes(e.id)) return;
  tell(e.id);
}

/** Cut `site` (or lift the cut) on pages of the site `wvId` shows, and tell every open page of that site. */
export function setCut(wvId: string, site: string, cut: boolean): void {
  setCuts(wvId, [site], cut);
}

/** Cut (or lift) several sites at once, as one change: a company's sites from X-ray's grouped list. One save, one call per page. */
export function setCuts(wvId: string, sites: readonly string[], cut: boolean): void {
  const { page, isPrivate } = cutsForPage(wvId);
  if (!page || !sites.length) return;
  const apply = (map: Cuts) => sites.reduce((m, site) => withCut(m, page, site, cut), map);
  if (isPrivate) privateCuts.value = apply(privateCuts.peek());
  else {
    cuts.value = apply(cuts.peek());
    void mini.kv.set(KV.xrayCuts, cuts.peek()).catch(() => {});
  }
}

/** Pause (or resume) the cuts on pages of the site `wvId` shows, keeping the list, and tell every open page of that site.
 *  In a private tab it changes only that tab's own pause, never what is saved. */
export function setPaused(wvId: string, on: boolean): void {
  const { page, isPrivate } = cutsForPage(wvId);
  if (!page) return;
  if (isPrivate) privatePaused.value = withPaused(privatePaused.peek(), page, on);
  else {
    paused.value = withPaused(paused.peek(), page, on);
    void mini.kv.set(KV.xrayPaused, paused.peek()).catch(() => {});
  }
}

/** Reload the tab that shows `wvId`, on the person's press, so the page shows what the cuts now let through. */
export async function reloadPage(wvId: string): Promise<void> {
  const tab = tabOfPage(wvId);
  if (tab) await control(tab.id, "reload");
}

/** Load the saved cuts, then keep every open page told its list: on each navigation, and when cuts or the switch change. */
export function startXrayCuts(): void {
  if (started) return;
  started = true;
  wv.onEvent(onPageEvent);
  void mini.kv.get<unknown>(KV.xrayCuts).then((raw) => { cuts.value = readCuts(raw); }, () => {});
  void mini.kv.get<unknown>(KV.xrayPaused).then((raw) => { paused.value = readPaused(raw); }, () => {});
  effect(() => {
    void cuts.value;
    void privateCuts.value;
    void paused.value;
    void privatePaused.value;
    void settings.value.labsXray;
    for (const id of pageIds()) tell(id);
  });
}

/** Tests: start over. */
export function resetXrayCutsForTests(): void {
  started = false;
  sent.clear();
  eventUrl.clear();
  cuts.value = {};
  privateCuts.value = {};
  paused.value = [];
  privatePaused.value = [];
  cutUnsupported.value = new Set();
}
