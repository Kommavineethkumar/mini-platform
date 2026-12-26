// Hide parts of a site (Labs, `labsHideParts`; docs/design/hide-parts.md), the live half: which page is told to hide what, and what
// is kept. A part goes away because the person pointed at it (hidePartsPick.ts), stays away on that site, and comes back from the
// list. What happens inside a page is core/hideParts.page.js.
//
// Kept per workspace on this device: the parts, by site. A private tab's are in memory and go with the tab, and what was kept is not
// used there. An Agent's tab is never touched.
import { computed, effect, signal } from "@preact/signals";
import { type HiddenPart, type HiddenStore, letGoScript, type PageParts, partsFor, readHidden, readPage, SAY_SCRIPT, setScript, showScript, STOP_SCRIPT, withParts } from "./core/hideParts";
import { KV, type Tab } from "./core/types";
import { heldSites, hiddenSites, hidePartsOn, mayHideParts, pageParts } from "./hidePartsLab";
import { mini } from "./mini";
import { pageColorAgain, pages, visible } from "./pages";
import { siteKey } from "./siteLayout";
import { activeTab, tabs } from "./state";
import { wv, type WebviewEvent } from "./webview";

/** The workspace's hidden parts. */
export const kept = signal<HiddenStore>({});
/** Private tabs: their parts, by tab id and site. */
export const privately = signal<Record<string, HiddenStore>>({});
/** Sites whose parts show for now (a private tab's by tab and site). Until Mini is opened again. */
const paused = signal<ReadonlySet<string>>(new Set());

const tabOf = (id: string): Tab | undefined => tabs.peek().tabs.find((t) => t.id === id);
const viewOf = (tabId: string) => pages.peek()[tabId]?.wvId;
const isSite = (s: string) => siteKey(`https://${s}/`) === s || siteKey(`http://${s}/`) === s;
/** Views that were given the script. */
const given = new Set<string>();
/** The newest address a view's own events reported: the tab's catches up a moment later. */
const urls = new Map<string, string>();
const turns = new Map<string, number>();

const urlOf = (t: Tab): string => { const id = viewOf(t.id); return (id && urls.get(id)) || t.url; };
const pauseKey = (t: Pick<Tab, "id" | "private">, host: string) => (t.private ? `${t.id}|${host}` : host);

/** The parts of the tab's site: all of them, also those for another page of it. */
export function siteParts(t: Pick<Tab, "id" | "url" | "private">): HiddenPart[] {
  const host = siteKey(t.url);
  return (host && (t.private ? privately.value[t.id] : kept.value)?.[host]) || [];
}
export const isPaused = (t: Pick<Tab, "id" | "url" | "private">): boolean => { const host = siteKey(t.url); return !!host && paused.value.has(pauseKey(t, host)); };

function setState(tabId: string, p: PageParts | undefined) {
  const now = pageParts.peek();
  if (!p && !(tabId in now)) return;
  if (p && JSON.stringify(now[tabId]) === JSON.stringify(p)) return;
  const { [tabId]: _old, ...rest } = now;
  pageParts.value = p ? { ...rest, [tabId]: p } : rest;
  // A bar at the top of the page may have given Mini's own bar its colour. It folds away first (core/hideParts.page.js).
  const count = (x: PageParts | undefined) => (x && x.mode !== "off" ? Object.values(x.parts).filter((y) => y.state === "hidden").length : 0);
  if (viewOf(tabId) && count(p) !== count(now[tabId])) setTimeout(() => pageColorAgain(tabId, true), 300);
}
const ask = async (wvId: string, script: string): Promise<PageParts | null> => readPage(await wv.eval(wvId, script).catch(() => null));

// ---------------------------------------------------------------- a page

/** When a page is asked again how it stands, after it was told: a part drawn late is hidden late. */
const LOOKS = [120, 500, 1500, 4000, 9000];

