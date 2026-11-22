// App state: signals backed by storage.kv, shared between the Browser's views (main, sidebar) through kv polling.
import { computed, signal } from "@preact/signals";
import { addBookmark, addFolder, emptyBookmarks, removeBookmark, removeFolder, moveBookmark } from "./core/bookmarks";
import { recordVisit, updateTitle } from "./core/history";
import { fromHost, mergeHistory, toHostBody, type HostHistoryRow } from "./core/hostHistory";
import { emptyTabs, splitPrivate, tabsReducer, type TabAction } from "./core/tabs";
import { DEFAULT_SETTINGS, KV, type BookmarksState, type HistoryEntry, type Settings, type Tab, type TabsState } from "./core/types";
import { INTERNAL_SCHEME } from "./core/url";
import { loadIcons } from "./icons";
import { loadDownloads, loadSitePerms } from "./live";
import { mini, ready as miniReady, standalone, viewInstance, viewParams } from "./mini";
import { loadThumbs } from "./thumbs";

export const instanceId = viewInstance;
export const uid = (p: string) => `${p}_${Date.now().toString(36)}${Math.random().toString(36).slice(2, 7)}`;

export const tabs = signal<TabsState>(emptyTabs());
export const history = signal<HistoryEntry[]>([]);
/** The host's own list of visits (`/api/v1/history`): who opened each page, and for the agent which run. Empty when the host has none or is out of reach. */
export const hostHistory = signal<HistoryEntry[]>([]);
/** What the History page lists: the host's rows plus the Browser's older entries (see core/hostHistory.ts). */
export const allHistory = computed(() => mergeHistory(history.value, hostHistory.value));
export const bookmarks = signal<BookmarksState>(emptyBookmarks());
export const settings = signal<Settings>({ ...DEFAULT_SETTINGS });
export const ready = signal(false);

export const activeTab = computed<Tab | null>(() => tabs.value.tabs.find((t) => t.id === tabs.value.activeId) ?? null);
export const anyAgentTab = computed(() => tabs.value.tabs.some((t) => t.agent));

export function readSettings(raw: Record<string, unknown> | undefined): Settings {
  const s = { ...DEFAULT_SETTINGS };
  if (!raw) return s;
  if (raw.searchEngine === "google" || raw.searchEngine === "bing" || raw.searchEngine === "duckduckgo") s.searchEngine = raw.searchEngine;
  if (typeof raw.homePage === "string" && raw.homePage.trim()) s.homePage = raw.homePage.trim();
  if (typeof raw.sleepAfterMinutes === "number" && raw.sleepAfterMinutes >= 0) s.sleepAfterMinutes = raw.sleepAfterMinutes;
  if (typeof raw.blockThirdPartyCookies === "boolean") s.blockThirdPartyCookies = raw.blockThirdPartyCookies;
  if (raw.tabStrip === "auto" || raw.tabStrip === "always" || raw.tabStrip === "never") s.tabStrip = raw.tabStrip;
  if (typeof raw.askBeforeEngineSwitch === "boolean") s.askBeforeEngineSwitch = raw.askBeforeEngineSwitch;
  return s;
}

// ---------------------------------------------------------------- tabs persistence

interface PrivateState { tabs: Tab[]; rev: number }

async function pullTabs(): Promise<TabsState> {
  const [shared, priv] = await Promise.all([mini.kv.get<TabsState>(KV.tabs), mini.kv.get<PrivateState>(KV.private)]);
  const local = tabs.value;
  const sTabs = (shared?.tabs ?? []).filter((t) => !t.private);
  const pTabs = (priv?.tabs ?? []).filter((t) => t.private);
  const all = [...sTabs, ...pTabs].map((t) => ({ ...t, ...(t.muted !== undefined ? { muted: t.muted === true } : {}) }));
  const keep = local.activeId && all.some((t) => t.id === local.activeId) ? local.activeId : null;
  return { tabs: all, groups: shared?.groups ?? [], activeId: keep, rev: Math.max(shared?.rev ?? 0, priv?.rev ?? 0, local.rev) };
}

async function pushTabs(s: TabsState) {
  const { shared, priv } = splitPrivate(s);
  await mini.kv.set(KV.tabs, { ...shared, activeId: latestActive(s) });
  if (priv.length || privateWritten) {
    await mini.kv.set(KV.private, { tabs: priv, rev: s.rev } satisfies PrivateState);
    privateWritten = priv.length > 0;
  }
}
let privateWritten = false;

function latestActive(s: TabsState): string | null {
  const a = s.tabs.find((t) => t.id === s.activeId && !t.private);
  if (a) return a.id;
  return [...s.tabs].filter((t) => !t.private).sort((x, y) => y.lastActive - x.lastActive)[0]?.id ?? null;
}

let queue: Promise<unknown> = Promise.resolve();
const enqueue = <T>(fn: () => Promise<T>): Promise<T> => {
  const p = queue.then(fn, fn);
  queue = p.catch(() => {});
  return p;
};

