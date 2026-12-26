// The icon a page shows now, for the tabs whose page changed its icon while it was open: an unread count, a build that passed.
// Kept by tab and only while its page is open. The site's own icon (icons.ts) stays the one for bookmarks, history and the next start.
//
// A page is asked now and then (core/scripts.ts `iconNowScript`): nothing is left running in it, and one that never changes its icon is
// only ever asked. Asking also sets how often a row may change, so a page that swaps its icon without end cannot keep the sidebar busy.
import { signal } from "@preact/signals";
import { readIcon, siteIcons } from "./icons";
import { iconNowScript } from "./core/scripts";
import { hostOf, isWebUrl } from "./core/url";

export interface TabIcon { host: string; icon: string; motion?: string }
export const tabIcons = signal<Readonly<Record<string, TabIcon>>>({});

/** A page whose icon is followed: an ordinary web tab's, never a private or an agent's one. */
export interface IconPage { id: string; wvId: string; url: string; front: boolean; loading: boolean }

/** How long until a page is asked again: the tab in front, one behind it, and one that was quiet for a while or swaps without end. */
export const ASK_MS = { front: 3000, behind: 10_000, calm: 30_000 } as const;
/** Asks in a row with no change after which a page behind is asked calmly. A change of its title asks it soon again. */
const QUIET = 6;
/** Changes in a row after which the page is taken to swap its icon without end. */
const RESTLESS = 4;

interface Watch { page: IconPage; due: number; asked: number; doc?: number; n: number; quiet: number; changes: number; busy: boolean }
const watches = new Map<string, Watch>();
let evalPage: ((tabId: string, script: string) => Promise<unknown>) | null = null;
let timer: ReturnType<typeof setTimeout> | undefined;

const unseen = () => typeof document !== "undefined" && document.visibilityState === "hidden";

function show(id: string, next: TabIcon | undefined) {
  const was = tabIcons.value[id];
  if (!next && !was) return;
  if (next && was && was.host === next.host && was.icon === next.icon && was.motion === next.motion) return;
  const { [id]: _was, ...rest } = tabIcons.value;
  tabIcons.value = next ? { ...rest, [id]: next } : rest;
}

function arm() {
  clearTimeout(timer);
  timer = undefined;
  if (!evalPage || unseen()) return;
  let next = Infinity;
  for (const w of watches.values()) if (!w.busy && !w.page.loading) next = Math.min(next, w.due);
  if (next < Infinity) timer = setTimeout(tick, Math.max(50, next - Date.now()));
}

function tick() {
  const now = Date.now();
  for (const w of watches.values()) if (!w.busy && !w.page.loading && w.due <= now) void ask(w);
  arm();
}

const wait = (w: Watch) => (w.changes >= RESTLESS ? ASK_MS.calm : w.page.front ? ASK_MS.front : w.quiet >= QUIET ? ASK_MS.calm : ASK_MS.behind);
/** When to ask next. An ask that something asked for meanwhile keeps its earlier time. */
const again = (w: Watch) => { w.due = Math.min(w.due, w.asked + wait(w)); };

/** A view that goes away can lose its answer. */
async function answer(id: string, script: string): Promise<unknown> {
  let late: ReturnType<typeof setTimeout> | undefined;
  try { return await Promise.race([evalPage?.(id, script), new Promise<null>((r) => { late = setTimeout(() => r(null), 4000); })]); } finally { clearTimeout(late); }
}

async function ask(w: Watch) {
  const { id, url, wvId } = w.page, host = hostOf(url);
  const same = () => watches.get(id) === w && w.page.wvId === wvId && hostOf(w.page.url) === host && !w.page.loading;
  w.busy = true;
  w.asked = Date.now();
  w.due = Infinity;
  try {
    const now = await answer(id, iconNowScript(new URL(url).origin)) as { doc?: unknown; n?: unknown } | null | undefined;
    if (!same() || typeof now?.doc !== "number" || typeof now.n !== "number") return;
    if (now.doc === w.doc && now.n === w.n) { w.quiet++; w.changes = 0; return; }
    const first = w.doc !== now.doc;
    w.doc = now.doc; w.n = now.n;
    if (!first) { w.changes++; w.quiet = 0; }
    if (now.n === 0) { show(id, undefined); return; }
    const read = await readIcon(url, (s) => evalPage?.(id, s) ?? Promise.resolve(null), true);
    // One that can't be read leaves the site's own icon: a count from before would no longer be true.
    if (same()) show(id, read && read.icon !== siteIcons.value[host] ? { host, icon: read.icon, ...(read.motion ? { motion: read.motion } : {}) } : undefined);
  } catch { /* the page was busy or went away: asked again later */ }
  finally { w.busy = false; again(w); arm(); }
}

/** The open pages whose icon to follow, whenever that list may have changed. What was known of a page that is gone is forgotten. */
export function followIcons(pages: readonly IconPage[]): void {
  const ids = new Set(pages.map((p) => p.id));
  for (const id of watches.keys()) if (!ids.has(id)) watches.delete(id);
  for (const id of Object.keys(tabIcons.value)) if (!ids.has(id)) show(id, undefined);
  let changed = false;
  for (const page of pages) {
    const w = watches.get(page.id), now = Date.now();
    if (!w || w.page.wvId !== page.wvId || hostOf(w.page.url) !== hostOf(page.url)) {
      show(page.id, undefined);
      watches.set(page.id, { page, due: now, asked: 0, n: 0, quiet: 0, changes: 0, busy: false });
      changed = true;
      continue;
    }
    const was = w.page;
    w.page = page;
    if (was.loading && !page.loading) { w.due = now; w.quiet = 0; changed = true; }
    else if (was.front !== page.front && !w.busy) { w.due = Infinity; again(w); changed = true; }
  }
  if (changed || !timer) arm();
}

/** The page changed its title, as most do together with a count on their icon: ask it soon. */
export function iconMayChange(tabId: string): void {
  const w = watches.get(tabId);
  if (!w || w.changes >= RESTLESS) return;
  w.quiet = 0;
  const due = Math.max(Date.now() + 300, w.asked + ASK_MS.front);
  if (due < w.due) { w.due = due; arm(); }
}

/** Follow the icons of open pages with this way to ask them. Nothing is asked while no one can see the window. */
export function startTabIcons(run: (tabId: string, script: string) => Promise<unknown>): () => void {
  evalPage = run;
  const seen = () => { if (!unseen()) { const now = Date.now(); for (const w of watches.values()) w.due = Math.min(w.due, now); } arm(); };
  if (typeof document !== "undefined") document.addEventListener("visibilitychange", seen);
  arm();
  return () => {
    if (typeof document !== "undefined") document.removeEventListener("visibilitychange", seen);
    clearTimeout(timer); timer = undefined;
    evalPage = null; watches.clear(); tabIcons.value = {};
  };
}

export const followable = (t: { url: string; private?: boolean; agent?: boolean; peek?: boolean; sleeping?: boolean }): boolean =>
  !t.private && !t.agent && !t.peek && !t.sleeping && isWebUrl(t.url);
