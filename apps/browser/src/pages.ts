// Page hosting: native webviews placed over a measured container (host.webview), or an <iframe> fallback.
import { effect, signal, untracked } from "@preact/signals";
import { findCountScript, clearFindScript } from "./core/scripts";
import { READER_FETCH_SCRIPT, extractFromHtml, type Article } from "./core/reader";
import { hostOf, isInternal, isWebUrl } from "./core/url";
import type { Tab } from "./core/types";
import { HostError, mini, type Rect, type WebviewEvent } from "./host";
import { activeTab, dispatch, noteTitle, noteVisit, tabs, uid } from "./state";

export type Mode = "unknown" | "native" | "iframe";
export interface PageInfo { wvId?: string; loading: boolean; failed?: string }

export const mode = signal<Mode>(mini.standalone ? "iframe" : "unknown");
export const pages = signal<Record<string, PageInfo>>({});
/** URL each iframe should load (iframe mode). Only changes on explicit navigation. */
export const iframeSrc = signal<Record<string, string>>({});
export const visible = signal(mini.visible);
/** Number of open popovers/dropdowns that overlap the page area; native webviews hide while > 0. */
export const overlays = signal(0);
/** True while the app draws over the page area (internal page, reader mode); the native view stays hidden. */
export const cover = signal(false);

let container: HTMLElement | null = null;
let ro: ResizeObserver | null = null;
const wvToTab = new Map<string, string>();
const creating = new Map<string, Promise<void>>();
const frames = new Map<string, HTMLIFrameElement>();
const loadWaiters = new Map<string, Set<() => void>>();
let lastBounds: Rect = { x: 0, y: 0, w: 800, h: 600 };

const setPage = (tabId: string, patch: Partial<PageInfo>) => {
  pages.value = { ...pages.value, [tabId]: { ...pages.value[tabId], loading: pages.value[tabId]?.loading ?? false, ...patch } };
};

export const frameRef = (tabId: string) => (el: HTMLIFrameElement | null) => { if (el) frames.set(tabId, el); else frames.delete(tabId); };

// ---------------------------------------------------------------- geometry

export function setContainer(el: HTMLElement | null) {
  ro?.disconnect();
  container = el;
  if (el && typeof ResizeObserver !== "undefined") {
    ro = new ResizeObserver(() => scheduleBounds());
    ro.observe(el);
  }
  scheduleBounds();
}

let boundsRaf = 0;
export function scheduleBounds() {
  if (boundsRaf) return;
  boundsRaf = requestAnimationFrame(() => { boundsRaf = 0; void applyBounds(); });
}

async function measure(): Promise<Rect | null> {
  if (!container) return null;
  const box = container.getBoundingClientRect();
  if (mini.standalone) return { x: box.left, y: box.top, w: box.width, h: box.height };
  const r = mini.ui.lastRect ?? (await mini.ui.rect());
  if (!r) return null;
  return { x: r.x + box.left, y: r.y + box.top, w: box.width, h: box.height };
}

async function applyBounds() {
  if (mode.value !== "native") return;
  const b = await measure();
  if (!b || b.w < 2 || b.h < 2) return;
  lastBounds = b;
  const t = activeTab.value;
  const id = t && pages.value[t.id]?.wvId;
  if (id) await mini.webview.setBounds(id, b).catch(() => {});
}

// ---------------------------------------------------------------- lifecycle

/** Make sure `tab` has a live page (webview or iframe entry). Safe to call repeatedly. */
export function ensurePage(tab: Tab): Promise<void> {
  if (isInternal(tab.url) || !isWebUrl(tab.url) || tab.sleeping) return Promise.resolve();
  if (mode.value === "iframe") {
    if (!iframeSrc.value[tab.id]) {
      iframeSrc.value = { ...iframeSrc.value, [tab.id]: tab.url };
      setPage(tab.id, { loading: true });
    }
    return Promise.resolve();
  }
  if (pages.value[tab.id]?.wvId) return Promise.resolve();
  const inflight = creating.get(tab.id);
  if (inflight) return inflight;
  const p = createNative(tab).finally(() => creating.delete(tab.id));
  creating.set(tab.id, p);
  return p;
}

