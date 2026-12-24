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
// Widen a thread's or a layer's cut (`setEverywhereFromHere`): what one press cut on this site can be cut on every site
// with a second press, and that press's Undo puts it back to this site only.
// What the cuts stopped (BRW-20, "7 blocked on this page"): when a page with cuts finishes loading, the engine's counts
// for its document (CONTRACT `origins`) are read once, and the failed requests to the hosts it was told to block go to
// the address field's mark (core/xrayStopped.ts). Counts only, in memory, per tab; nothing is read for a page with
// nothing cut, and nothing reaches the Agent.
import { batch, effect } from "@preact/signals";
import { cutsFor, everywhereFor, letThroughFor, MAX_HOSTS, pageSiteOf, readCuts, readEverywhere, readPaused, withCut, withEverywhere, withoutSite, withPaused, type Cuts } from "./core/cuts";
import { KV } from "./core/types";
import { mini } from "./mini";
import { control, pages } from "./pages";
import { settings, tabs } from "./state";
import { stoppedOf } from "./core/xrayStopped";
import { wv, type OriginsResult, type WebviewEvent } from "./webview";
import { cuts, cutUnsupported, everywhere, letThrough, paused, privateCuts, privateEverywhere, privateLetThrough, privatePaused, stopped } from "./xrayCutsState";

export { cuts, cutUnsupported, everywhere, letThrough, paused, privateCuts, privateEverywhere, privateLetThrough, privatePaused, stopped };

let started = false;
/** What each page was last told, as a joined list ("" for nothing), so an unchanged list costs no call. */
const sent = new Map<string, string>();
/** The latest URL a page's own events reported (the tab record catches up later). */
const eventUrl = new Map<string, string>();
/** Only the latest still-owned background count for a page may update its mark. */
const pendingStopped = new Map<string, object>();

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

/** The hosts a page is told to block: none while its site's cuts are paused. Sorted, so a cut that only moves between
 *  the lists costs no call. */
export function blockedHostsFor(now: PageCuts): string[] {
  return now.paused ? [] : [...new Set([...now.sites, ...now.everywhere])].slice(0, MAX_HOSTS).sort();
}

function tell(wvId: string) {
  const hosts = blockedHostsFor(cutsForPage(wvId));
  const key = hosts.join(",");
  if ((sent.get(wvId) ?? "") === key) return;
  sent.set(wvId, key);
  pendingStopped.delete(wvId);
  if (!key) forgetStopped(wvId);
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
  if (e.event === "closed") { pendingStopped.delete(e.id); forgetStopped(e.id); sent.delete(e.id); eventUrl.delete(e.id); return; }
  if (e.event === "loaded" || (e.event === "loading" && e.loading === false)) { readStopped(e.id); return; }
  // A new load starts a new document, whose counts start again.
  if (e.event === "loading" && e.loading !== false) { pendingStopped.delete(e.id); forgetStopped(e.id); return; }
  if (e.event === "loadError" || e.event === "hibernated") { pendingStopped.delete(e.id); return; }
  if (e.event !== "navigated") return;
  if (e.url) {
    if (e.url !== (eventUrl.get(e.id) ?? tabOfPage(e.id)?.url)) pendingStopped.delete(e.id);
    eventUrl.set(e.id, e.url);
  }
  if (!pageIds().includes(e.id)) return;
  tell(e.id);
}

/** A page with cuts finished loading: read its document's counts once, for the mark. Nothing for a page with none. */
function readStopped(wvId: string) {
  const hosts = sent.get(wvId);
  const tab = tabOfPage(wvId);
  if (!hosts || !tab || settings.peek().labsXray !== true) return;
  const url = eventUrl.get(wvId) ?? tab.url;
  const receipt = {};
  pendingStopped.set(wvId, receipt);
  const current = () => {
    const now = tabOfPage(wvId);
    const info = pages.peek()[tab.id];
    return pendingStopped.get(wvId) === receipt && settings.peek().labsXray === true &&
      sent.get(wvId) === hosts && now?.id === tab.id && now.private === tab.private && now.profile === tab.profile &&
      (eventUrl.get(wvId) ?? now.url) === url && info?.wvId === wvId && !info.loading && !info.failed;
  };
  const done = () => { if (pendingStopped.get(wvId) === receipt) pendingStopped.delete(wvId); };
  // Let all listeners for this load event update PageInfo before capturing its local completion and reading counts.
  queueMicrotask(() => {
    if (!current()) { done(); return; }
    const completion = pages.peek()[tab.id]?.loadCompletion;
    let read: Promise<OriginsResult>;
    try { read = wv.origins(wvId); } catch { done(); return; }
    void read.then((r) => {
      if (current() && pages.peek()[tab.id]?.loadCompletion === completion) noteStopped(wvId, r);
      done();
    }, done);
  });
}

/** Keep, for the tab showing `wvId`, how many of its document's requests to the hosts it was told to block didn't go
 *  through (`origins`, read on load or by X-ray in site information). Counts only, in memory. */
