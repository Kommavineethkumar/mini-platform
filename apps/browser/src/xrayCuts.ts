// Labs: X-ray, cut a site (BRW-20, browse.html#xray). In the X-ray panel each other site has a Cut button: from then on,
// pages of this page's site load nothing more from it. The engine does the blocking, for loads from another site only
// (CONTRACT `setBlocked`), so a page is never cut off from itself. Cuts are kept per page site on this device
// (storage.kv), except those made in a private tab, which last until the Browser closes. Each page is told its list as it
// navigates, and again when a cut changes. With the Labs switch off, every page is told to block nothing.
// Pause (BRW-20, "turned off for this site only"): when cuts break a site, the person can pause them for that site on a
// press. Its pages are then told to block nothing, and the list stays for Resume. Kept like the cuts: saved, except a
// pause made in a private tab. A pause saved from a regular tab also holds in private tabs; it is resumed from there.
// Cut everywhere (BRW-20, content blocking): a site cut on one site can be cut on every site, on a press. Pages of any
// site are then told to block it too, except the site itself and sites the same company runs (core/cuts.ts
// `everywhereFor`). A site's pause holds these too. Saved like the cuts; one made in a private tab holds in private tabs
// only, until the Browser closes, and a saved one is lifted from a regular tab.
// Let through here (BRW-20, "per-site toggle"): a site cut on every site can be let through on one site, on a press, and
// cut there again the same way. Kept like the cuts; lifting the every-site cut drops its exceptions.
import { batch, effect } from "@preact/signals";
import { cutsFor, everywhereFor, letThroughFor, MAX_HOSTS, pageSiteOf, readCuts, readEverywhere, readPaused, withCut, withEverywhere, withoutSite, withPaused, type Cuts } from "./core/cuts";
import { KV } from "./core/types";
import { mini } from "./mini";
import { control, pages } from "./pages";
import { settings, tabs } from "./state";
import { wv, type WebviewEvent } from "./webview";
import { cuts, cutUnsupported, everywhere, letThrough, paused, privateCuts, privateEverywhere, privateLetThrough, privatePaused } from "./xrayCutsState";

export { cuts, cutUnsupported, everywhere, letThrough, paused, privateCuts, privateEverywhere, privateLetThrough, privatePaused };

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
  /** Sites cut on every site that hold on this page, in the order they were cut. */
  everywhere: string[];
  /** Of those, the ones cut from a regular tab while this is a private one: lifted there, since a private tab saves nothing. */
  everywhereOutside: string[];
  /** Sites cut on every site that this page's own company runs, so they are not cut here. */
  spared: string[];
  /** Sites cut on every site that the person let through on this page's site, so they are not cut here. */
  letThrough: string[];
  /** Of those, the ones let through from a regular tab while this is a private one: cut here again from there. */
  letThroughOutside: string[];
}

/** The sites cut for a page, or [] while the Labs switch is off. */
export function cutsForPage(wvId: string): PageCuts {
  const tab = tabOfPage(wvId);
  const page = pageSiteOf(eventUrl.get(wvId) ?? tab?.url);
  const isPrivate = tab?.private === true;
  if (settings.peek().labsXray !== true || !page) return { page, sites: [], isPrivate, paused: false, pausedOutside: false, everywhere: [], everywhereOutside: [], spared: [], letThrough: [], letThroughOutside: [] };
  const savedLet = cutsFor(letThrough.peek(), page);
  const all = everywhereFor([...new Set([...everywhere.peek(), ...(isPrivate ? privateEverywhere.peek() : [])])], page);
  const split = letThroughFor(all.applied, [...savedLet, ...(isPrivate ? cutsFor(privateLetThrough.peek(), page) : [])]);
  const own = [...new Set([...cutsFor(cuts.peek(), page), ...(isPrivate ? cutsFor(privateCuts.peek(), page) : [])])];
  // A site this page's own site cut stays cut here, let through or not: the person cut it here.
  const sites = own.filter((s) => !split.applied.includes(s));
  const let_ = split.letThrough.filter((s) => !own.includes(s));
  const saved = paused.peek().includes(page);
  const here = isPrivate && privatePaused.peek().includes(page);
  const everywhereOutside = isPrivate ? split.applied.filter((s) => everywhere.peek().includes(s)) : [];
  const letThroughOutside = isPrivate ? let_.filter((s) => savedLet.includes(s)) : [];
  return { page, sites, isPrivate, paused: saved || here, pausedOutside: isPrivate && saved && !here, everywhere: split.applied, everywhereOutside, spared: all.spared, letThrough: let_, letThroughOutside };
}

