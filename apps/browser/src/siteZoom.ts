// BRW-06: zoom remembered per site, in the Browser's own store (`browser.siteZoom`). A zoom change on an ordinary tab is kept
// for that site and reaches the site's other ordinary tabs; a tab that arrives on a site opens at its zoom; Reset (⌘0, the
// zoom chip, the menu's percent) puts the site back to 100% and forgets it. Private and agent tabs neither read nor write it
// (their zoom stays on the tab, as before). Nothing leaves the device and nothing reaches the agent.
import { effect, signal } from "@preact/signals";
import { cleanZoom, parseSiteZooms, tabKeepsSiteZoom, withSiteZoom, withSiteZoomKey, zoomForUrl, type SiteZooms } from "./core/siteZoom";
import { KV, type Tab } from "./core/types";
import { isWebUrl } from "./core/url";
import { mini } from "./mini";
import { setZoom } from "./pages";
import { siteKey } from "./siteLayout";
import { tabs } from "./state";

export const siteZooms = signal<SiteZooms>({});

let writes: Promise<unknown> = Promise.resolve();
const pendingBySite = new Map<string, symbol>();
/** Merge one site's change into the shared map, retrying if another Browser view wins the write. */
function change(fn: (m: SiteZooms) => SiteZooms, current: () => boolean): Promise<void> {
  const run = writes.then(async () => {
    try {
      for (let attempt = 0; attempt < 3 && current(); attempt++) {
        const raw = await mini.kv.get<unknown>(KV.siteZoom);
        if (!current()) return;
        const stored = parseSiteZooms(raw);
        const next = fn(stored);
        if (next !== stored) {
          const swapped = await mini.kv.compareExchange?.(KV.siteZoom, raw, next);
          if (!current()) return;
          if (swapped === false) continue;
          if (swapped === undefined) await mini.kv.set(KV.siteZoom, next);
        }
        if (current()) siteZooms.value = next;
        return;
      }
    } catch { /* The zoom still applies in this view; don't write over unreadable saved zooms. */ }
  });
  writes = run;
  return run;
}

let loadingZooms: Set<string> | undefined;
export async function loadSiteZooms() {
  const edited = new Set(pendingBySite.keys());
  loadingZooms = edited;
  const ws = mini.context?.workspace;
  try {
    let saved = parseSiteZooms(await mini.kv.get<unknown>(KV.siteZoom));
    if (loadingZooms !== edited || mini.context?.workspace !== ws) return;
    // A startup snapshot can predate a local change. Restore other sites, but never undo a change or Reset.
    const current = siteZooms.peek();
    for (const key of edited) saved = withSiteZoomKey(saved, key, current[key] ?? 1);
    siteZooms.value = saved;
  } catch { /* none kept */ }
  finally { if (loadingZooms === edited) loadingZooms = undefined; }
}

const sameSite = (a: string, b: string) => { const k = siteKey(a); return !!k && k === siteKey(b); };

/**
 * The person zooms a tab (⌘+ ⌘− ⌘0, the Zoom row, the chip). An ordinary tab on a web page keeps the factor for its site and
 * the site's other ordinary tabs follow; 100% forgets the site. A private or agent tab changes only itself.
 */
export async function zoomTab(tabId: string, factor: number): Promise<void> {
  const f = cleanZoom(factor);
  const t = tabs.peek().tabs.find((x) => x.id === tabId);
  const site = t && tabKeepsSiteZoom(t) && isWebUrl(t.url) && siteKey(t.url) ? t.url : null;
  const key = site ? siteKey(site) : null;
  if (!site || !key) { await setZoom(tabId, f); return; }
  const request = Symbol();
  pendingBySite.set(key, request);
  loadingZooms?.add(key);
  const current = () => pendingBySite.get(key) === request;
  try {
    // This view knows at once, so the tab watcher never puts the old factor back while the store is written.
    siteZooms.value = withSiteZoom(siteZooms.peek(), site, f);
    await setZoom(tabId, f);
    if (!current()) return;
    for (const o of tabs.peek().tabs) {
      if (!current()) return;
      if (o.id !== tabId && tabKeepsSiteZoom(o) && sameSite(o.url, site) && (o.zoom ?? 1) !== f) await setZoom(o.id, f);
    }
    await change((m) => withSiteZoom(m, site, f), current);
  } finally {
    if (current()) pendingBySite.delete(key);
  }
}

/** A tab on a page: the site's remembered zoom (100% when none), for ordinary tabs only. */
export function applySiteZoom(t: Tab, opts: { onlyRemembered?: boolean } = {}): Promise<void> | undefined {
  if (!tabKeepsSiteZoom(t) || !isWebUrl(t.url)) return;
  const k = siteKey(t.url);
  if (!k || (opts.onlyRemembered && !(k in siteZooms.peek()))) return;
  const want = zoomForUrl(siteZooms.peek(), t.url);
  if ((t.zoom ?? 1) !== want) return setZoom(t.id, want);
}

/**
 * Watch the tabs: one that moves to another site opens at that site's zoom; one seen for the first time (restored, or opened
 * straight onto a page) takes the site's zoom only when one is remembered, so a tab's own zoom from before is not thrown away.
 */
export function startSiteZoom(): () => void {
  const seen = new Map<string, string | null>();
  let live = true, last: SiteZooms | undefined;
  let stop = () => {};
  let ws = mini.context?.workspace;
  const follow = () => {
    if (!live) return;
    stop();
    stop = effect(() => {
      const list = tabs.value.tabs;
      const same = siteZooms.value === last;
      last = siteZooms.value;
      const ids = new Set<string>();
      for (const t of list) {
        ids.add(t.id);
        const key = siteKey(t.url);
        const had = seen.has(t.id);
        const before = seen.get(t.id);
        seen.set(t.id, key);
        // A tab that got another zoom where it is got it in another window, whose saved zoom for the site is on its way here.
        if (!key || (same && had && before === key)) continue;
        void applySiteZoom(t, { onlyRemembered: !had || before === key })?.catch(() => {});
      }
      for (const id of [...seen.keys()]) if (!ids.has(id)) seen.delete(id);
    });
  };
  const load = () => { const asked = ws; void loadSiteZooms().then(() => { if (asked === ws) follow(); }); };
  load();
  // Zoom is kept by workspace, as the tabs are: after a switch nothing is zoomed until that workspace's sites are read.
  const stopContext = mini.on("context", () => {
    const now = mini.context?.workspace;
    if (now === ws) return;
    ws = now;
    stop();
    seen.clear(); last = undefined;
    pendingBySite.clear();
    siteZooms.value = {};
    load();
  });
  const stopStored = mini.on("storage.changed", (e: { appId?: string; workspace?: string; key?: string }) => {
    if (e.key === KV.siteZoom && e.appId === mini.app?.id && e.workspace === mini.context?.workspace) void followStored();
  });
  return () => { live = false; stop(); stopContext(); stopStored(); };
}
/** Another window zoomed a site: the site's pages in this one take the zoom, and those that open next. */
async function followStored(): Promise<void> {
  const was = siteZooms.peek();
  await loadSiteZooms();
  const now = siteZooms.peek();
  for (const t of tabs.peek().tabs) {
    const k = tabKeepsSiteZoom(t) && isWebUrl(t.url) ? siteKey(t.url) : null;
    if (k && (was[k] ?? 1) !== (now[k] ?? 1)) await setZoom(t.id, now[k] ?? 1).catch(() => {});
  }
}