/** Bring one page in step. The script is put in again where it is missing, so this can run at every event of a page. */
export async function keep(tabId: string): Promise<void> {
  const t = tabOf(tabId), wvId = viewOf(tabId);
  if (!wvId) { setState(tabId, undefined); return; }
  const url = t && hidePartsOn.peek() && mayHideParts(t) ? urlOf(t) : "", host = siteKey(url);
  const list = host && t ? siteParts({ id: t.id, url, private: t.private }) : [];
  const mine = (turns.get(wvId) ?? 0) + 1;
  turns.set(wvId, mine);
  if (!host || !t || !list.length) {
    setState(tabId, undefined);
    if (given.delete(wvId)) await wv.eval(wvId, STOP_SCRIPT).catch(() => null);
    if (host && heldSites.get(tabId)?.includes(host)) await wv.eval(wvId, letGoScript()).catch(() => null);
    return;
  }
  given.add(wvId);
  const on = !paused.peek().has(pauseKey(t, host)), still = () => turns.get(wvId) === mine && viewOf(tabId) === wvId;
  // The page before this one may still answer: only what is said by the site itself counts.
  const told = await ask(wvId, setScript(host, partsFor(list, url), on));
  if (!still()) return;
  if (told && siteOf(told.host) === host) setState(tabId, told); else setState(tabId, undefined);
  for (const wait of LOOKS) {
    await new Promise((r) => setTimeout(r, wait));
    if (!still()) return;
    const said = await ask(wvId, SAY_SCRIPT);
    if (!still()) return;
    if (said && siteOf(said.host) === host) setState(tabId, said);
  }
}
const siteOf = (host: string) => siteKey(`https://${host}/`) ?? siteKey(`http://${host}/`);

/** Ask the page how it stands now, for the list that is about to be shown. */
export async function lookNow(tabId: string): Promise<void> {
  const wvId = viewOf(tabId), t = tabOf(tabId);
  if (!wvId || !t || !given.has(wvId)) return;
  const said = await ask(wvId, SAY_SCRIPT);
  if (said && viewOf(tabId) === wvId && siteOf(said.host) === siteKey(urlOf(t))) setState(tabId, said);
}

/** For an agent's reading: the parts are laid out of sight instead of taken away, so the reading has them and nothing moves. */
export async function readAside<T>(tabId: string, read: () => Promise<T>): Promise<T> {
  const wvId = viewOf(tabId);
  if (!wvId || !given.has(wvId) || pageParts.peek()[tabId]?.mode !== "on") return read();
  reading.set(wvId, (reading.get(wvId) ?? 0) + 1);
  await wv.eval(wvId, showScript("aside")).catch(() => null);
  try { return await read(); } finally {
    const left = (reading.get(wvId) ?? 1) - 1;
    if (left) reading.set(wvId, left); else { reading.delete(wvId); if (viewOf(tabId) === wvId) await wv.eval(wvId, showScript("on")).catch(() => null); }
  }
}
const reading = new Map<string, number>();

function onEvent(e: WebviewEvent) {
  if (e.event === "closed") { given.delete(e.id); urls.delete(e.id); turns.delete(e.id); return; }
  if (e.event !== "loading" && e.event !== "navigated" && e.event !== "loaded") return;
  if (e.url) urls.set(e.id, e.url);
  for (const [tabId, p] of Object.entries(pages.peek())) if (p.wvId === e.id) { void keep(tabId); return; }
}

// ---------------------------------------------------------------- what is kept

const workspace = () => mini.context?.workspace;
let writes: Promise<unknown> = Promise.resolve();
let reads = 0;
function write(fn: (s: HiddenStore) => HiddenStore): Promise<boolean> {
  const ws = workspace();
  const run = writes.then(async () => {
    try {
      for (let i = 0; i < 3 && workspace() === ws; i++) {
        const raw = await mini.kv.get<unknown>(KV.hiddenParts), next = fn(readHidden(raw, isSite));
        if (workspace() !== ws) return false;
        const swapped = await mini.kv.compareExchange?.(KV.hiddenParts, raw, next);
        if (swapped === false) continue;
        if (swapped === undefined) await mini.kv.set(KV.hiddenParts, next);
        if (workspace() === ws) { reads++; kept.value = next; }
        return true;
      }
    } catch { /* not kept */ }
    return false;
  });
  writes = run;
  return run;
}
export async function load(): Promise<void> {
  const mine = ++reads, ws = workspace();
  try { const next = readHidden(await mini.kv.get<unknown>(KV.hiddenParts), isSite); if (mine === reads && workspace() === ws && JSON.stringify(next) !== JSON.stringify(kept.peek())) kept.value = next; } catch { /* as before */ }
}

