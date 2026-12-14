// Tab operations shared by the main view and the sidebar commands.
import { signal } from "@preact/signals";
import { closedEntry, closedIds, closedToday, isTabId, keptClosedIds, popClosed, pushClosed, readClosed, takeClosed, takeClosedById, type ClosedTab } from "./core/closed";
import { KIN_RECLOSE_ACTION } from "./core/sidebar";
import { findTab, type TabAction } from "./core/tabs";
import { cleanZoom } from "./core/siteZoom";
import type { OpenedBy } from "./core/kinOpened";
import { KV, type Tab } from "./core/types";
import { INTERNAL_SCHEME, isInternal } from "./core/url";
import { copyText } from "./clipboard";
import { mini, openBrowserView, viewInstance } from "./mini";
import { readBeforeClose } from "./lookAgain";
import { canPlace } from "./core/ownership";
import { closePage, hidePageNow, navigate, owners, preconnectUrl, restoreScrollOnLoad, scrollOf, sleepTab } from "./pages";
import { dispatch, homeUrl, tabs, uid } from "./state";
import { occlude } from "./shell";
import { useEffect } from "preact/hooks";
import { profileField } from "./core/identity";
import { newTabIdentity } from "./profileState";

/**
 * Open a tab. `profile` is the project profile (`project-<key>`); without one a tab opens in the profile the person chose for
 * new tabs, or, when it opens next to another tab (`after`), in that tab's profile, so "open beside" stays in its project.
 */
export async function openTab(url: string, opts: { private?: boolean; after?: string; activate?: boolean; group?: string | null; parentId?: string | null; profile?: string | null; privateZoom?: number; openedBy?: OpenedBy } = {}) {
  const id = uid("t");
  if (!opts.private && opts.activate !== false) preconnectUrl(url);
  const beside = opts.after ? findTab(tabs.value.tabs, opts.after) : undefined;
  const profile = opts.private ? undefined
    : opts.profile !== undefined ? opts.profile ?? undefined
    : beside && !beside.private && !beside.agent ? beside.profile
    : profileField(newTabIdentity.value);
  const actions: TabAction[] = [{ type: "open", id, url, private: !!opts.private, after: opts.after, group: opts.group, activate: opts.activate ?? true, now: Date.now(), parentId: opts.parentId, ...(profile ? { profile } : {}), ...(opts.openedBy ? { openedBy: opts.openedBy } : {}) }];
  // Private tabs don't use remembered site zoom. Seed the duplicate before its page opens, without updating the site preference.
  if (opts.private && typeof opts.privateZoom === "number" && Number.isFinite(opts.privateZoom)) {
    actions.push({ type: "update", id, patch: { zoom: cleanZoom(opts.privateZoom) } });
  }
  await dispatch(...actions);
  return id;
}

export const newTab = (opts: { private?: boolean } = {}) => openTab(INTERNAL_SCHEME + "newtab", { private: opts.private });
export const newHomeTab = () => openTab(homeUrl());

export async function activate(id: string) {
  const t = findTab(tabs.peek().tabs, id);
  if (t && t.sleeping && !t.private) preconnectUrl(t.url);
  await dispatch({ type: "activate", id, now: Date.now() });
}

/** Keyboard navigation stays in this pane and privacy mode. Sleeping tabs wake on activation. */
export function switchableTabs() {
  const { tabs: list, activeId } = tabs.peek();
  const current = findTab(list, activeId);
  const held = owners.peek(), me = viewInstance(), now = Date.now();
  return list.filter(t => !t.snoozedUntil && !t.agent && !pagesClosing.has(t.id) && (!t.peek || t.id === activeId)
    && t.private === !!current?.private && canPlace(held, t.id, me, now));
}

function replacementTab(id: string, preferredId?: string) {
  let best: Tab | undefined;
  for (const candidate of switchableTabs()) {
    if (candidate.id === id) continue;
    if (candidate.id === preferredId) return candidate;
    if (!best || candidate.lastActive > best.lastActive) best = candidate;
  }
  return best;
}

