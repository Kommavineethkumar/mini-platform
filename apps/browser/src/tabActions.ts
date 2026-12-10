// Tab operations shared by the main view and the sidebar commands.
import { signal } from "@preact/signals";
import { closedEntry, popClosed, pushClosed, readClosed, takeClosed, type ClosedTab } from "./core/closed";
import type { TabAction } from "./core/tabs";
import { KV, type Tab } from "./core/types";
import { INTERNAL_SCHEME, isInternal } from "./core/url";
import { copyText } from "./clipboard";
import { mini, openBrowserView, viewInstance } from "./mini";
import { closePage, hidePageNow, navigate, restoreScrollOnLoad, scrollOf, sleepTab } from "./pages";
import { dispatch, homeUrl, tabs, uid } from "./state";
import { occlude } from "./shell";
import { useEffect } from "preact/hooks";
import { profileField } from "./core/identity";
import { newTabIdentity } from "./profileState";

/**
 * Open a tab. `profile` is the project profile (`project-<key>`); without one a tab opens in the profile the person chose for
 * new tabs, or, when it opens next to another tab (`after`), in that tab's profile, so "open beside" stays in its project.
 */
export async function openTab(url: string, opts: { private?: boolean; after?: string; activate?: boolean; group?: string | null; parentId?: string | null; profile?: string | null } = {}) {
  const id = uid("t");
  const beside = opts.after ? tabs.value.tabs.find((t) => t.id === opts.after) : undefined;
  const profile = opts.private ? undefined
    : opts.profile !== undefined ? opts.profile ?? undefined
    : beside && !beside.private && !beside.agent ? beside.profile
    : profileField(newTabIdentity.value);
  await dispatch({ type: "open", id, url, private: !!opts.private, after: opts.after, group: opts.group, activate: opts.activate ?? true, now: Date.now(), parentId: opts.parentId, ...(profile ? { profile } : {}) });
  return id;
}

export const newTab = (opts: { private?: boolean } = {}) => openTab(INTERNAL_SCHEME + "newtab", { private: opts.private });
export const newHomeTab = () => openTab(homeUrl());

export async function activate(id: string) {
  await dispatch({ type: "activate", id, now: Date.now() });
}

// ---------------------------------------------------------------- recently closed tabs (B1b)

/** How many closed tabs can be brought back; the menu item and Shift+Cmd+T follow it. */
export const closedCount = signal(0);
/**
 * The ring as this view last read or wrote it, newest first. The sidebar publisher lists today's part of it in the core
 * sidebar (flows TAB-33, TAB-11); other views' closes reach it through `loadClosed`.
 */
export const closedList = signal<readonly ClosedTab[]>([]);
let closedQueue: Promise<unknown> = Promise.resolve();
const closedSerial = <T>(fn: () => Promise<T>): Promise<T> => { const p = closedQueue.then(fn, fn); closedQueue = p.catch(() => {}); return p; };
const readStored = async () => readClosed(await mini.kv.get(KV.closed).catch(() => undefined));
const keepClosed = (list: ClosedTab[]) => { closedList.value = list; closedCount.value = list.length; };

export async function loadClosed() { await closedSerial(async () => keepClosed(await readStored())); }

/** What to keep of a tab that is about to close, scroll position included. Null for tabs that are never kept. */
async function closing(t: Tab): Promise<ClosedTab | null> {
  if (t.private || t.agent) return null;
  const scroll = await scrollOf(t.id).catch(() => undefined);
  return closedEntry(t, tabs.value.groups, scroll, Date.now());
}

export async function closeTab(id: string) {
  const t = tabs.value.tabs.find((x) => x.id === id);
  if (!t) return;
  // Off the screen at once: the scroll position is read from the hidden page, and the close finishes after it.
  hidePageNow(id);
  const entry = await closing(t);
  if (entry) void closedSerial(async () => {
    const next = pushClosed(await readStored(), entry);
    await mini.kv.set(KV.closed, next);
    keepClosed(next);
  }).catch(() => {});
  await dispatch({ type: "close", id });
  await closePage(id);
}