/**
 * Change the parts of the tab's site: every open page of it follows. True once it is kept. When it can't be kept it still holds
 * until Mini is opened again. For a private tab nothing is kept, and the answer is true.
 */
export async function changeParts(t: Pick<Tab, "id" | "private">, host: string, fn: (list: HiddenPart[]) => HiddenPart[]): Promise<boolean> {
  if (t.private) { privately.value = { ...privately.peek(), [t.id]: withParts(privately.peek()[t.id] ?? {}, host, fn) }; return true; }
  kept.value = withParts(kept.peek(), host, fn);
  return write((s) => withParts(s, host, fn));
}
/** "Pause for now": the site as it was made, until it is turned back or Mini is opened again. */
export function setPaused(t: Pick<Tab, "id" | "url" | "private">, on: boolean): void {
  const host = siteKey(t.url);
  if (!host) return;
  const next = new Set(paused.peek());
  if (on) next.add(pauseKey(t, host)); else next.delete(pauseKey(t, host));
  paused.value = next;
}
/** "Show again": these parts are forgotten. Answers how to bring them back. */
export async function showAgain(t: Pick<Tab, "id" | "url" | "private">, ids: readonly string[]): Promise<() => void> {
  const host = siteKey(t.url), gone = siteParts(t).filter((p) => ids.includes(p.id));
  if (!host || !gone.length) return () => {};
  await changeParts(t, host, (l) => l.filter((p) => !ids.includes(p.id)));
  return () => { if (!t.private || tabOf(t.id)) void changeParts(t, host, (l) => [...l.filter((p) => !ids.includes(p.id)), ...gone].sort((a, b) => a.at - b.at)); };
}

// ---------------------------------------------------------------- start

/** Follow the switch, the kept parts and the open pages until stopped. */
export function startHideParts(): () => void {
  let live = true, ws = workspace();
  const unhear = wv.onEvent(onEvent);
  // One page is told again only when something about it changed.
  const was = new Map<string, string>();
  const all = () => {
    const list = tabs.peek().tabs, ids = new Set(list.map((t) => t.id));
    for (const id of [...was.keys()]) if (!ids.has(id)) { was.delete(id); heldSites.delete(id); setState(id, undefined); }
    if (Object.keys(privately.peek()).some((id) => !ids.has(id))) privately.value = Object.fromEntries(Object.entries(privately.peek()).filter(([id]) => ids.has(id)));
    for (const t of list) {
      const host = siteKey(t.url), now = JSON.stringify([hidePartsOn.peek(), viewOf(t.id), t.url, t.private, host && isPaused(t), siteParts(t).map((p) => [p.id, p.page, p.at])]);
      if (was.get(t.id) === now) continue;
      was.set(t.id, now);
      void keep(t.id);
    }
  };
  const views = computed(() => Object.entries(pages.value).map(([id, p]) => `${id}:${p.wvId ?? ""}`).join());
  void load();
  const stopContext = mini.on("context", () => { if (workspace() !== ws) { ws = workspace(); reads++; kept.value = {}; paused.value = new Set(); void load(); } });
  const stopEffect = effect(() => {
    void [hidePartsOn.value, kept.value, privately.value, paused.value, tabs.value.tabs, views.value];
    queueMicrotask(() => { if (live) all(); });
  });
  const stopSites = effect(() => { const now = Object.keys(kept.value).filter((h) => !paused.value.has(h)); if (now.join() !== hiddenSites.peek().join()) hiddenSites.value = now; });
  // Another window may have hidden something meanwhile, and a page behind others may have drawn a part since.
  const stopSeen = effect(() => { const id = activeTab.value?.id; if (visible.value && hidePartsOn.peek()) { void load(); if (id) void lookNow(id); } });
  return () => { live = false; unhear(); stopContext(); stopEffect(); stopSites(); stopSeen(); hiddenSites.value = []; };
}

/** Tests: start over. */
export function resetHidePartsForTests(): void {
  given.clear(); urls.clear(); turns.clear(); reading.clear(); reads++;
  kept.value = {}; privately.value = {}; paused.value = new Set(); pageParts.value = {}; hiddenSites.value = []; heldSites.clear();
}