/** Keep the remaining selection in this pane; for Peek, prefer the opener if it is still here. */
export function closeActions(tab: Tab, preferredId?: string): TabAction[] {
  const close: TabAction = { type: "close", id: tab.id };
  const { activeId, tabs: list } = tabs.peek();
  if (activeId !== tab.id) return [close];
  const best = replacementTab(tab.id, preferredId);
  const now = Date.now();
  if (best) return [close, { type: "activate", id: best.id, now }];
  // The reducer cannot see pane ownership. Never show another pane's page while the local one closes.
  if (list.some(x => x.id !== tab.id && !x.snoozedUntil && !canPlace(owners.peek(), x.id, viewInstance(), now))) {
    return [close, { type: "open", id: uid("t"), url: `${INTERNAL_SCHEME}newtab`, private: tab.private, profile: tab.profile, now }];
  }
  return [close];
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
const readStored = async (requireComplete = false) => {
  const stored = await mini.kv.get(KV.closed);
  const list = readClosed(stored);
  // Ordinary Reopen consumes the newest record and rewrites the ring. Don't do that from a partial decode.
  if (requireComplete && stored !== undefined && (!Array.isArray(stored) || list.length !== stored.length)) {
    throw new Error("Couldn’t read the complete closed tab list.");
  }
  return list;
};
const tryReadStored = () => readStored().catch(() => null);
const keepClosed = (list: ClosedTab[]) => { closedList.value = list; closedCount.value = list.length; };

export async function loadClosed() {
  await closedSerial(async () => {
    const list = await tryReadStored();
    if (list) keepClosed(list);
  });
}

/** What to keep of a tab that is about to close, scroll position included. Null for tabs that are never kept. */
async function closing(t: Tab): Promise<ClosedTab | null> {
  if (t.private || t.agent || t.peek) return null;
  const scroll = await scrollOf(t.id).catch(() => undefined);
  return closedEntry(t, tabs.value.groups, scroll, Date.now());
}

/** Pages still being closed, by tab id: a tab reopened with its own id waits for its old page to be gone first. */
const pagesClosing = new Map<string, Promise<void>>();

/**
 * Close a tab. Answers whether it went into recently closed tabs with its own id, so Undo (`undoCloseTab`) can bring that
 * very tab back (flow TAB-03); a private, agent or blank tab is never kept and answers false.
 */
export async function closeTab(id: string): Promise<boolean> {
  const t = tabs.value.tabs.find((x) => x.id === id);
  if (!t || pagesClosing.has(id)) return false;
  // Off the screen at once: the scroll position is read from the hidden page, and the close finishes after it.
  hidePageNow(id);
  // Look again (Labs): the page is being left for good; its reading is asked for now and waited for, briefly, before it goes.
  const reading = readBeforeClose(id);
  // Reserve the history slot before the scroll read. A same-turn reopen must queue behind this close.
  const capture = closing(t);
  const stored = closedSerial(async () => {
    const entry = await capture;
    if (!entry) return false;
    // Do not rewrite the saved ring from a failed or partial read. The tab still closes without Undo.
    const next = pushClosed(await readStored(true), entry);
    await mini.kv.set(KV.closed, next);
    keepClosed(next);
    return entry.tabId === id;
  }).catch(() => false);
  const page = capture.then(async () => {
    await dispatch(...closeActions(t));
    await reading;
    await closePage(id);
  }).finally(() => { if (pagesClosing.get(id) === page) pagesClosing.delete(id); });
  pagesClosing.set(id, page);
  const [kept] = await Promise.all([stored, page]);
  return kept;
}

/** The sidebar action that undoes a close (flow TAB-03); `sidebar.close` names it in its answer when the tab can come back. */
export const UNDO_CLOSE_ACTION = "undoClose";

/**
 * Undo of a close (flow TAB-03): bring back the one tab the person just closed, with its own id, address, group (made again
 * when it is gone), pin, mute choice, profile and scroll, in front, through Shift+Cmd+T's path (`reopenClosed`), and take it out of
 * recently closed tabs. Answers the reopened tab's id, or null when it is no longer kept (reopened already, fell off the end)
 * or a tab with that id is open again.
 */
export async function undoCloseTab(tabId: string): Promise<string | null> {
  if (!isTabId(tabId) || tabs.value.tabs.some((t) => t.id === tabId)) return null;
  const list = await closedSerial(tryReadStored);
  if (!list) return null;
  const at = list.findIndex((e) => e.tabId === tabId);
  const sid = at < 0 ? undefined : closedIds(list)[at];
  if (!sid) return null;
  const back = await reopenClosed([sid]);
  return back[0]?.id ?? null;
}

/**
/**
 * Open closed tabs again, each in front, in its group (made again when it is gone) and scrolled back once it has loaded, and
 * take them out of the ring. `ids` are the sidebar's `closed:` ids (the Earlier fold, a past hour of the ribbon, flows TAB-33
 * and TAB-11); without them the tab closed last comes back, as Shift+Cmd+T (and the menu's "Reopen closed tab") does. The last
 * one opened is the one in front. Returns each tab's id with the record it came from, newest record first.
 *
 * Kin: when the record keeps the tab's own id (never for a private or agent tab, which are not recorded at all), it comes back
 * with that id and what it was opened from, as Kin's "Reopen" does, so the tabs opened from it, a note citing it, a chat that
 * found it and the room that remembers it find it again. When a tab with that id is open already (another view reopened it, or
 * an older record), it opens with a new id and no links, as Shift+Cmd+T always did: never a second tab with one id.
 */
export function reopenClosed(ids?: readonly string[]): Promise<{ id: string; entry: ClosedTab }[]> {
  return reopenFromHistory(list => {
    if (ids) return takeClosedById(list, ids);
    const { entry, rest } = popClosed(list);
    return { taken: entry ? [entry] : [], rest };
  }, ids === undefined);
}

/** Batch Reopen selects today's session entries from the same complete read that it consumes. */
export function reopenSessionClosed(since: number, enabled: () => boolean) {
  return reopenFromHistory(list => takeClosedById(list, enabled()
    ? closedToday(list, Date.now()).filter(x => x.tab.closedAt >= since).map(x => x.id)
    : []), true);
}

async function reopenFromHistory(select: (list: ClosedTab[]) => ReturnType<typeof takeClosedById>, requireComplete: boolean) {
  const taken = await closedSerial(async () => {
    // Keep the established no-match behavior for exact sidebar/Undo requests.
    const list = requireComplete ? await readStored(true) : await tryReadStored();
    if (!list) return [];
    const pick = select(list);
    if (!pick.taken.length) { keepClosed(list); return []; }
    await mini.kv.set(KV.closed, pick.rest);
    keepClosed(pick.rest);
    return pick.taken;
  });
  if (!taken.length) return [];
  const acts: TabAction[] = [];
  const restoringGroups = new Set<string>();
  const used = new Set<string>();
  const now = Date.now();
  const opening = (entry: ClosedTab, id: string, group: string | null, kin: boolean): TabAction => ({
    type: "open", id, url: entry.url, title: entry.title, group, pinned: !!entry.pinned, home: entry.home, activate: true, now,
    ...(entry.muted ? { muted: true } : {}),
    ...(entry.profile ? { profile: entry.profile } : {}),
    ...(kin && entry.parentId ? { parentId: entry.parentId } : {}), ...(kin && entry.openedBy ? { openedBy: entry.openedBy } : {}),
  });
  const opened: { id: string; entry: ClosedTab; group: string | null; kept: boolean }[] = [];
  // Oldest first, so the most recently closed ends up in front.
  for (const entry of [...taken].reverse()) {
    let group: string | null = null;
    const eg = entry.group;
    if (eg && !entry.pinned) {
      group = eg.id;
      // Use the saved id, not a display name. The reducer reuses a current group even on a storage retry.
      if (!restoringGroups.has(group)) {
        restoringGroups.add(group);
        acts.push({ type: "createGroup", id: group, name: eg.name, color: eg.color, ifMissing: true });
      }
    }
    const kept = entry.tabId && isTabId(entry.tabId) && !used.has(entry.tabId) && !tabs.value.tabs.some((t) => t.id === entry.tabId) ? entry.tabId : null;
    // Its old page may still be closing (Cmd+W then Shift+Cmd+T at once): that close must not take the new page's place.
    if (kept) { used.add(kept); await pagesClosing.get(kept)?.catch(() => {}); }
    const id = kept && !tabs.value.tabs.some((t) => t.id === kept) ? kept : uid("t");
    acts.push(opening(entry, id, group, id === kept));
    opened.push({ id, entry, group, kept: id === kept });
  }
  await dispatch(...acts);
  // Opened meanwhile with that id (the open above then changed nothing): a new id after all.
  for (const o of opened) {
    if (!o.kept || tabs.value.tabs.some((t) => t.id === o.id && t.openedAt === now)) continue;
    o.id = uid("t");
    await dispatch(opening(o.entry, o.id, o.group, false));
  }
  for (const o of opened) if (o.entry.scroll) restoreScrollOnLoad(o.id, o.entry.scroll);
  return opened.reverse().map(({ id, entry }) => ({ id, entry }));
}

// Sidebar closes refresh shared tabs before closeTab can reserve a history slot.
const sidebarCloses = new Set<Promise<unknown>>();
export async function trackSidebarClose<T>(command: Promise<T>): Promise<T> {
  sidebarCloses.add(command);
  try { return await command; }
  finally { sidebarCloses.delete(command); }
}

/** Shift+Cmd+T: open the tab that was closed last. Null only for confirmed empty history. */
export async function reopenClosedTab(): Promise<ClosedTab | null> {
  if (sidebarCloses.size) await Promise.allSettled(sidebarCloses);
  return (await reopenClosed())[0]?.entry ?? null;
}

/**
 * Kin (labs.kin): "Reopen" on a closed relative in a pulled thread, on the person's press. Brings back that one closed tab,
 * with its own id, address, title, scroll, profile and where it was opened from, in the background (the tab in front stays in
 * front), in its group when that group still exists. Answers the tab's id and the Undo action (`kin:reclose:<openedAt>`), or
 * null when the tab is no longer kept with its id, or a tab with that id is open.
 */
export async function reopenKinTab(tabId: string): Promise<{ ids: string[]; undo: string } | null> {
  if (!isTabId(tabId) || tabs.value.tabs.some((t) => t.id === tabId)) return null;
  const entry = await closedSerial(async () => {
    const list = await tryReadStored();
    if (!list) return null;
    const { entry: e, rest } = takeClosed(list, tabId);
    if (!e) return null;
    await mini.kv.set(KV.closed, rest);
    keepClosed(rest);
    return e;
  });
  if (!entry) return null;
  await pagesClosing.get(tabId)?.catch(() => {});
  const eg = entry.group;
  const group = eg && !entry.pinned
    ? (tabs.value.groups.find((x) => x.id === eg.id) ?? tabs.value.groups.find((x) => x.name === eg.name))?.id ?? null
    : null;
  const now = Date.now();
  await dispatch({
    type: "open", id: tabId, url: entry.url, title: entry.title, group, pinned: !!entry.pinned, home: entry.home, activate: false, now,
    ...(entry.muted ? { muted: true } : {}),
    ...(entry.parentId ? { parentId: entry.parentId } : {}), ...(entry.openedBy ? { openedBy: entry.openedBy } : {}),
    ...(entry.profile ? { profile: entry.profile } : {}),
  });
  if (!tabs.value.tabs.some((t) => t.id === tabId && t.openedAt === now)) return null;
  if (entry.scroll) restoreScrollOnLoad(tabId, entry.scroll);
  return { ids: [tabId], undo: `${KIN_RECLOSE_ACTION}${now}` };
}

/**
 * Kin's `kin:kept` question: of these closed tab ids, the ones `reopenKinTab` could still bring back (kept in recently closed
 * with their own id, and not open now). Read in the ring's own queue, so it never sees the ring halfway through a close or a
 * reopen; it writes nothing, not even this view's copy of the ring.
 */
export async function keptKinTabs(ids: unknown): Promise<string[]> {
  return closedSerial(async () => {
    const list = await tryReadStored();
    if (!list) return [];
    return keptClosedIds(list, ids, new Set(tabs.value.tabs.map((t) => t.id)));
  });
}

export async function duplicateTab(id: string) {
  const t = tabs.value.tabs.find((x) => x.id === id);
  if (t) await openTab(t.url, { private: t.private, after: id, group: t.group, profile: t.profile ?? null, privateZoom: t.private ? t.zoom : undefined });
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
export async function copyAndToast(text: string, done: string, failed: string, current?: () => boolean): Promise<boolean> {
  const ok = await copyText(text, current);
  if (current && !current()) return false;
  if (ok) mini.ui.toast(done); else mini.ui.toastError(failed);
  return ok;
}


// Split and pop-out are deliberate moves; passive and Shell layout hand-offs do not ask for this feedback.
const explicitMoveParams = (id: string) => ({ tabId: id, adoptFrom: viewInstance(), moveTab: true, reportMissingMove: true });

export async function splitTab(id: string) {
  openBrowserView({ view: "main", slot: "pane", newInstance: true, params: explicitMoveParams(id) });
  const current = tabs.peek().tabs.find(t => t.id === id);
  if (!current || tabs.peek().activeId !== id) return;
  const other = replacementTab(id);
  if (other) await activate(other.id);
  else await newTab({ private: current.private });
}
export function windowTab(id: string) {
  openBrowserView({ view: "main", slot: "window", newInstance: true, params: explicitMoveParams(id) });
}