/** Apply tab actions on top of the latest stored state, then store the result. */
export function dispatch(...actions: TabAction[]): Promise<TabsState> {
  // Optimistic: the UI updates immediately; the stored state is merged right after.
  tabs.value = actions.reduce(tabsReducer, tabs.value);
  return enqueue(async () => {
    let base: TabsState;
    try { base = await pullTabs(); } catch { base = tabs.value; }
    // Re-apply on the freshly pulled state (idempotent for the reducer's operations).
    const withLocalActive = { ...base, activeId: tabs.value.activeId && base.tabs.some((t) => t.id === tabs.value.activeId) ? tabs.value.activeId : base.activeId };
    const next = actions.reduce(tabsReducer, withLocalActive);
    // Tabs opened locally but not yet in the store (e.g. first write) must survive.
    const missing = tabs.value.tabs.filter((t) => !next.tabs.some((n) => n.id === t.id) && actions.some((a) => a.type === "open" && a.id === t.id));
    const merged = missing.length ? { ...next, tabs: [...next.tabs, ...missing] } : next;
    tabs.value = merged;
    try { await pushTabs(merged); } catch (e) { console.warn("tabs not saved", e); }
    return merged;
  });
}

/** Re-read tabs written by other views (sidebar, other panes). Keeps this view's active tab. */
export async function refreshTabs() {
  await enqueue(async () => {
    const next = await pullTabs();
    const cur = tabs.value;
    const same = next.tabs.length === cur.tabs.length && JSON.stringify(next.tabs) === JSON.stringify(cur.tabs) && JSON.stringify(next.groups) === JSON.stringify(cur.groups);
    // activeId is already this view's own choice, or null when that tab is gone (the view then picks another).
    if (!same || next.activeId !== cur.activeId) tabs.value = { ...next, rev: Math.max(next.rev, cur.rev) };
  });
}

// ---------------------------------------------------------------- history

let pendingVisits: { url: string; title?: string; at: number; by: "you" | "agent"; run?: string; runName?: string; profile?: string }[] = [];
let pendingTitles: { url: string; title: string }[] = [];
let flushTimer: ReturnType<typeof setTimeout> | null = null;

/** Record a visit. Private tabs are dropped here and nowhere else gets to see them (not the Browser's list, not the host's). */
export function noteVisit(tab: Tab, url: string, title?: string) {
  if (tab.private) return;
  pendingVisits.push({ url, title, at: Date.now(), by: tab.agent ? "agent" : "you", ...(tab.agent && tab.run ? { run: tab.run.id, runName: tab.run.name } : {}), ...(tab.profile && !tab.agent ? { profile: tab.profile } : {}) });
  schedule();
}
export function noteTitle(tab: Tab, url: string, title: string) {
  if (tab.private || !title) return;
  pendingTitles.push({ url, title });
  schedule();
}
function schedule() { if (!flushTimer) flushTimer = setTimeout(() => { flushTimer = null; void flushHistory(); }, 1200); }

export function flushHistory(): Promise<void> {
  if (!pendingVisits.length && !pendingTitles.length) return Promise.resolve();
  const visits = pendingVisits, titles = pendingTitles;
  pendingVisits = []; pendingTitles = [];
  return enqueue(async () => {
    let list: HistoryEntry[] = [];
    try { list = (await mini.kv.get<HistoryEntry[]>(KV.history)) ?? []; } catch { list = history.value; }
    // visits and title patches were queued in time order; replay: titles after the visits they belong to
    for (const v of visits) list = recordVisit(list, { url: v.url, title: v.title, at: v.at }, { by: v.by, run: v.run, runName: v.runName, profile: v.profile });
    for (const t of titles) list = updateTitle(list, t.url, t.title);
    history.value = list;
    try { await mini.kv.set(KV.history, list); } catch (e) { console.warn("history not saved", e); }
    await mirrorToHost(visits, titles);
  });
}

/** Tell the host about each visit, so its history (sealed, with who opened it) is complete. Failures are not the Browser's problem. */
async function mirrorToHost(visits: typeof pendingVisits, titles: typeof pendingTitles) {
  if (!visits.length) return;
  const latestTitle = new Map(titles.map((t) => [t.url, t.title] as const));
  const posted: HistoryEntry[] = [];
  for (const v of visits) {
    try {
      const r = await mini.request<{ recorded?: boolean; entry?: HostHistoryRow }>("POST", "/api/v1/history", toHostBody({ ...v, title: latestTitle.get(v.url) ?? v.title }));
      if (r?.recorded && r.entry) posted.push(fromHost(r.entry));
    } catch { return; /* no host, locked, or an older host: the Browser's own list still has it */ }
  }
  if (posted.length) hostHistory.value = [...hostHistory.value, ...posted];
}

if (typeof window !== "undefined") window.addEventListener("pagehide", () => { void flushHistory(); });

export async function loadHistory() {
  history.value = (await mini.kv.get<HistoryEntry[]>(KV.history)) ?? [];
  await loadHostHistory();
}

