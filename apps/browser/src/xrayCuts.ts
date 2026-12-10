// Labs: X-ray, cut a site (BRW-20, browse.html#xray). In the X-ray panel each other site has a Cut button: from then on,
// pages of this page's site load nothing more from it. The engine does the blocking, for loads from another site only
// (CONTRACT `setBlocked`), so a page is never cut off from itself. Cuts are kept per page site on this device
// (storage.kv), except those made in a private tab, which last until the Browser closes. Each page is told its list as it
// navigates, and again when a cut changes. With the Labs switch off, every page is told to block nothing.
import { effect } from "@preact/signals";
import { cutsFor, MAX_HOSTS, pageSiteOf, readCuts, withCut, type Cuts } from "./core/cuts";
import { KV } from "./core/types";
import { mini } from "./mini";
import { pages } from "./pages";
import { settings, tabs } from "./state";
import { wv, type WebviewEvent } from "./webview";
import { cuts, cutUnsupported, privateCuts } from "./xrayCutsState";

export { cuts, cutUnsupported, privateCuts };

let started = false;
/** What each page was last told, as a joined list ("" for nothing), so an unchanged list costs no call. */
const sent = new Map<string, string>();
/** The latest URL a page's own events reported (the tab record catches up later). */
const eventUrl = new Map<string, string>();

const tabOfPage = (wvId: string) => {
  for (const [tabId, info] of Object.entries(pages.peek())) if (info.wvId === wvId) return tabs.peek().tabs.find((t) => t.id === tabId);
  return undefined;
};

/** The sites cut for a page, or [] while the Labs switch is off. */
export function cutsForPage(wvId: string): { page: string; sites: string[]; isPrivate: boolean } {
  const tab = tabOfPage(wvId);
  const page = pageSiteOf(eventUrl.get(wvId) ?? tab?.url);
  const isPrivate = tab?.private === true;
  if (settings.peek().labsXray !== true) return { page, sites: [], isPrivate };
  const sites = [...new Set([...cutsFor(cuts.peek(), page), ...(isPrivate ? cutsFor(privateCuts.peek(), page) : [])])];
  return { page, sites, isPrivate };
}

function tell(wvId: string) {
  const hosts = cutsForPage(wvId).sites.slice(0, MAX_HOSTS);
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

/** Load the saved cuts, then keep every open page told its list: on each navigation, and when cuts or the switch change. */
export function startXrayCuts(): void {
  if (started) return;
  started = true;
  wv.onEvent(onPageEvent);
  void mini.kv.get<unknown>(KV.xrayCuts).then((raw) => { cuts.value = readCuts(raw); }, () => {});
  effect(() => {
    void cuts.value;
    void privateCuts.value;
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
  cutUnsupported.value = new Set();
}