async function createNative(tab: Tab) {
  let b = (await measure()) ?? lastBounds;
  // A hidden view (agent work with no window open) measures ~0: give the page a normal-sized viewport.
  if (b.w < 200 || b.h < 200) b = { x: 0, y: 0, w: 1000, h: 700 };
  try {
    const { id } = await mini.webview.create({ url: tab.url, bounds: b, private: tab.private, agent: tab.agent });
    mode.value = "native";
    wvToTab.set(id, tab.id);
    setPage(tab.id, { wvId: id, loading: true });
    lastBounds = b;
    mini.webview.onEvent(onEvent);
    scheduleSync();
  } catch (e) {
    const code = (e as HostError).code;
    if (mode.value !== "native" && (code === "unsupported_role" || code === "capability_not_granted" || code === "capability_not_declared" || code === "forbidden" || code === "not_found")) {
      mode.value = "iframe";
      for (const t of tabs.value.tabs) if (!t.sleeping && isWebUrl(t.url)) void ensurePage(t);
    } else {
      setPage(tab.id, { failed: (e as Error).message });
    }
  }
}

export async function closePage(tabId: string) {
  const info = pages.value[tabId];
  if (info?.wvId) { wvToTab.delete(info.wvId); await mini.webview.close(info.wvId).catch(() => {}); }
  const { [tabId]: _p, ...rest } = pages.value; pages.value = rest;
  const { [tabId]: _s, ...rest2 } = iframeSrc.value; iframeSrc.value = rest2;
  loadWaiters.delete(tabId);
}

export async function sleepTab(tabId: string) {
  await dispatch({ type: "sleep", id: tabId });
  if (tabs.value.tabs.find((t) => t.id === tabId)?.sleeping) await closePage(tabId);
}

// ---------------------------------------------------------------- visibility sync

let syncing = false, syncAgain = false;
export function scheduleSync() { void sync(); }
async function sync() {
  if (syncing) { syncAgain = true; return; }
  syncing = true;
  try {
    do {
      syncAgain = false;
      if (mode.value !== "native") continue;
      const act = activeTab.value;
      const showActive = visible.value && overlays.value === 0 && !cover.value && !!act && !isInternal(act.url);
      for (const [tabId, info] of Object.entries(pages.value)) {
        if (!info.wvId) continue;
        const want = showActive && tabId === act!.id;
        if (want) { await mini.webview.setBounds(info.wvId, lastBounds).catch(() => {}); await mini.webview.show(info.wvId).catch(() => {}); }
        else await mini.webview.hide(info.wvId).catch(() => {});
      }
    } while (syncAgain);
  } finally { syncing = false; }
}

/** Wire reactive behaviour: wake/create the active tab's page and keep native views in step with state. */
export function startPageEffects() {
  return [
    effect(() => {
      // Only the active tab (and its url/sleep state) should re-run this; creating pages must not re-trigger it.
      const t = activeTab.value;
      if (!t) return;
      untracked(() => {
        if (!t.sleeping) void ensurePage(t);
        else if (!isInternal(t.url)) void dispatch({ type: "wake", id: t.id });
      });
    }),
    effect(() => { void [activeTab.value?.id, activeTab.value?.url, visible.value, overlays.value, cover.value, pages.value, mode.value]; scheduleSync(); scheduleBounds(); }),
    effect(() => {
      // Pages of tabs that were closed (here or from the sidebar) go away.
      const live = new Set(tabs.value.tabs.map((t) => t.id));
      for (const id of Object.keys(pages.value)) if (!live.has(id)) void closePage(id);
      for (const id of Object.keys(iframeSrc.value)) if (!live.has(id)) void closePage(id);
    }),
  ];
}

// ---------------------------------------------------------------- navigation