/**
 * Open closed tabs again, each in its group (made again when it is gone) and scrolled back once it has loaded, and take
 * them out of the ring. `ids` are the sidebar's `closed:` ids (the Earlier fold, a past hour of the ribbon); without them
 * the tab closed last comes back, as Shift+Cmd+T does. The last one opened is the one in front. Returns each new tab's id
 * with the record it came from, newest record first.
 */
export async function reopenClosed(ids?: readonly string[]): Promise<{ id: string; entry: ClosedTab }[]> {
  const taken = await closedSerial(async () => {
    const list = await readStored();
    const pick = ids ? takeClosed(list, ids) : (() => { const { entry, rest } = popClosed(list); return { taken: entry ? [entry] : [], rest }; })();
    if (!pick.taken.length) { keepClosed(list); return []; }
    await mini.kv.set(KV.closed, pick.rest);
    keepClosed(pick.rest);
    return pick.taken;
  });
  if (!taken.length) return [];
  const acts: TabAction[] = [];
  const made = new Map<string, string>();
  const opened: { id: string; entry: ClosedTab }[] = [];
  // Oldest first, so the most recently closed ends up in front.
  for (const entry of [...taken].reverse()) {
    let group: string | null = null;
    if (entry.group && !entry.pinned) {
      const g = tabs.value.groups.find((x) => x.id === entry.group!.id) ?? tabs.value.groups.find((x) => x.name === entry.group!.name);
      const again = made.get(entry.group.id);
      if (g) group = g.id;
      else if (again) group = again;
      else { group = entry.group.id; made.set(group, group); acts.push({ type: "createGroup", id: group, name: entry.group.name, color: entry.group.color }); }
    }
    const id = uid("t");
    acts.push({ type: "open", id, url: entry.url, title: entry.title, group, pinned: !!entry.pinned, activate: true, now: Date.now(), ...(entry.profile ? { profile: entry.profile } : {}) });
    opened.push({ id, entry });
  }
  await dispatch(...acts);
  for (const o of opened) if (o.entry.scroll) restoreScrollOnLoad(o.id, o.entry.scroll);
  return opened.reverse();
}

/** Shift+Cmd+T: open the tab that was closed last, in its group, and scroll it back when it has loaded. Null when there is none. */
export async function reopenClosedTab(): Promise<ClosedTab | null> {
  return (await reopenClosed())[0]?.entry ?? null;
}

export async function duplicateTab(id: string) {
  const t = tabs.value.tabs.find((x) => x.id === id);
  if (t) await openTab(t.url, { private: t.private, after: id, group: t.group, profile: t.profile ?? null });
}

export const pinTab = (id: string, pinned: boolean) => dispatch({ type: "pin", id, pinned });
export const sleepNow = (id: string) => sleepTab(id);
export const reopenOrNavigate = (id: string, url: string) => (isInternal(url) ? dispatch({ type: "update", id, patch: { url } }) : navigate(id, url));

/** While `open`, the shell shows snapshots in place of the native pages so this view's popups can be seen over them. */
export function useOcclusion(open: boolean, reason: string) {
  useEffect(() => {
    if (!open) return;
    return occlude(reason);
  }, [open]);
}

export { copyText } from "./clipboard";

/** Copy `text`, and say how it went: a plain toast when it worked, a failure toast (failure icon and colour, not the check mark) when it did not. */
export async function copyAndToast(text: string, done: string, failed: string): Promise<boolean> {
  const ok = await copyText(text);
  if (ok) mini.ui.toast(done); else mini.ui.toastError(failed);
  return ok;
}


export async function splitTab(id: string) {
  openBrowserView({ view: "main", slot: "pane", newInstance: true, params: { tabId: id, adoptFrom: viewInstance(), moveTab: true } });
  const other = tabs.value.tabs.find((t) => t.id !== id && !t.snoozedUntil);
  if (other) await activate(other.id);
}
export function windowTab(id: string) {
  openBrowserView({ view: "main", slot: "window", newInstance: true, params: { tabId: id, adoptFrom: viewInstance(), moveTab: true } });
}