/** The host's list, newest 400 (what the page can list). Left as it was when the host cannot answer. */
export async function loadHostHistory() {
  try {
    const r = await mini.request<{ entries?: HostHistoryRow[] }>("GET", "/api/v1/history?limit=400");
    hostHistory.value = (r?.entries ?? []).map(fromHost).sort((a, b) => a.visitedAt - b.visitedAt);
  } catch { /* standalone, locked or an older host */ }
}

/**
 * Delete browsing data from the Browser: with no `pred`, everything here and on the host (the same as Settings, Privacy and
 * data, Delete Browsing Data); with one, the matching entries of the Browser's own list and the host's rows with those ids.
 */
export function clearHistory(pred?: (h: HistoryEntry) => boolean) {
  return enqueue(async () => {
    const cur = (await mini.kv.get<HistoryEntry[]>(KV.history)) ?? [];
    const next = pred ? cur.filter((h) => !pred(h)) : [];
    history.value = next;
    await mini.kv.set(KV.history, next);
    if (!pred) {
      try { await mini.request("POST", "/api/v1/data/clear-browsing", {}); hostHistory.value = []; } catch { /* the host list stays; the page still shows it */ }
      return;
    }
    const gone = hostHistory.value.filter(pred);
    for (const g of gone) {
      if (!g.id) continue;
      try { await mini.request("DELETE", `/api/v1/history?id=${encodeURIComponent(g.id)}`); } catch { return; }
    }
    if (gone.length) { const ids = new Set(gone.map((g) => g.id)); hostHistory.value = hostHistory.value.filter((h) => !ids.has(h.id)); }
  });
}

// ---------------------------------------------------------------- bookmarks

export async function loadBookmarks() {
  bookmarks.value = (await mini.kv.get<BookmarksState>(KV.bookmarks)) ?? emptyBookmarks();
}

export function mutateBookmarks(fn: (s: BookmarksState) => BookmarksState) {
  return enqueue(async () => {
    let cur: BookmarksState;
    try { cur = (await mini.kv.get<BookmarksState>(KV.bookmarks)) ?? emptyBookmarks(); } catch { cur = bookmarks.value; }
    const next = fn(cur);
    bookmarks.value = next;
    await mini.kv.set(KV.bookmarks, next);
    return next;
  });
}
export const bm = { add: addBookmark, remove: removeBookmark, addFolder, removeFolder, move: moveBookmark };

// ---------------------------------------------------------------- boot

export async function boot(opts: { wipePrivate: boolean }) {
  const init = await miniReady();
  settings.value = readSettings(init.settings);
  if (standalone) {
    const stored = await mini.kv.get<Partial<Settings>>(KV.settings);
    if (stored) settings.value = readSettings({ ...stored });
  }
  mini.on("settings", (s: Record<string, unknown>) => { settings.value = readSettings(s); });
  if (opts.wipePrivate) {
    // A fresh Browser session never restores private tabs (their webview data is gone).
    try { await mini.kv.delete(KV.private); } catch { /* nothing stored */ }
  }
  const shared = (await mini.kv.get<TabsState>(KV.tabs)) ?? emptyTabs();
  const priv = opts.wipePrivate ? null : await mini.kv.get<PrivateState>(KV.private);
  const all = [...shared.tabs.filter((t) => !t.private), ...(priv?.tabs ?? []).filter((t) => t.private)];
  const wanted = viewParams().tabId as string | undefined;
  const focus = await mini.kv.get<{ tabId?: string }>(KV.focus);
  const active = [wanted, shared.activeId, focus?.tabId].find((id) => id && all.some((t) => t.id === id)) ?? null;
  tabs.value = { tabs: all, groups: shared.groups ?? [], activeId: active, rev: shared.rev ?? 0 };
  await Promise.all([loadHistory(), loadBookmarks(), loadIcons(), loadThumbs(), loadDownloads(), loadSitePerms()]);
  noteSnoozed();
  ready.value = true;
}

// ---------------------------------------------------------------- snooze

let snoozedSeen = new Map<string, number>();
const snoozedNow = () => new Map(tabs.value.tabs.filter((t) => t.snoozedUntil).map((t) => [t.id, t.snoozedUntil!] as const));

/**
 * Bring back tabs whose time has come (this view's own check; the headless worker does the same on a schedule so tabs
 * return with no Browser view open). Returns the tabs that came back because their time passed, from either source;
 * a tab the person opened early is not reported.
 */
export async function wakeSnoozed(now = Date.now()): Promise<Tab[]> {
  if (tabs.value.tabs.some((t) => t.snoozedUntil && t.snoozedUntil <= now)) await dispatch({ type: "wakeDue", now });
  const cur = snoozedNow();
  const back = tabs.value.tabs.filter((t) => snoozedSeen.has(t.id) && !cur.has(t.id) && snoozedSeen.get(t.id)! <= now + 2000);
  snoozedSeen = cur;
  return back;
}
/** Remember what is snoozed so a later return is noticed. */
export const noteSnoozed = () => { snoozedSeen = snoozedNow(); };

export const homeUrl = () => {
  const h = settings.value.homePage;
  return h && h !== "mini://newtab" ? h : INTERNAL_SCHEME + "newtab";
};
