// Tab operations shared by the main view and the sidebar commands.
import { signal } from "@preact/signals";
import { CLOSED_CAP, closedEntry, closedGroups, closedIds, closedToday, isTabId, keptClosedIds, popClosed, pushClosed, pushClosedBatch, readClosed, tabsBefore, takeClosed, takeClosedById, type ClosedTab } from "./core/closed";
import { projectTabOf, withOpenNeighbour, type ProjectTab } from "./core/projectTabs";
import { onForgetClosed } from "./forgetClosed";
import { projectTabIds, rememberProjectTabs } from "./projectTabs";
import { KIN_RECLOSE_ACTION } from "./core/sidebar";
import { stillGiven } from "./core/across";
import { findTab, groupTail, tabName, type TabAction } from "./core/tabs";
import { uniqueGroupName } from "./core/groupName";
import { withPages, type GroupFrom } from "./core/groupFrom";
import { knownTitle } from "./core/knownTitle";
import { cleanZoom } from "./core/siteZoom";
import type { OpenedBy } from "./core/kinOpened";
import { KV, type Tab } from "./core/types";
import { INTERNAL_SCHEME, isInternal, isWebUrl } from "./core/url";
import { copyText } from "./clipboard";
import { mini, openBrowserView, viewInstance } from "./mini";
import { readBeforeClose } from "./lookAgain";
import { startCloseTimer } from "./closeTiming";
import { canPlace, ownerOf } from "./core/ownership";
import { keepsTime, nextReturn } from "./core/snooze";
import { canCloseDuplicates, duplicatesToClose, type DuplicatePick } from "./core/sameTabs";
import { closePage, hidePageNow, navigate, owners, preconnectUrl, restoreScrollOnLoad, scrollOf, sleepTab, waitingScroll } from "./pages";
import { ensureWakeSchedule } from "./snoozeRuns";
import { allHistory, bookmarks, dispatch, homeUrl, noteSnoozed, refreshTabs, tabs, uid } from "./state";
import { pickClosedWindow } from "./core/windows";
import { dropWindowRecords, listWindowRecords, putWindowRecordBack, takeWindowRecord } from "./windowMemory";
import { storedOwners } from "./handoffClaim";
import { occlude } from "./shell";
import { useEffect } from "preact/hooks";
import { profileField } from "./core/identity";
import { OPEN_ALL_CAP, bookmarkUrlKey } from "./core/bookmarks";
import { newTabIdentity } from "./profileState";

const titleKnownFor = (url: string, profile: string | undefined) => knownTitle(url, { history: allHistory.peek(), bookmarks: bookmarks.peek(), profile });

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
  // Behind the tab in front, the page is not loaded until it is shown: its row takes the title this computer already knows.
  const title = !opts.private && opts.activate === false ? titleKnownFor(url, profile) : "";
  const actions: TabAction[] = [{ type: "open", id, url, ...(title ? { title } : {}), private: !!opts.private, after: opts.after, group: opts.group, activate: opts.activate ?? true, now: Date.now(), parentId: opts.parentId, ...(profile ? { profile } : {}), ...(opts.openedBy ? { openedBy: opts.openedBy } : {}) }];
  // Private tabs don't use remembered site zoom. Seed the duplicate before its page opens, without updating the site preference.
  if (opts.private && typeof opts.privateZoom === "number" && Number.isFinite(opts.privateZoom)) {
    actions.push({ type: "update", id, patch: { zoom: cleanZoom(opts.privateZoom) } });
  }
  await dispatch(...actions);
  return id;
}

/**
 * A new Start tab. With `inGroup`, from a tab of a group it opens at the end of that group (the same place "Open new tabs in the
 * current group" uses) and joins it. It never makes a group and never opens private; from any other tab it is an ordinary new tab.
 */
export const newTab = (opts: { private?: boolean; inGroup?: boolean } = {}) => {
  const state = tabs.peek();
  const current = opts.inGroup && !opts.private ? findTab(state.tabs, state.activeId) : undefined;
  const group = current && !current.private && !current.agent && !current.peek ? current.group : null;
  const tail = group ? groupTail(state, group) : undefined;
  const start = `${INTERNAL_SCHEME}newtab`;
  return group && tail ? openTab(start, { group, after: tail.id }) : openTab(start, { private: opts.private });
};
/**
 * One of the Browser's own pages (History, Bookmarks), opened beside the tab in front and never in its group: it is a tool, not part
 * of what the group is about. From a tab in a group it opens under the whole group, so it does not split it. It keeps the tab's profile.
 */
export function openToolTab(url: string): Promise<string> {
  const state = tabs.peek();
  const current = findTab(state.tabs, state.activeId);
  const tail = current?.group ? groupTail(state, current.group) : undefined;
  return openTab(url, {
    after: (tail ?? current)?.id, group: null,
    ...(current && !current.private && !current.agent ? { profile: current.profile ?? null } : {}),
  });
}
export const newHomeTab = () => openTab(homeUrl());