function tell(wvId: string) {
  const now = cutsForPage(wvId);
  // Sorted, so a cut that only moves between the lists costs no call.
  const hosts = now.paused ? [] : [...new Set([...now.sites, ...now.everywhere])].slice(0, MAX_HOSTS).sort();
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

/** Cut `site` on every site (or lift that), on the person's press, and tell every open page. Cutting it everywhere moves
 *  it out of this page site's own list, so lifting it later lifts it here too. In a private tab it changes only the
 *  private list, never what is saved. */
export function setEverywhere(wvId: string, site: string, on: boolean): void {
  setEverywhereSites(wvId, [site], on);
}

/** Cut several sites on every site (or lift those) as one change, on the person's press: the known trackers X-ray
 *  gathered (core/xrayTrackers.ts), or Undo of that press. One save per list and one call per page. */
export function setEverywhereSites(wvId: string, sites: readonly string[], on: boolean): void {
  const { page, isPrivate } = cutsForPage(wvId);
  if (!page || !sites.length) return;
  batch(() => {
    if (isPrivate) {
      privateEverywhere.value = sites.reduce((l, site) => withEverywhere(l, site, on), privateEverywhere.peek());
      if (on) privateCuts.value = sites.reduce((m, site) => withCut(m, page, site, false), privateCuts.peek());
      return;
    }
    everywhere.value = sites.reduce((l, site) => withEverywhere(l, site, on), everywhere.peek());
    void mini.kv.set(KV.xrayEverywhere, everywhere.peek()).catch(() => {});
    const mine = cutsFor(cuts.peek(), page);
    if (on && sites.some((site) => mine.includes(site))) {
      cuts.value = sites.reduce((m, site) => withCut(m, page, site, false), cuts.peek());
      void mini.kv.set(KV.xrayCuts, cuts.peek()).catch(() => {});
    }
    if (!on) for (const site of sites) dropLetThrough(site);
  });
}

/** A site's every-site cut was lifted: its saved exceptions go, and its private ones once no private cut holds it either. */
function dropLetThrough(site: string) {
  if (!everywhere.peek().includes(site)) {
    const next = withoutSite(letThrough.peek(), site);
    if (next !== letThrough.peek()) {
      letThrough.value = next;
      void mini.kv.set(KV.xrayLetThrough, next).catch(() => {});
    }
  }
  if (!everywhere.peek().includes(site) && !privateEverywhere.peek().includes(site)) privateLetThrough.value = withoutSite(privateLetThrough.peek(), site);
}

/** Let `site`, cut on every site, through on pages of the site `wvId` shows (or cut it there again), on the person's press,
 *  and tell every open page of that site. It stays cut on every other site. Only a site cut on every site that holds on
 *  this page can be let through. In a private tab it changes only that list, never what is saved. */
export function setLetThrough(wvId: string, site: string, on: boolean): void {
  const now = cutsForPage(wvId);
  const { page, isPrivate } = now;
  if (!page) return;
  if (on && !now.everywhere.includes(site)) return;
  if (isPrivate) {
    privateLetThrough.value = withCut(privateLetThrough.peek(), page, site, on);
    return;
  }
  letThrough.value = withCut(letThrough.peek(), page, site, on);
  void mini.kv.set(KV.xrayLetThrough, letThrough.peek()).catch(() => {});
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
  void mini.kv.get<unknown>(KV.xrayEverywhere).then((raw) => { everywhere.value = readEverywhere(raw); }, () => {});
  void mini.kv.get<unknown>(KV.xrayLetThrough).then((raw) => { letThrough.value = readCuts(raw); }, () => {});
  effect(() => {
    void cuts.value;
    void privateCuts.value;
    void paused.value;
    void privatePaused.value;
    void everywhere.value;
    void privateEverywhere.value;
    void letThrough.value;
    void privateLetThrough.value;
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
  everywhere.value = [];
  privateEverywhere.value = [];
  letThrough.value = {};
  privateLetThrough.value = {};
  cutUnsupported.value = new Set();
}