export function noteStopped(wvId: string, r: OriginsResult): void {
  const tab = tabOfPage(wvId);
  const hosts = (sent.get(wvId) ?? "").split(",").filter(Boolean);
  if (!tab || settings.peek().labsXray !== true) return;
  const page = pageSiteOf(eventUrl.get(wvId) ?? tab.url);
  const total = stoppedOf(r, hosts).total;
  const prev = stopped.peek()[tab.id];
  if (prev && prev.page === page && prev.total === total) return;
  // Tabs closed since go too.
  const open = new Set(tabs.peek().tabs.map((t) => t.id));
  const next = Object.fromEntries(Object.entries(stopped.peek()).filter(([id]) => open.has(id)));
  if (total > 0 && page) next[tab.id] = { page, total };
  else delete next[tab.id];
  stopped.value = next;
}

function forgetStopped(wvId: string) {
  const tab = tabOfPage(wvId);
  if (!tab || !stopped.peek()[tab.id]) return;
  const next = { ...stopped.peek() };
  delete next[tab.id];
  stopped.value = next;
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

/** Widen a cut a thread's or a layer's Cut just made on this site to every site (or narrow it back), on the person's
 *  press. Widening moves the sites out of this site's own list into the every-site cut (`setEverywhereSites`); narrowing,
 *  that press's Undo, lifts the every-site cut and cuts them on this site again, as before the press, in one change, so
 *  this page is told nothing new. In a private tab it changes only the private lists, never what is saved. */
export function setEverywhereFromHere(wvId: string, sites: readonly string[], on: boolean): void {
  if (on) { setEverywhereSites(wvId, sites, true); return; }
  batch(() => {
    setEverywhereSites(wvId, sites, false);
    setCuts(wvId, sites, true);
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

// ---- Every cut in one place (core/xrayAllCuts.ts): the same changes, made from any page for another page site. In a
// private tab they change only what private tabs hold, never what is saved, as above.

/** Cut (or lift) `sites` on pages of `page`, a site the person need not be on, on their press in X-ray's list of cuts on
 *  other sites. Every open page of that site is told at once. */
export function setCutsOn(page: string, sites: readonly string[], cut: boolean, isPrivate: boolean): void {
  if (!page || !sites.length || settings.peek().labsXray !== true) return;
  const apply = (map: Cuts) => sites.reduce((m, site) => withCut(m, page, site, cut), map);
  if (isPrivate) { privateCuts.value = apply(privateCuts.peek()); return; }
  cuts.value = apply(cuts.peek());
  void mini.kv.set(KV.xrayCuts, cuts.peek()).catch(() => {});
}

/** Let `sites`, cut on every site, through on pages of `page` (or cut them there again), on the person's press. A site
 *  no longer cut on every site is never let through. */
export function setLetThroughOn(page: string, sites: readonly string[], on: boolean, isPrivate: boolean): void {
  if (!page || !sites.length || settings.peek().labsXray !== true) return;
  const every = [...everywhere.peek(), ...(isPrivate ? privateEverywhere.peek() : [])];
  const these = on ? sites.filter((s) => every.includes(s)) : sites;
  if (!these.length) return;
  const apply = (map: Cuts) => these.reduce((m, site) => withCut(m, page, site, on), map);
  if (isPrivate) { privateLetThrough.value = apply(privateLetThrough.peek()); return; }
  letThrough.value = apply(letThrough.peek());
  void mini.kv.set(KV.xrayLetThrough, letThrough.peek()).catch(() => {});
}

/** Lift `site`'s every-site cut, on the person's press, and return its Undo, which puts back exactly the cut and the
 *  sites it was let through on, as they were. In a private tab only the private lists change. */
export function liftEverywhere(site: string, isPrivate: boolean): () => void {
  if (settings.peek().labsXray !== true) return () => {};
  const list = isPrivate ? privateEverywhere : everywhere;
  const lets = isPrivate ? privateLetThrough : letThrough;
  if (!list.peek().includes(site)) return () => {};
  const before = lets.peek();
  batch(() => {
    list.value = withEverywhere(list.peek(), site, false);
    if (!isPrivate) void mini.kv.set(KV.xrayEverywhere, list.peek()).catch(() => {});
    dropLetThrough(site);
  });
  return () => {
    if (settings.peek().labsXray !== true || list.peek().includes(site)) return;
    batch(() => {
      list.value = withEverywhere(list.peek(), site, true);
      const back = Object.entries(before).filter(([, l]) => l.includes(site)).reduce((m, [page]) => withCut(m, page, site, true), lets.peek());
      lets.value = back;
      if (!isPrivate) {
        void mini.kv.set(KV.xrayEverywhere, list.peek()).catch(() => {});
        void mini.kv.set(KV.xrayLetThrough, back).catch(() => {});
      }
    });
  };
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
    const on = settings.value.labsXray === true;
    for (const id of pageIds()) tell(id);
    if (!on) {
      pendingStopped.clear();
      if (Object.keys(stopped.peek()).length) stopped.value = {};
    }
  });
}

/** Tests: start over. */
export function resetXrayCutsForTests(): void {
  started = false;
  sent.clear();
  eventUrl.clear();
  pendingStopped.clear();
  cuts.value = {};
  privateCuts.value = {};
  paused.value = [];
  privatePaused.value = [];
  everywhere.value = [];
  privateEverywhere.value = [];
  letThrough.value = {};
  privateLetThrough.value = {};
  cutUnsupported.value = new Set();
  stopped.value = {};
}