export async function activate(id: string) {
  const t = findTab(tabs.peek().tabs, id);
  if (t?.sleeping && !t.private) preconnectUrl(t.url);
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

/**
 * What "Close unpinned tabs" would close now: this pane's unpinned ordinary tabs, least recently used first, at most what recently
 * closed tabs can hold (`left` is how many more qualify). Pinned, private, agent, Peek, snoozed (or coming back again and again), start page and blank tabs stay. From a
 * private tab nothing qualifies: the other mode's tabs are off screen.
 */
export function unpinnedToClose(): { ids: string[]; left: number } {
  const { tabs: list, activeId } = tabs.peek();
  if (findTab(list, activeId)?.private) return { ids: [], left: 0 };
  return oldestFirst(list.filter(closableHere()));
}

/** The tabs "Close unpinned tabs" and "Close group" may take now: one rule, so a menu row and its press cannot disagree. */
function closableHere(): (t: Tab) => boolean {
  const { groups } = tabs.peek();
  const held = owners.peek(), me = viewInstance(), now = Date.now();
  return t => !t.pinned && !t.private && !t.agent && !t.peek && !keepsTime(t) && !pagesClosing.has(t.id)
    && canPlace(held, t.id, me, now) && closedEntry(t, groups, undefined, now) !== null;
}

/** Least recently used first, at most what recently closed tabs can hold (`left` is how many more there are). */
function oldestFirst(picked: Tab[]): { ids: string[]; left: number } {
  picked.sort((a, b) => a.lastActive - b.lastActive);
  return { ids: picked.slice(0, CLOSED_CAP).map(t => t.id), left: Math.max(0, picked.length - CLOSED_CAP) };
}

/** What "Close group" would close now: the group's tabs `unpinnedToClose` would take, in the same order. Nothing from a private tab. */
export function groupToClose(groupId: string): { ids: string[]; left: number } {
  const { tabs: list, activeId } = tabs.peek();
  if (!groupId || findTab(list, activeId)?.private) return { ids: [], left: 0 };
  const ok = closableHere();
  return oldestFirst(list.filter(t => t.group === groupId && ok(t)));
}

/**
 * The groups whose menus offer "Close group": 2 to `CLOSED_CAP` tabs the press would close (a bigger group gets no row, so no tab of
 * it can fall out of recently closed tabs). One pass for all tabs, with the same rule as `groupToClose`.
 */
export function closableGroups(): ReadonlySet<string> {
  const { tabs: list, activeId } = tabs.peek();
  const out = new Set<string>();
  if (findTab(list, activeId)?.private) return out;
  const ok = closableHere(), counts = new Map<string, number>();
  for (const t of list) if (t.group && ok(t)) counts.set(t.group, (counts.get(t.group) ?? 0) + 1);
  for (const [id, n] of counts) if (n >= 2 && n <= CLOSED_CAP) out.add(id);
  return out;
}

/** Whether `unpinnedToClose` finds two or more tabs, for the menus' row. The same rules in a loop that stops at the second. */
export function canCloseUnpinned(): boolean {
  const { tabs: list, activeId } = tabs.peek();
  if (findTab(list, activeId)?.private) return false;
  const held = owners.peek(), me = viewInstance(), now = Date.now();
  let n = 0;
  for (const t of list) {
    if (t.pinned || t.private || t.agent || t.peek || keepsTime(t) || pagesClosing.has(t.id)) continue;
    if (!t.url || t.url === "about:blank" || t.url === `${INTERNAL_SCHEME}newtab`) continue; // `closedEntry` keeps no record of these
    if (canPlace(held, t.id, me, now) && ++n > 1) return true;
  }
  return false;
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

/**
 * Close several tabs at once. When the tab in front is one of them, look at the whole set: focus goes to the most recently used tab
 * that stays and can be shown here (same mode, not an agent tab, not another pane's). If every tab that stays is one of the others,
 * a start page opens in the closing tab's mode, so the reducer never falls back to a private tab, an agent tab or another pane's page.
 * With nothing at all left, only the closes go out and the Browser opens its own start page.
 */
export function batchCloseActions(leaving: readonly Tab[]): TabAction[] {
  const actions: TabAction[] = leaving.map((t) => ({ type: "close", id: t.id }));
  const { activeId, tabs: list } = tabs.peek();
  const front = leaving.find((t) => t.id === activeId);
  if (!front) return actions;
  const go = new Set(leaving.map((t) => t.id)), now = Date.now();
  let best: Tab | undefined;
  for (const candidate of switchableTabs()) {
    if (!go.has(candidate.id) && (!best || candidate.lastActive > best.lastActive)) best = candidate;
  }
  if (best) actions.push({ type: "activate", id: best.id, now });
  else if (list.some((x) => !go.has(x.id) && !x.snoozedUntil)) {
    actions.push({ type: "open", id: uid("t"), url: `${INTERNAL_SCHEME}newtab`, private: front.private, profile: front.profile, now });
  }
  return actions;
}

/**
 * What this view shows when the tab it had is gone without a word from here (closed, snoozed or put away in another window): the most
 * recently used ordinary tab that can be shown here, else a start page. Never a private tab, nor a page that another window shows.
 */
function elsewhereGone(): TabAction {
  const held = owners.peek(), me = viewInstance(), now = Date.now();
  let best: Tab | undefined;
  for (const t of tabs.peek().tabs) {
    if (t.snoozedUntil || t.private || t.agent || t.peek || pagesClosing.has(t.id) || !canPlace(held, t.id, me, now)) continue;
    if (!best || t.lastActive > best.lastActive) best = t;
  }
  const profile = profileField(newTabIdentity.peek());
  return best ? { type: "activate", id: best.id, now } : { type: "open", id: uid("t"), url: `${INTERNAL_SCHEME}newtab`, now, ...(profile ? { profile } : {}) };
}
export const showAnotherTab = () => dispatch(elsewhereGone());

/** Close all private tabs. From one of them this view goes on as `showAnotherTab` says; with no other tab left the Browser opens the home page. */
export function closePrivateTabs() {
  const { tabs: list, activeId } = tabs.peek();
  const moves = findTab(list, activeId)?.private && list.some((t) => !t.private && !t.snoozedUntil);
  return dispatch({ type: "closePrivate" }, ...(moves ? [elsewhereGone()] : []));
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
const ringOf = (stored: unknown, requireComplete: boolean) => {
  const list = readClosed(stored);
  // Ordinary Reopen consumes the newest record and rewrites the ring. Don't do that from a partial decode.
  if (requireComplete && stored !== undefined && (!Array.isArray(stored) || list.length !== stored.length)) {
    throw new Error("Couldn’t read the complete closed tab list.");
  }
  return list;
};
const readStored = async (requireComplete = false) => ringOf(await mini.kv.get(KV.closed), requireComplete);
const tryReadStored = () => readStored().catch(() => null);
const keepClosed = (list: ClosedTab[]) => { closedList.value = list; closedCount.value = list.length; };
/**
 * Read the ring, change it and store it, inside `closedSerial`. Another window may close or reopen a tab between the read and the
 * write: then `fn` is asked again about the ring as it is now, so neither change is lost. Without a `next` nothing is written.
 */
async function rewriteRing<T>(requireComplete: boolean, fn: (list: ClosedTab[]) => { next?: ClosedTab[]; answer: T }): Promise<T> {
  for (let attempt = 0; attempt < 8; attempt++) {
    const raw = await mini.kv.get<unknown>(KV.closed), list = ringOf(raw, requireComplete), { next, answer } = fn(list);
    if (!next) return answer;
    const swapped = await mini.kv.compareExchange?.(KV.closed, raw, next);
    if (swapped === false) continue;
    if (swapped === undefined) await mini.kv.set(KV.closed, next);
    keepClosed(next);
    return answer;
  }
  throw new Error("Couldn’t keep the closed tab list.");
}

export async function loadClosed() {
  await closedSerial(async () => {
    const list = await tryReadStored();
    if (list) keepClosed(list);
  });
}

/** For a closing tab that is in a project (Labs: Projects): what the project keeps of it, by the ring's own record. */
const forProject = new WeakMap<ClosedTab, ProjectTab>();

/**
 * What to keep of a tab that is about to close, scroll position included. Null for tabs that are never kept. `ownsProject` keeps it for
 * its project too; without it, the shell's word decides. `with_` are the tabs that close in the same step.
 */
export async function closing(t: Tab, ownsProject = !!projectTabIds.peek()?.has(t.id), with_?: ReadonlySet<string>): Promise<ClosedTab | null> {
  if (t.private || t.agent || t.peek) return null;
  // Its place as it is now: the scroll read below is slow, and other tabs may close meanwhile.
  const list = tabs.peek().tabs;
  const before = tabsBefore(list, t.id, closedList.peek());
  const waiting = ownsProject ? waitingScroll(t.id) : undefined;
  const scroll = await scrollOf(t.id).catch(() => undefined);
  const entry = closedEntry(t, tabs.value.groups, scroll, Date.now(), before);
  if (entry && ownsProject) {
    const stays = list.slice(0, list.findIndex((x) => x.id === t.id)).filter((x) => !x.private && !x.peek && !with_?.has(x.id)).map((x) => x.id).reverse();
    const rec = projectTabOf(entry, { lastActive: t.lastActive, scroll: waiting, before: withOpenNeighbour(before, stays) });
    if (rec) forProject.set(entry, rec);
  }
  return entry;
}
/** Keep closed tabs for their projects, those that are in one. Never holds a close up with a failure. */
export const keepForProjects = (entries: readonly ClosedTab[]): Promise<void> => rememberProjectTabs(entries.flatMap((e) => forProject.get(e) ?? []));

/** Pages still being closed, by tab id: a tab reopened with its own id waits for its old page to be gone first. */
const pagesClosing = new Map<string, Promise<void>>();
/** Settles once the old pages of these tabs are gone, and what is kept of them is on its way to storage. */
export const oldPagesGone = (ids: readonly string[]): Promise<unknown> => Promise.allSettled(ids.map((id) => pagesClosing.get(id)));

/** The ring as it is stored, behind every change this view has begun. Empty when it can't be read. */
export const readRing = async (): Promise<ClosedTab[]> => (await closedSerial(tryReadStored)) ?? [];
/** Change the ring in its own queue. A ring that can't be read whole is left as it is. */
export const changeRing = (fn: (list: ClosedTab[]) => ClosedTab[]): Promise<void> => closedSerial(() => rewriteRing<void>(true, (list) => {
  const next = fn(list);
  return { next: next === list ? undefined : next, answer: undefined };
}));
/** Clear history, a time of it, or a project's profile: those closed tabs go, also from a ring that holds something unreadable. */
onForgetClosed(async (gone) => {
  const taken = await closedSerial(() => rewriteRing<ClosedTab[]>(false, (list) => {
    const went = list.filter(gone);
    return { next: went.length ? list.filter((r) => !went.includes(r)) : undefined, answer: went };
  }));
  // Undo: each goes back by the time it was closed, but for a tab closed again since.
  return () => (taken.length ? changeRing((list) => {
    const there = new Set(list.map((r) => r.tabId ?? ""));
    const back = taken.filter((r) => !r.tabId || !there.has(r.tabId));
    return back.length ? [...list, ...back].sort((a, b) => b.closedAt - a.closedAt).slice(0, CLOSED_CAP) : list;
  }) : Promise.resolve());
});
/** The person closed this tab; it is in the list only until its page is gone. */
export const isClosing = (id: string): boolean => pagesClosing.has(id);

/**
 * Reserve a tab's page in `pagesClosing` (synchronously, so a same-turn reopen queues behind it), run `finish` once `ready` is
 * settled, and release the reservation when the page is gone. Shared by `closeTab` and `tidyTabs`.
 */
export function closeAfter<T>(id: string, ready: Promise<T>, finish: (v: T) => Promise<void>): Promise<void> {
  const page = ready.then(finish).finally(() => { if (pagesClosing.get(id) === page) pagesClosing.delete(id); });
  pagesClosing.set(id, page);
  return page;
}

/**
 * Close a tab. Answers whether it went into recently closed tabs with its own id, so Undo (`undoCloseTab`) can bring that
 * very tab back (flow TAB-03); a private, agent or blank tab is never kept and answers false.
 */
export async function closeTab(id: string): Promise<boolean> {
  return await closeTabOutcome(id) === "remembered";
}

/**
 * Keep an unavailable history distinct for the initiating UI; private, Agent, and blank tabs need no history notice. An open tab that
 * comes back again and again is put away until its next time instead of closing ("put-away"): the caller says when that is
 * (snoozeRuns.ts `sayPutAway`). Closing it while it is away closes it for good.
 */
export async function closeTabOutcome(id: string): Promise<"remembered" | "history-unconfirmed" | "no-undo" | "put-away"> {
  const t = tabs.value.tabs.find((x) => x.id === id);
  if (!t || pagesClosing.has(id)) return "no-undo";
  const now = Date.now(), until = nextReturn(t, now);
  if (until !== null) {
    await dispatch(...closeActions(t).filter((a) => a.type !== "close"), { type: "snooze", id, until, now });
    noteSnoozed();
    void ensureWakeSchedule();
    return "put-away";
  }
  // Off the screen at once: the scroll position is read from the hidden page, and the close finishes after it.
  hidePageNow(id);
  // The next tab does not wait for the scroll read: it is shown now, and the close itself finishes after the read.
  const stopTimer = startCloseTimer();
  const early = closeActions(t).filter((a) => a.type !== "close");
  // dispatch publishes the new state at once; only its write to storage is awaited later. A failed early write is swallowed:
  // the tab stays open and the close that follows still stores its position and closes it.
  const shown = early.length ? dispatch(...early).then(() => undefined, () => undefined) : Promise.resolve();
  // The next tab is in front as soon as dispatch returns, so the timer stops here and not when storage answers.
  stopTimer(early.some((a) => a.type === "activate" || a.type === "open") ? "activated" : "none");
  // Look again (Labs): the page is being left for good; its reading is asked for now and waited for, briefly, before it goes.
  const reading = readBeforeClose(id);
  // Reserve the history slot before the scroll read. A same-turn reopen must queue behind this close.
  const capture = closing(t);
  const stored = closedSerial(async () => {
    const entry = await capture;
    if (!entry) return "no-undo" as const;
    // Do not rewrite the saved ring from a failed or partial read. The tab still closes without Undo.
    await rewriteRing<void>(true, (list) => ({ next: pushClosed(list, entry), answer: undefined }));
    return entry.tabId === id ? "remembered" as const : "no-undo" as const;
  }).catch(() => "history-unconfirmed" as const);
  const kept = capture.then((entry) => keepForProjects(entry ? [entry] : []));
  const page = closeAfter(id, Promise.all([capture, shown]), async () => {
    // Recomputed now: if the person moved on during the read, the closing tab is no longer in front and only closes.
    await dispatch(...closeActions(t).filter((a) => a.type === "close"));
    await reading;
    await closePage(id);
  });
  const [outcome] = await Promise.all([stored, page, kept]);
  return outcome;
}

/**
 * Close several tabs as one batch (Tidy inactive tabs, Close unpinned tabs): one write to recently closed tabs for all of them, each
 * with its scroll position, and one dispatch. `ok` is asked again after the slow reads: a tab it refuses stays open. Nothing is deleted: each tab is an ordinary recently closed record, which `reopenClosed` brings
 * back with the ids answered here. Answers those ids (newest first) and how many older records the batch pushed out of the ring. If the
 * ring cannot be read completely or written, nothing is closed. A tab that was used while its scroll was being read stays open.
 */
async function closeBatch(ids: readonly string[], ok: (cur: Tab, was: Tab, activeId: string | null) => boolean): Promise<{ closed: string[]; evicted: number }> {
  const picked = ids.map((id) => tabs.peek().tabs.find((x) => x.id === id))
    .filter((t): t is Tab => !!t && !pagesClosing.has(t.id) && !t.private && !t.agent && !t.peek);
  if (!picked.length) return { closed: [], evicted: 0 };
  // Reserve the history slot before the scroll reads, as `closeTab` does; every page is reserved before the first await.
  const together = new Set(picked.map((t) => t.id));
  const captures = picked.map((t) => closing(t, undefined, together));
  const stillIdle = (t: Tab) => {
    const now = tabs.peek(), cur = now.tabs.find((x) => x.id === t.id);
    return !!cur && ok(cur, t, now.activeId);
  };
  const nothing = { ring: new Map<string, string>(), evicted: 0, entries: [] as ClosedTab[] };
  const stored = closedSerial(async () => {
    const entries: ClosedTab[] = [], owner = new Map<ClosedTab, Tab>();
    (await Promise.all(captures)).forEach((e, i) => { const t = picked[i]; if (e && t) { entries.push(e); owner.set(e, t); } });
    if (!entries.length) return nothing;
    // Do not rewrite the saved ring from a failed or partial read: then nothing closes.
    const batch = await rewriteRing(true, (list) => {
      // Look again after the slow reads, so the window left for a tab to be used is the one write that follows.
      const fresh = entries.filter((e) => { const t = owner.get(e); return !!t && stillIdle(t); });
      if (!fresh.length) return { answer: null };
      const b = pushClosedBatch(list, fresh);
      return { next: b.list, answer: b };
    });
    if (!batch) return nothing;
    const ring = new Map<string, string>();
    batch.kept.forEach((e, i) => { const t = owner.get(e); if (t) ring.set(t.id, batch.ids[i] ?? ""); });
    return { ring, evicted: batch.evicted.length, entries: batch.kept };
  }).catch(() => nothing);
  // The ring is written: only now do the kept tabs leave the screen, and they close together. A tab used during the write stays
  // open, and its record is taken back out of the ring, so Undo never opens a second copy of a tab that never left.
  const readings = new Map<string, Promise<void>>();
  const gone = stored.then(async ({ ring, entries }) => {
    const leaving = picked.filter((t) => ring.has(t.id) && stillIdle(t));
    const go = new Set(leaving.map((t) => t.id));
    const back = [...ring].filter(([id]) => !go.has(id)).map(([, ringId]) => ringId);
    for (const t of leaving) { hidePageNow(t.id); readings.set(t.id, readBeforeClose(t.id)); }
    if (leaving.length) await dispatch(...batchCloseActions(leaving));
    await keepForProjects(entries.filter((e) => e.tabId && go.has(e.tabId)));
    if (back.length) await closedSerial(() => rewriteRing<void>(false, (cur) => {
      const { taken, rest } = takeClosedById(cur, back);
      return { next: taken.length ? rest : undefined, answer: undefined };
    })).catch(() => {});
    return { go, back: new Set(back) };
  });
  const pages = picked.map((t) => closeAfter(t.id, gone, async ({ go }) => {
    if (!go.has(t.id)) return;
    await readings.get(t.id);
    await closePage(t.id);
  }));
  const [{ ring, evicted }, { back }] = await Promise.all([stored, gone, ...pages]);
  return { closed: [...ring.values()].filter((id) => !back.has(id)), evicted };
}

/** Tidy inactive tabs: also keep tabs the person just grouped or scheduled to reopen while the batch was saving. */
export const tidyTabs = (ids: readonly string[]) => closeBatch(ids, (cur, was, activeId) =>
  cur.id !== activeId && !cur.pinned && !cur.group && !keepsTime(cur) && cur.lastActive === was.lastActive);

/** Close unpinned tabs: the tab in front may go (`batchCloseActions` picks where focus lands); a tab pinned or snoozed since it was picked stays. */
/**
 * Open tabs the person chose from an import file: one write, asleep (nothing loads until they click one), in the profile a new tab
 * would use, at the end of the strip with the current tab left in front. Returns the ids that really appear afterwards.
 */
export async function openImportedTabs(candidates: readonly { url: string; title: string; pinned: boolean }[]): Promise<{ ids: string[] }> {
  // The file was read earlier; a tab opened while the window was showing must not be opened a second time.
  const open = new Set(tabs.value.tabs.map((t) => bookmarkUrlKey(t.url)));
  const tabsIn = candidates.filter((t) => !open.has(bookmarkUrlKey(t.url)));
  if (!tabsIn.length) return { ids: [] };
  const now = Date.now();
  const profile = profileField(newTabIdentity.value);
  const items = tabsIn.map((t) => ({ id: uid("t"), url: t.url, title: t.title, pinned: t.pinned, sleeping: true, now, ...(profile ? { profile } : {}) }));
  await dispatch({ type: "openMany", items, activateLast: false });
  const wanted = new Set(items.map((i) => i.id));
  return { ids: tabs.value.tabs.filter((t) => wanted.has(t.id) && t.openedAt === now).map((t) => t.id) };
}

/**
 * Open web pages together as one tab group: one write, in order. Only web addresses count, each page once, at most `OPEN_ALL_CAP`. The pages
 * open in the profile of the tab `viewerId`, else the one new tabs use; never private. They are asleep (nothing loads until a
 * tab is visited), except that with `front` the first one loads and comes forward. A new group is named `name` ("Trip 2" when that is taken) and
 * goes to the end of the strip; with `into`, the pages join that group at its end instead. `from`: where the pages came from, kept on the group with the tab
 * opened for each (core/groupFrom.ts). Fewer than `least` pages writes nothing. Answers the tabs that really appeared.
 */
export async function openPagesAsGroup(opts: {
  name: string; pages: readonly { url: string; title?: string }[]; viewerId?: string; least?: number; front?: boolean; into?: string; from?: GroupFrom;
}): Promise<{ ids: string[]; groupId: string; name: string }> {
  const seen = new Set<string>();
  const pages: { url: string; title?: string }[] = [];
  for (const p of opts.pages) {
    if (!isWebUrl(p.url) || seen.has(bookmarkUrlKey(p.url))) continue;
    seen.add(bookmarkUrlKey(p.url));
    pages.push(p);
    if (pages.length === OPEN_ALL_CAP) break;
  }
  const first = pages[0];
  if (!first || pages.length < (opts.least ?? 1)) return { ids: [], groupId: "", name: "" };
  const state = tabs.peek();
  const viewer = opts.viewerId ? findTab(state.tabs, opts.viewerId) : undefined;
  const profile = viewer && !viewer.private && !viewer.agent ? viewer.profile : profileField(newTabIdentity.value);
  const into = opts.into ? state.groups.find((g) => g.id === opts.into) : undefined;
  const groupId = into?.id ?? uid("g");
  const name = into?.name ?? uniqueGroupName(tabName(opts.name), state.groups.map((g) => g.name));
  const now = Date.now();
  if (opts.front) preconnectUrl(first.url);
  const items = pages.map((p, i) => ({ id: uid("t"), url: p.url, title: titleKnownFor(p.url, profile) || p.title || "", group: groupId, ...(opts.front && i === 0 ? {} : { sleeping: true }), now, ...(profile ? { profile } : {}) }));
  const from = opts.from && withPages(opts.from, items), tail = into && groupTail(state, into.id);
  await dispatch(
    into ? { type: "createGroup", id: groupId, name, color: into.color, ifMissing: true, ...(from ? { from } : {}) } : { type: "createGroup", id: groupId, name, ...(from ? { from } : {}) },
    ...(into && from ? [{ type: "setGroupFrom" as const, id: groupId, from }] : []),
    { type: "openMany", items, activateLast: false, ...(tail ? { after: tail.id } : {}) },
    ...(opts.front && items[0] ? [{ type: "activate" as const, id: items[0].id, now }] : []),
  );
  const wanted = new Set(items.map((i) => i.id));
  return { ids: tabs.value.tabs.filter((t) => wanted.has(t.id) && t.group === groupId).map((t) => t.id), groupId, name };
}

/** A saved folder's pages as one new group named after the folder, all asleep, the current tab left in front. Fewer than two pages is not a group. */
export async function openFolderAsGroup(opts: { name: string; urls: readonly string[]; viewerId?: string }): Promise<{ opened: number; name: string }> {
  const { ids, name } = await openPagesAsGroup({ name: opts.name, pages: opts.urls.map((url) => ({ url })), least: 2, ...(opts.viewerId ? { viewerId: opts.viewerId } : {}) });
  return { opened: ids.length, name };
}

/** Undo for `openImportedTabs`: imported tabs may be pinned, so the pinned rule of the other batch closers does not apply. */
export const closeImportedTabs = (ids: readonly string[]) => closeBatch(ids, (cur) => !cur.private && !cur.agent);

export const closeUnpinnedTabs = (ids: readonly string[]) => closeBatch(ids, (cur) => !cur.pinned && !keepsTime(cur) && !cur.private && !cur.agent);

/** Close group: as above, and a tab moved out of the group since it was picked stays open. */
export const closeGroupTabs = (groupId: string) => (ids: readonly string[]) =>
  closeBatch(ids, (cur) => !cur.pinned && !keepsTime(cur) && !cur.private && !cur.agent && cur.group === groupId);

/**
 * Which tabs may count as copies of a page for "Close duplicate tabs": the ones this pane could close and the ring can keep. A pinned tab
 * is not left out, so a pinned twin still counts as the page being shown. `mine` are the batch's own tabs, which `closeBatch` has
 * already reserved as closing, so they are not refused here.
 */
function dupEligible(mine?: ReadonlySet<string>): (t: Tab) => boolean {
  const held = owners.peek(), me = viewInstance(), now = Date.now(), { groups } = tabs.peek();
  return (t) => (!!mine?.has(t.id) || !pagesClosing.has(t.id)) && canPlace(held, t.id, me, now) && closedEntry(t, groups, undefined, now) !== null;
}

/** What "Close duplicate tabs" would close now (see core/sameTabs.ts): the extra tabs on a page another tab shows, oldest first, at most what recently closed tabs can hold. */
export function duplicatesToCloseNow(): DuplicatePick {
  const { tabs: list, activeId } = tabs.peek();
  return duplicatesToClose(list, activeId, dupEligible());
}

/** Whether `duplicatesToCloseNow` finds anything, for the menus' row. */
export function canCloseDuplicateTabs(): boolean {
  const { tabs: list, activeId } = tabs.peek();
  return canCloseDuplicates(list, activeId, dupEligible());
}

/**
 * Close duplicate tabs: a tab stays open if it was pinned, renamed, snoozed, regrouped, used or brought to the front, or moved to another address
 * since it was picked, or if no other tab shows its page in the same group (the batch's own tabs do not count as gone).
 */
export const closeDuplicateTabs = (ids: readonly string[]) => {
  const mine = new Set(ids);
  return closeBatch(ids, (cur, was, activeId) => cur.id !== activeId && !cur.pinned && !keepsTime(cur) && !cur.private && !cur.agent
    && !(typeof cur.name === "string" && cur.name.trim() !== "") && cur.url === was.url && cur.lastActive === was.lastActive
    && (cur.group ?? null) === (was.group ?? null)
    && duplicatesToClose(tabs.peek().tabs, activeId, dupEligible(mine)).ids.includes(cur.id));
};

/** Tabs that now live in another workspace (Labs, across.ts): one that went to another page meanwhile stays open. */
export const closeMovedTabs = (urls: ReadonlyMap<string, string>) =>
  closeBatch([...urls.keys()], (cur) => stillGiven(cur, urls.get(cur.id) ?? ""));

/** Undo of the above: these very tabs come back from recently closed tabs, by their own ids. */
export const reopenMovedTabs = (tabIds: readonly string[]) => reopenFromHistory((list) => {
  const ids = closedIds(list), open = new Set(tabs.peek().tabs.map((t) => t.id));
  // The newest record of each: an older one of the same tab is from an earlier close.
  const at = tabIds.filter((id) => !open.has(id)).map((id) => list.findIndex((e) => e.tabId === id)).filter((i) => i >= 0);
  return takeClosedById(list, at.map((i) => ids[i] ?? ""));
}, true);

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
 * Open closed tabs again, each in front, where it was in the list, in its group (made again when it is gone) and scrolled back once it has loaded, and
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

/**
 * "Reopen group": bring back this view's closed tabs of one group (closed since `since`, not pinned, as `closedGroups` counts
 * them), chosen from the same complete read that it consumes, so a stale menu reopens only what the ring still has.
 */
export function reopenSessionGroup(groupId: string, since: number, enabled: () => boolean) {
  return reopenFromHistory(list => takeClosedById(list, enabled()
    ? closedToday(list, Date.now()).filter(x => x.tab.closedAt >= since && !x.tab.pinned && x.tab.group?.id === groupId).map(x => x.id)
    : []), true);
}

/**
 * "Reopen" on a group in History: bring back the tabs of one group closed today (not pinned), in their group. Unlike the
 * tab menu's offer it has no Labs switch and no session limit: History is the Browser's own page, and the ring read here is the
 * one it consumes, so a stale row reopens only what is left. Fewer than 2 tabs left is not a group: nothing comes back.
 */
export function reopenClosedGroup(groupId: string) {
  return reopenFromHistory(list => takeClosedById(list, closedGroups(closedToday(list, Date.now())).find(g => g.id === groupId)?.ids ?? []), true);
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
    if (!requireComplete && !(await tryReadStored())) return [];
    return rewriteRing(requireComplete, (list) => {
      const pick = select(list);
      if (!pick.taken.length) { keepClosed(list); return { answer: [] }; }
      return { next: pick.rest, answer: pick.taken };
    });
  });
  if (!taken.length) return [];
  const acts: TabAction[] = [];
  const restoringGroups = new Set<string>();
  const used = new Set<string>();
  const now = Date.now();
  const opening = (entry: ClosedTab, id: string, group: string | null, kin: boolean): TabAction => ({
    type: "open", id, url: entry.url, title: entry.title, group, pinned: !!entry.pinned, home: entry.home, activate: true, now,
    ...(entry.name ? { name: entry.name } : {}),
    ...(entry.engine ? { engine: entry.engine } : {}),
    ...(entry.muted ? { muted: true } : {}),
    ...(entry.profile ? { profile: entry.profile } : {}),
    ...(entry.before ? { before: entry.before } : {}),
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
        acts.push({ type: "createGroup", id: group, name: eg.name, color: eg.color, ifMissing: true, ...(eg.autoNamed ? { autoNamed: true as const } : {}), ...(eg.from ? { from: eg.from } : {}) });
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
    if (!(await tryReadStored())) return null;
    return rewriteRing(false, (list) => {
      const { entry: e, rest } = takeClosed(list, tabId);
      return { next: e ? rest : undefined, answer: e ?? null };
    });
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
    ...(entry.name ? { name: entry.name } : {}),
    ...(entry.engine ? { engine: entry.engine } : {}),
    ...(entry.muted ? { muted: true } : {}),
    ...(entry.parentId ? { parentId: entry.parentId } : {}), ...(entry.openedBy ? { openedBy: entry.openedBy } : {}),
    ...(entry.profile ? { profile: entry.profile } : {}),
    ...(entry.before ? { before: entry.before } : {}),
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
/** The Browser view that shows the tab's page: this one, one beside it, or one in another window. */
const holderOf = (id: string) => ownerOf(owners.peek(), id, Date.now()) ?? viewInstance();
const explicitMoveParams = (id: string, from = holderOf(id)) => ({ tabId: id, adoptFrom: from, moveTab: true, reportMissingMove: true });

export async function splitTab(id: string) {
  openBrowserView({ view: "main", slot: "pane", newInstance: true, params: explicitMoveParams(id) });
  const current = tabs.peek().tabs.find(t => t.id === id);
  if (!current || tabs.peek().activeId !== id) return;
  const other = replacementTab(id);
  if (other) await activate(other.id);
  else await newTab({ private: current.private });
}
/**
 * A new tab in a pane of its own, beside this one. The shell opens a fresh Browser pane (a new tab page) on the right; this
 * page and the tab list are untouched, which a new tab followed by a split would not leave (splitting changes the page in front).
 * The shell says "Opened “New tab” in a pane" with Undo, which is the way back when the split was already full.
 */
export function newTabInSplit(): void {
  openBrowserView({ view: "main", slot: "pane", newInstance: true, undoName: "New tab" });
}
export function windowTab(id: string) {
  const holder = holderOf(id);
  // It is in a window of its own already: that one comes to the front, where a second one would only say so.
  if (holder?.startsWith("pop_") && holder !== viewInstance()) { openBrowserView({ view: "main", params: { tabId: id, routedTo: holder }, instance: holder }); return; }
  openBrowserView({ view: "main", slot: "window", newInstance: true, params: explicitMoveParams(id) });
}

/** What "Reopen closed window" did: opened a window (`others`: more tabs it showed, now in the tab list), or why not. */
export type WindowReopen = { kind: "opened"; others: number } | { kind: "none" } | { kind: "elsewhere" } | { kind: "failed" };

/**
 * Bring back the pop-out window that closed last: a new window on the tab that was in front. Closing a window never closed
 * its tabs, so they are all still in the tab list; the new window takes the front tab through the same move as "Move to new
 * window", from the closed window as the holder that is no longer running (it adopts a tab nobody holds). Every window the
 * command could not use is left as it was, and a window whose open was refused is put back so the person can try again.
 */
export async function reopenClosedWindow(): Promise<WindowReopen> {
  const skip = new Set<string>();
  try {
    await refreshTabs();
    for (let attempt = 0; attempt < 4; attempt++) {
      const pick = pickClosedWindow(await listWindowRecords(), { now: Date.now(), self: viewInstance(), tabs: tabs.peek().tabs, owners: await storedOwners(), skip });
      if (pick.drop.length) await dropWindowRecords(pick.drop);
      if (!pick.found) return { kind: pick.reason };
      if (!(await takeWindowRecord(pick.instance, pick.raw))) { skip.add(pick.instance); continue; } // another view took it first
      try {
        openBrowserView({ view: "main", slot: "window", newInstance: true, params: explicitMoveParams(pick.tabId, pick.instance) });
      } catch {
        await putWindowRecordBack(pick.instance, pick.raw);
        return { kind: "failed" };
      }
      return { kind: "opened", others: Math.max(0, pick.count - 1) };
    }
    return { kind: "none" };
  } catch {
    return { kind: "failed" };
  }
}