export async function navigate(tabId: string, url: string, opts: { record?: boolean } = {}) {
  const tab = tabs.value.tabs.find((t) => t.id === tabId);
  if (!tab) return;
  await dispatch({ type: "update", id: tabId, patch: { url } }, { type: "wake", id: tabId });
  const t = tabs.value.tabs.find((x) => x.id === tabId)!;
  if (isInternal(url)) return;
  if (mode.value === "iframe") {
    iframeSrc.value = { ...iframeSrc.value, [tabId]: url };
    setPage(tabId, { loading: true });
    if (opts.record !== false) noteVisit(t, url, hostOf(url));
    return;
  }
  const info = pages.value[tabId];
  if (info?.wvId) { setPage(tabId, { loading: true }); await mini.webview.navigate(info.wvId, url); }
  else await ensurePage(t);
}

const frame = (tabId: string) => frames.get(tabId);
const sameOrigin = (tabId: string): Window | null => { try { const w = frame(tabId)?.contentWindow; if (w && w.document) return w; } catch { /* cross-origin */ } return null; };

export async function control(tabId: string, op: "back" | "forward" | "reload" | "stop") {
  const info = pages.value[tabId];
  if (mode.value === "native" && info?.wvId) {
    if (op === "reload" || op === "back" || op === "forward") setPage(tabId, { loading: true });
    await mini.webview[op](info.wvId);
    return;
  }
  const w = sameOrigin(tabId);
  if (op === "reload") {
    if (w) { w.location.reload(); } else { const src = iframeSrc.value[tabId]; if (src) { iframeSrc.value = { ...iframeSrc.value, [tabId]: "about:blank" }; setTimeout(() => { iframeSrc.value = { ...iframeSrc.value, [tabId]: src }; }, 30); } }
    setPage(tabId, { loading: true });
  } else if (op === "stop") { try { w?.stop(); } catch { /* ignore */ } setPage(tabId, { loading: false }); }
  else if (w) { op === "back" ? w.history.back() : w.history.forward(); }
  else throw new HostError("unsupported_role", "Back and forward need the Mini desktop app. This preview can't control other sites.");
}

export async function setZoom(tabId: string, factor: number) {
  const f = Math.min(3, Math.max(0.3, Math.round(factor * 100) / 100));
  await dispatch({ type: "update", id: tabId, patch: { zoom: f } });
  const info = pages.value[tabId];
  if (mode.value === "native" && info?.wvId) await mini.webview.zoom(info.wvId, f).catch(() => {});
}

// ---------------------------------------------------------------- page scripts and find

export async function evalIn<T = any>(tabId: string, script: string): Promise<T> {
  const info = pages.value[tabId];
  if (mode.value === "native" && info?.wvId) return mini.webview.eval<T>(info.wvId, script);
  const w = sameOrigin(tabId);
  if (w) return (w as any).eval(script) as T;
  if (mode.value === "iframe") throw new HostError("unsupported_role", "This page can't be read in the browser preview because it belongs to another site. Use the Mini desktop app.");
  throw new HostError("not_found", "The page is not open yet.");
}

export async function findIn(tabId: string, text: string, backwards = false): Promise<{ found: boolean; count: number }> {
  const info = pages.value[tabId];
  if (!text) { if (mode.value === "native" && info?.wvId) await evalIn(tabId, clearFindScript).catch(() => {}); return { found: false, count: 0 }; }
  let found = false;
  if (mode.value === "native" && info?.wvId) found = (await mini.webview.find(info.wvId, text, backwards)).found;
  else { const w = sameOrigin(tabId); if (w) found = (w as any).find?.(text, false, backwards, true) ?? false; else throw new HostError("unsupported_role", "Find in page needs the Mini desktop app (or a same-site page in the preview)."); }
  let count = found ? 1 : 0;
  try { count = (await evalIn<{ count: number }>(tabId, findCountScript(text))).count; } catch { /* keep estimate */ }
  return { found, count };
}

export async function fetchArticle(tabId: string): Promise<Article & { url: string }> {
  const r = await evalIn<{ url: string; html: string; error?: string }>(tabId, READER_FETCH_SCRIPT);
  if (!r?.html) throw new HostError("upstream_error", "The page didn't give up its text.");
  return { ...extractFromHtml(r.html), url: r.url };
}

