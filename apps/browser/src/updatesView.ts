// Page updates in a Browser view: which open tabs wear the mark, which pages have a row (sidebar.ts publishes them) and what "New for
// you" on the new tab page lists; what counts as having looked; and the way to a change from the sidebar, the Dashboard or an alert.
// What is new is decided in watch/updates.ts.
//
// Looked at: the page was shown, in front of the person, from a load that began after the change was found. A page loaded before still
// shows the old one, and Mini never reloads it by itself, since words typed in it would be lost: it offers Reload, once per change.
import { computed, effect, signal, untracked } from "@preact/signals";
import { newUpdates, placeUpdates, updateOfNews, updateTitle, updateWhat, type PageUpdate } from "./core/pageUpdates";
import { NEVER_KV_KEY } from "./core/lookAgain";
import { control, cover, iframeSrc, pages, visible } from "./pages";
import { mini } from "./mini";
import { putStartUpdates } from "./startUpdates";
import { activeTab, tabs } from "./state";
import { opensAt } from "./watch/posts/words";
import { readUpdates, setSeen, UPDATES_KV } from "./watch/updates";
import { readWatches, WATCH_KV } from "./watch/store";

/** What the watches found and the person has not looked at. */
export const pageUpdates = signal<readonly PageUpdate[]>([]);
/** Where each new one is said: on an open tab's row, or in a row of its own. */
export const placedUpdates = computed(() => placeUpdates(pageUpdates.value, tabs.value.tabs));

const host = { cap: (capability: string, op: string, args?: Record<string, unknown>) => mini.cap<Record<string, unknown>>(capability, op, args) };
/** The parts of storage the news is made of. */
const PARTS = new Set<string>([WATCH_KV.list, WATCH_KV.events, UPDATES_KV.seen, NEVER_KV_KEY]);
let round = 0;
/** Read what the watcher keeps. A failed read leaves what is shown as it is. */
export async function loadUpdates(): Promise<void> {
  const mine = ++round, workspace = mini.context?.workspace;
  const read = await readUpdates(host).catch(() => null);
  if (!read || mine !== round || mini.context?.workspace !== workspace) return;
  const list = read.map(updateOfNews);
  if (JSON.stringify(list) !== JSON.stringify(pageUpdates.peek())) pageUpdates.value = list;
}

async function looked(list: readonly PageUpdate[]): Promise<void> {
  if (!list.length) return;
  await setSeen(host, list.map((u) => u.id), true, Math.max(...list.map((u) => u.at)));
  await loadUpdates();
}
/** "Mark as seen" on a row: one watch, or all of them with null. Said with an Undo that needs no Browser view to be open still. */
export async function markUpdatesSeen(id: string | null): Promise<void> {
  const list = newUpdates(pageUpdates.peek()).filter((u) => id === null || u.id === id), ids = list.map((u) => u.id);
  await looked(list);
  // No page is named: the row may have stood under a cover, and a toast does not.
  if (ids.length) await host.cap("notify", "toast", { text: ids.length === 1 ? "Marked as seen." : `Marked ${ids.length} page updates as seen.`, action: "Undo", undo: { action: "browser.watch.seen.v1", input: { ids, seen: false } } }).catch(() => {});
}

/** Tab id -> when the load it shows began. */
const loadBegan = new Map<string, number>();
const isLive = (tabId: string) => !!pages.peek()[tabId]?.wvId || !!iframeSrc.peek()[tabId];
/** The tab shows its page from before the change was found. */
const isOlder = (tabId: string, u: PageUpdate) => isLive(tabId) && !pages.peek()[tabId]?.loading && !((loadBegan.get(tabId) ?? 0) >= u.at);

/** Bring the changed words into view once the page is up. Not for a page from before the change, which does not have them. */
async function showWords(tabId: string, u: PageUpdate): Promise<void> {
  if (!u.quote || isOlder(tabId, u)) return;
  try { void (await import("./passageOpen")).showPassage(tabId, u.quote); } catch { /* the page is shown without them */ }
}

/** The person goes to a tab by its marked row: once it is there, to what changed. Ask before the tab is brought forward. */
export function wayToChange(tabId: string): (() => Promise<void>) | undefined {
  const u = placedUpdates.peek().tabs.get(tabId);
  return u && (() => showWords(tabId, u));
}