// ---------------------------------------------------------------- events

function onEvent(e: WebviewEvent) {
  const tabId = wvToTab.get(e.id);
  if (!tabId) return;
  const tab = tabs.value.tabs.find((t) => t.id === tabId);
  if (!tab) return;
  switch (e.event) {
    case "navigated":
      if (e.url && e.url !== tab.url) {
        void dispatch({ type: "update", id: tabId, patch: { url: e.url } });
        if (isWebUrl(e.url)) noteVisit(tab, e.url);
      } else if (e.url && isWebUrl(e.url)) noteVisit(tab, e.url);
      break;
    case "title":
      if (e.title != null) { void dispatch({ type: "update", id: tabId, patch: { title: e.title } }); noteTitle(tab, e.url ?? tab.url, e.title); }
      break;
    case "loading": setPage(tabId, { loading: e.loading ?? true }); break;
    case "loaded": setPage(tabId, { loading: false }); fire(tabId); break;
    case "newWindow":
      if (e.url && isWebUrl(e.url)) void dispatch({ type: "open", id: uid("t"), url: e.url, private: tab.private, agent: tab.agent, activate: !tab.agent, now: Date.now(), after: tabId });
      break;
    case "download": mini.ui.toast("Download started"); break;
    case "closed": {
      wvToTab.delete(e.id);
      const { wvId: _w, ...rest } = pages.value[tabId] ?? { loading: false };
      pages.value = { ...pages.value, [tabId]: { ...rest, loading: false } };
      break;
    }
  }
}

/** iframe load (preview mode) */
export function onFrameLoad(tabId: string) {
  const tab = tabs.value.tabs.find((t) => t.id === tabId);
  setPage(tabId, { loading: false });
  let title = "";
  try { title = frame(tabId)?.contentDocument?.title ?? ""; } catch { /* cross-origin */ }
  if (tab && title && title !== tab.title) { void dispatch({ type: "update", id: tabId, patch: { title } }); noteTitle(tab, tab.url, title); }
  else if (tab && !tab.title) { const h = hostOf(tab.url); if (h) void dispatch({ type: "update", id: tabId, patch: { title: h } }); }
  fire(tabId);
}

function fire(tabId: string) { loadWaiters.get(tabId)?.forEach((f) => f()); loadWaiters.delete(tabId); }

/**
 * After an action that may start a navigation (click, submit): wait `graceMs` for loading to begin; if it does,
 * wait for it to end (up to timeoutMs). Resolves quickly when nothing navigates. Never rejects.
 */
export function settled(tabId: string, graceMs = 600, timeoutMs = 15000): Promise<void> {
  return new Promise((resolve) => {
    const t0 = Date.now();
    let started = !!pages.value[tabId]?.loading;
    const tick = () => {
      const loading = !!pages.value[tabId]?.loading;
      if (loading) started = true;
      const el = Date.now() - t0;
      if ((started && !loading) || (!started && el >= graceMs) || el >= timeoutMs) return resolve();
      setTimeout(tick, 50);
    };
    tick();
  });
}

/**
 * Resolves true when the tab has a page that is not loading (now, or once it finishes), false after timeoutMs.
 * State-based, so it is safe to call after the load already finished. Never rejects.
 */
export function waitLoaded(tabId: string, timeoutMs = 15000): Promise<boolean> {
  const idle = () => { const i = pages.value[tabId]; return !!i && !i.loading && (!!i.wvId || !!iframeSrc.value[tabId]); };
  if (idle()) return Promise.resolve(true);
  return new Promise((resolve) => {
    const t = setTimeout(() => { resolve(false); }, timeoutMs);
    const set = loadWaiters.get(tabId) ?? new Set();
    set.add(() => { clearTimeout(t); resolve(true); });
    loadWaiters.set(tabId, set);
  });
}

export const isNative = () => mode.value === "native";
export const webviewIdOf = (tabId: string) => pages.value[tabId]?.wvId;

/** Close every webview this instance owns (the host also closes them with the instance). */
export async function closeAll() { for (const id of Object.keys(pages.value)) await closePage(id); }