/** Where an update opens (viewHandoff.ts), looked at before or not: the tab that shows its page, else the page. Null: not watched any more. */
export async function updateTarget(id: string): Promise<Record<string, unknown> | null> {
  const w = (await readWatches(host)).find((x) => x.id === id);
  if (!w) return null;
  const { at = 1, quote } = w.lastMatch ?? {}, news = w.rule.kind === "posts" ? (await readUpdates(host)).find((x) => x.id === id) : undefined;
  const seen = w.lastMatch?.posts, u = news ? updateOfNews(news) : seen ? updateOfNews({ id, title: w.title, at, posts: seen, ...opensAt(seen, w) }) : updateOfNews({ id, url: w.url, title: w.title, at, ...(quote ? { quote } : {}) });
  const [tabId] = [...placeUpdates([u], tabs.peek().tabs).tabs.keys()];
  const words = u.quote && !(tabId && isOlder(tabId, u)) ? { quote: u.quote } : {};
  return tabId ? { tabId, ...words } : { url: u.url, ...words };
}

/** "New for you" on the new tab page: the same list. Opening a row goes to the change; clearing one is having looked at it. */
const toNewTabPage = (list: readonly PageUpdate[]) => putStartUpdates("watch", newUpdates(list).map((u) => ({
  id: u.id, kind: "changed" as const, url: u.url, title: updateTitle(u), at: u.at, ...(u.what ? { what: updateWhat(u) } : {}),
  open: async () => { await (await import("./viewHandoff")).handleViewParams({ update: u.id }, { say: (text) => mini.ui.toast(text) }); },
  dismiss: () => markUpdatesSeen(u.id),
})));

/** The toast's button; the shell sends the word back as `toast.action`. */
export const RELOAD_FOR_UPDATE = "Reload to see it";
let offered: { tabId: string; u: PageUpdate } | null = null;
const offeredBefore = new Set<string>();

function offerReload(tabId: string, u: PageUpdate): void {
  const key = `${u.id}:${u.at}`;
  if (offeredBefore.has(key)) return;
  offeredBefore.add(key);
  offered = { tabId, u };
  mini.ui.toast(u.what ? `This page changed: ${updateWhat(u)}` : "This page changed.", RELOAD_FOR_UPDATE);
}

async function reloadForUpdate(): Promise<void> {
  const o = offered;
  offered = null;
  if (!o || !tabs.peek().tabs.some((t) => t.id === o.tabId)) return;
  await control(o.tabId, "reload");
  await showWords(o.tabId, o.u);
}

/** Keep the updates in step, notice when the person looks at one, and offer Reload on an older page. Returns the stop. */
export function startUpdates(): () => void {
  const here = (e: { appId?: string; workspace?: string }) => e?.appId === mini.app?.id && e.workspace === mini.context?.workspace;
  const load = () => { void loadUpdates(); };
  const stops = [
    mini.on?.("context", () => { round++; pageUpdates.value = []; offered = null; load(); }),
    mini.on?.("storage.changed", (e: { appId?: string; workspace?: string; key?: string }) => {
      if (here(e) && e.key && PARTS.has(e.key)) load();
    }),
    mini.on?.("events.lagged", load),
    mini.on?.("command", (c: { name: string; args?: unknown }) => {
      if (c?.name === "toast.action" && (c.args as { action?: unknown } | undefined)?.action === RELOAD_FOR_UPDATE) void reloadForUpdate().catch((e) => mini.ui.toastError((e as Error).message));
    }),
    effect(() => { const list = pageUpdates.value; untracked(() => toNewTabPage(list)); }),
    effect(() => {
      const now = pages.value;
      for (const id of loadBegan.keys()) if (!now[id]) loadBegan.delete(id);
      for (const [id, p] of Object.entries(now)) if (p.loading && !loading.has(id)) { loading.add(id); loadBegan.set(id, Date.now()); } else if (!p.loading) loading.delete(id);
    }),
    effect(() => {
      const t = activeTab.value, u = t && placedUpdates.value.tabs.get(t.id), p = t && pages.value[t.id];
      if (!t || !u || !visible.value || cover.value || !p || p.loading || p.failed || p.stopped || p.elsewhere || !(p.wvId || iframeSrc.value[t.id])) return;
      untracked(() => { if (isOlder(t.id, u)) offerReload(t.id, u); else void looked([u]).catch(() => {}); });
    }),
  ];
  load();
  return () => { for (const stop of stops) stop?.(); offered = null; toNewTabPage([]); };
}
const loading = new Set<string>();

/** Tests: start again. */
export function resetUpdatesForTests(): void { round++; pageUpdates.value = []; offered = null; offeredBefore.clear(); loadBegan.clear(); loading.clear(); }
