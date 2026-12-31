// The Browser's side of Mini's sidebar: publish every tab as a `shell.sidebar` entry and answer what the person does there
// (`sidebar.activate/close/snooze/move/action`). The shell draws the list; this file only keeps the entries true.
// Today's closed tabs (the Shift+Cmd+T ring) are published too, as `closed:` entries, for the shell's Earlier fold and
// its time ribbon (flows TAB-33, TAB-11); activating one, or its Reopen action, reopens it through the same path. Only while
// the shell says the "Closed tabs in the sidebar" lab is on (closedTabsLab.ts; off by default): the sidebar list is also read
// by a remote shell paired through the relay, so closed tabs' titles and addresses go out only once the person turned it on.
import { computed, effect } from "@preact/signals";
import { MiniApiError } from "@mini/sdk";
import { buildEntries, CLOSE_GROUP_ACTION, closedEntries, COMPARE_ACTION, CommandError, GROUP_BACK_ACTION, groupNameLine, MAX_ENTRIES, PIN_GROUP_NOTICE, UPDATE_SEEN_ACTION, UPDATES_ALL_SEEN_ACTION, updateEntries, updateOfRow, REOPEN_ACTION, SNOOZE_UNDO, diffEntries, KIN_KEPT_ACTION, KIN_REOPEN_ACTION, OPEN_PAGES_ACTION, planCommand, type Effect, type EntryChanges, type ReopenGroupOffer, type SentEntry, type SidebarEntry } from "./core/sidebar";
import { KV } from "./core/types";
import { defaultFolderName, planTabBookmarks, undoTabBookmarks, type TabBookmarkPlan } from "./core/bookmarks";
import { shareableTabs } from "./core/tabLinks";
import { canPlace, OWNER_TTL, type Owners } from "./core/ownership";
import { tidyList } from "./core/tidy";
import { spotNow } from "./snoozeSpot";
import { answerSnoozeToast, saySnoozed, sayPutAway, sayStoppedRepeat, snoozeAsked, undoSnooze, withSnoozeUndo } from "./snoozeRuns";
import { pageTitle } from "./core/url";
import { sendToBoard, tabGroupBoard } from "./boardSend";
import { markdownLink } from "./core/tabsMarkdown";
import { capturePageActionSource, isCurrentPageActionSource } from "./integrations";
import { mediaPaused } from "./pageAudio";
import { controlTabMedia, mediaStates } from "./media";
import { audible, sharing, evalIn, tabMuteStatus, retryTabMute, setTabMuted, inspectTab, owners, pages, reopenTab, engineOfTab } from "./pages";
import { reportsUnsupported } from "./core/automation";
import { automationOf, engineById, menuCtx, saveRule, siteRules, engines as engineList, currentEngine } from "./engines/registry";
import { shortName, siteOf } from "./engines/model";
import { movingIcons, siteIcons } from "./icons";
import { tabIcons } from "./tabIcons";
import { mini, standalone, viewInstance } from "./mini";
import { sidebarCap } from "./shell";
import { activeTab, dispatch, mutateBookmarks, refreshTabs, settings, tabs, uid } from "./state";
import { pageSetAsk } from "./pageSetAsk";
import { askTeamGroup, shareGroupRows } from "./teamGroups";
import { closableGroups, closeActions, closedList, closeGroupTabs, closeTab, closeTabOutcome, copyAndToast, duplicateTab, groupToClose, keptKinTabs, loadClosed, reopenClosed, reopenKinTab, reopenOrNavigate, reopenSessionClosed, reopenSessionGroup, sleepNow, splitTab, tidyTabs, trackSidebarClose, UNDO_CLOSE_ACTION, undoCloseTab, windowTab } from "./tabActions";
import { CLOSED_CAP, closedGroups, closedToday, isClosedId } from "./core/closed";
import { closedTabsOn } from "./closedTabsLab";
import { compareOn, openCompare } from "./compareOpen";
import { goBackFrom, openLinksOn } from "./groupBack";
import { isAcrossAction, type AcrossAnswer } from "./core/across";
import { parsePagesAsk } from "./core/projectTabs";
import { saveGroupForLater, saveTabForLater } from "./readLater";
import { isOfferAction, type OfferAnswer } from "./core/cardOffer";
import { EDIT_CARD_ACTION, SITE_CARD_ACTION, type CardAnswer } from "./core/siteCards";
import { noteCardInSight } from "./cardInSight";
import { cardEditAsked, mayHaveCard, siteCardAnswer, siteCardsOn } from "./siteCards";
import { thumbs } from "./thumbs";
import { accentHex } from "./core/pinAccent";
import { pauseAgent, resume, takeOver } from "./agent";
import { placeSpots } from "./placeSpot";
import { noteAtPlace, returnToPlace } from "./lookAgainPlace";
import { askingLines } from "./askPulse";
import { prompts } from "./live";
import { startAutoTidy } from "./autoTidy";
import { startBlankClear } from "./blankClear";
import { startSelfClose } from "./selfClose";
import { isPlayerAction, playerAnswer, watchPlayerLab } from "./playerGate";
import { offerTabsNote, tabsNoteOffer } from "./tabsNoteOffer";
import { loadUpdates, markUpdatesSeen, placedUpdates, startUpdates, wayToChange } from "./updatesView";
import { setSiteMute, siteMutedFor, siteMutes, startSiteMute, tabTakesSiteMute } from "./siteMute";

export const SIDEBAR_COMMANDS = ["sidebar.activate", "sidebar.close", "sidebar.snooze", "sidebar.move", "sidebar.action"] as const;
export { WAKE_SCHEDULE } from "./snoozeRuns";

// ---------------------------------------------------------------- publishing

/** id -> what the host holds from us; null = the host's copy is unknown, send everything with `set`. */
let sent: Map<string, SentEntry> | null = null;
let timer: ReturnType<typeof setTimeout> | null = null;
let inflight = false, again = false;
let backoffUntil = 0;
let generation = 0;
export const publishStats = { sets: 0, upserts: 0, removes: 0, errors: 0, ownerReads: 0 };

/**
 * How long a known owners map is trusted before a publish reads it from storage again. Other views' claims reach
 * `owners` through the ownership beat (every 3.5 s, and at once over the BroadcastChannel), so reading storage on every
 * publish only paid a host round trip per page event; a publish still reads when the map has gone this long unchanged.
 */
export const OWNERS_FRESH_MS = 3000;
let ownersSeen: Owners | undefined;
let ownersSeenAt = 0;

async function freshOwners(now: number, force: boolean): Promise<void> {
  if (owners.value !== ownersSeen) { ownersSeen = owners.value; ownersSeenAt = now; }
  if (!force && now - ownersSeenAt < OWNERS_FRESH_MS) return;
  publishStats.ownerReads++;
  const started = generation;
  const latest = await mini.kv.get<Owners>(KV.owners).catch(() => undefined);
  if (generation !== started) return;
  ownersSeenAt = Date.now();
  if (latest && JSON.stringify(latest) !== JSON.stringify(owners.value)) owners.value = latest;
  ownersSeen = owners.value;
}

/**
 * The parts of `pages` an entry is built from (holder, engine, spinner). Progress, titles and load timestamps change
 * far more often and show nowhere in the sidebar, so the publisher follows this key rather than `pages` itself.
 */
const pagesShape = computed(() => {
  let key = "";
  for (const [id, p] of Object.entries(pages.value)) key += `${id}\u0001${p.wvId ?? ""}\u0001${p.engine ?? ""}\u0001${p.loading ? 1 : 0}\u0002`;
  return key;
});

/**
 * Pinned tabs' page colours (tab id -> #rrggbb) for the tiles. Returns the same object while the (id, colour) pairs are unchanged, so a
 * colour arriving late (a theme-color read after the load) republishes one entry and nothing else. `pagesShape` leaves colour out on
 * purpose: it also reruns on every loading change.
 */
let lastAccents: Readonly<Record<string, string>> = {};
const pinAccents = computed((): Readonly<Record<string, string>> => {
  const out: Record<string, string> = {};
  for (const t of tabs.value.tabs) {
    if (!t.pinned || t.private || t.agent) continue;
    const hex = accentHex(pages.value[t.id]?.color);
    if (hex) out[t.id] = hex;
  }
  const keys = Object.keys(out);
  if (keys.length === Object.keys(lastAccents).length && keys.every((k) => lastAccents[k] === out[k])) return lastAccents;
  lastAccents = out;
  return out;
});

/**
 * What the sidebar is told about each tab's holder. A page held here reports its own live state; a holder that stopped
 * refreshing (closed, crashed) is not a source of live loading, audio or agent prompts.
 */
function entryOwners(now: number) {
  const me = viewInstance();
  const out: Record<string, { instance: string; engine?: string; loading?: boolean; audible?: boolean; sharing?: boolean; asking?: string; icon?: string }> = {};
  for (const [id, o] of Object.entries(owners.value)) out[id] = now - o.at < OWNER_TTL ? o : { ...o, loading: undefined, audible: false, sharing: false, asking: undefined, icon: undefined };
  for (const [id, p] of Object.entries(pages.value)) {
    if (!p.wvId) continue;
    const o = owners.value[id];
    if (o && o.instance !== me && now - o.at < OWNER_TTL) continue;
    out[id] = { instance: me, engine: p.engine, loading: !!p.loading, audible: audible.value.has(id), sharing: sharing.value.has(id), asking: askingLines.value[id], icon: tabIcons.value[id]?.icon };
  }
  return out;
}

/**
 * Re-read the closed ring when the set of tabs changed since it was last read: a tab closed (or reopened) in another Browser
 * view wrote the ring there, and this view would otherwise publish its own older copy over it. One storage read per change
 * of the set, none per page event.
 */
let closedSeenFor: string | null = null;
async function freshClosed(force: boolean): Promise<void> {
  // Lab off: nothing closed is published, so nothing to read; turning it on reads the ring afresh.
  if (!closedTabsOn.value) { closedSeenFor = null; return; }
  const ids = tabs.value.tabs.map((t) => t.id).sort().join("\u0001");
  if (!force && ids === closedSeenFor) return;
  closedSeenFor = ids;
  await loadClosed().catch(() => {});
}

/** When this Browser view started: "Reopen closed tabs" only brings back what was closed since, not an earlier launch's tabs. */
let sessionStart = Date.now();
/** Test seam: set the moment this view counts as started. */
export const markSessionStart = (t = Date.now()) => { sessionStart = t; };
const sessionClosed = (now: number) => closedToday(closedList.value, now).filter((x) => x.tab.closedAt >= sessionStart);
/** How many closed tabs "Reopen closed tabs" would bring back: 0 while the closed-tabs lab is off, so both tab menus agree. */
export const closedReopenCount = (now = Date.now()) => (closedTabsOn.value ? sessionClosed(now).length : 0);
/** The group "Reopen group" offers: the one whose tab this view closed last, with 2 or more closed tabs; none while the lab is off. */
const reopenGroupOffer = (now: number): ReopenGroupOffer | null => {
  const g = closedTabsOn.value ? closedGroups(sessionClosed(now))[0] : undefined;
  return g ? { id: g.id, name: g.name, count: g.ids.length } : null;
};

/**
 * Tabs the tidy must leave open though they are idle: the one in front, any tab another pane shows (it is not this view's to
 * close), and a tab playing sound or with a card waiting for the person (any card, whether or not a Labs switch shows it).
 */
const tidyKeep = (now: number): ReadonlySet<string> => {
  const keep = new Set<string>();
  const front = activeTab.value?.id;
  if (front) keep.add(front);
  const held = owners.value, me = viewInstance();
  const waiting = new Set(prompts.value.map((p) => p.tabId));
  for (const t of tabs.value.tabs) {
    if (!canPlace(held, t.id, me, now) || audible.value.has(t.id) || sharing.value.has(t.id) || waiting.has(t.id)) keep.add(t.id);
  }
  return keep;
};
/** The tabs Tidy inactive tabs would close now, and how many more are idle: the menu row and the press both ask this one place. */
const tidyCandidates = (now = Date.now()) =>
  settings.value.tidyAfterDays < 1 ? { ids: [] as string[], left: 0 } : tidyList(tabs.value, settings.value, now, tidyKeep(now));

export const currentEntries = (now = Date.now()): SidebarEntry[] => {
  const open = liveEntries(now);
  const news = updateEntries(placedUpdates.value.others, { icons: siteIcons.value, room: MAX_ENTRIES - open.length });
  const live = news.length ? [...open, ...news] : open;
  if (!closedTabsOn.value) return live;
  return [...live, ...closedEntries(closedList.value, { now, icons: siteIcons.value, room: MAX_ENTRIES - live.length })];
};

/** The moving icon of the tab in front: its site's, or, while its page shows another icon, that one's if it moves. */
const frontMoving = (owner: { icon?: string } | undefined): Readonly<Record<string, string>> => {
  if (!owner?.icon) return movingIcons.value;
  const now = tabIcons.value[activeTab.value?.id ?? ""];
  return now?.motion ? { [now.host]: now.motion } : {};
};

const liveEntries = (now: number): SidebarEntry[] => {
  const pageMap = pages.value;
  let loading: Set<string> | undefined;
  for (const id in pageMap) {
    if (pageMap[id]?.loading) {
      if (!loading) loading = new Set();
      loading.add(id);
    }
  }
  const held = entryOwners(now);
  return buildEntries(tabs.value, {
    now,
    activeId: activeTab.value?.id ?? null,
    owners: held,
    loading,
    audible: audible.value,
    media: mediaStates(pageMap, tabs.value.tabs, audible.value, mediaPaused.value),
    sharing: sharing.value,
    icons: siteIcons.value,
    moving: frontMoving(held[activeTab.value?.id ?? ""]),
    thumbs: thumbs.value,
    accents: pinAccents.value,
    engines: engineList.value.length > 1 ? menuCtx(engineOfTab) : undefined,
    inspect: (id) => !!pageMap[id]?.wvId && !reportsUnsupported(automationOf(engineOfTab(id)), "inspect"),
    mute: tabMuteStatus.value,
    asking: askingLines.value,
    closedCount: closedReopenCount(now),
    tidyReady: tidyCandidates(now).ids.length > 0,
    closeGroups: closableGroups(),
    shareGroups: shareGroupRows.value,
    compare: compareOn.value,
    openLinks: openLinksOn.value,
    reopenGroup: reopenGroupOffer(now),
    changed: placedUpdates.value.tabs,
    siteMuted: (t) => (tabTakesSiteMute(t) ? siteMutedFor(siteMutes.value, t.url) : undefined),
  });
};

/** Above this many new or changed rows, a publish that also takes rows out sends the full list. */
const MANY_ROWS = 60;
const publishAll = async (entries: SidebarEntry[]) => {
  await sidebarCap("set", { entries });
  publishStats.sets++;
};
/** New, changed and moved rows, and the ones that went, in one step: no window draws the list between the two. */
const publishChange = async (d: EntryChanges, all: SidebarEntry[]) => {
  const entries = [...d.upsert, ...d.places], started = generation;
  let answer: { removed?: number } | undefined;
  try { answer = await sidebarCap<{ removed?: number }>("upsert", d.remove.length ? { entries, remove: d.remove } : { entries }); } catch (e) {
    // The host may lack a row that only moved (another view of the Browser took it out), or be full because it is from before
    // `remove` here: the full list settles both.
    if (generation !== started || (!d.remove.length && !d.places.length)) throw e;
    return publishAll(all);
  }
  publishStats.upserts++;
  // A host from before `remove` here keeps the rows, and does not say that it took any out.
  if (generation === started && d.remove.length && answer?.removed === undefined) await sidebarCap("remove", { ids: d.remove });
};

/** Send what changed since the last publish. Safe to call often; calls coalesce. */
export async function publishNow(): Promise<void> {
  if (inflight) { again = true; return; }
  if (Date.now() < backoffUntil) { schedulePublish(backoffUntil - Date.now() + 50); return; }
  inflight = true;
  const started = generation;
  try {
    do {
      again = false;
      await freshOwners(Date.now(), sent === null);
      if (generation !== started) return;
      // The first list this view sends replaces the host's, with the rows of changed pages the worker put there.
      if (sent === null) await loadUpdates();
      await freshClosed(sent === null);
      if (generation !== started) return;
      const next = currentEntries();
      const d = diffEntries(sent ?? new Map(), next);
      // Rows that only moved go as their new place. When many are new and others went, one full list is less than both.
      const many = d.remove.length > 0 && d.upsert.length > MANY_ROWS;
      if (sent === null || many) await publishAll(next);
      else if (d.upsert.length || d.places.length) await publishChange(d, next);
      else if (d.remove.length) {
        await sidebarCap("remove", { ids: d.remove });
        publishStats.removes++;
      }
      if (generation !== started) return;
      sent = d.json;
    } while (again);
  } catch (e) {
    if (generation !== started) return;
    // The host may not offer shell.sidebar yet (an older host, a plain browser): stay quiet, retry later, resync in full.
    publishStats.errors++;
    sent = null;
    backoffUntil = Date.now() + 15_000;
    if (publishStats.errors === 1) console.info("[browser] sidebar entries not published:", (e as Error).message);
  } finally {
    inflight = false;
    if (generation !== started && again) schedulePublish(0);
  }
}

export function schedulePublish(ms = 16) {
  if (timer && (ms > 0 || Date.now() < backoffUntil)) return;
  if (timer) clearTimeout(timer);
  timer = setTimeout(() => { timer = null; void publishNow(); }, ms);
}

/** Publish on every change that shows in the sidebar. Returns a stop function. */
export function startSidebarPublisher(): () => void {
  if (standalone && !hasHost()) return () => {};
  const stop = effect(() => {
    // Read everything an entry is built from so the effect re-runs when any of it changes.
    void [tabs.value, closedList.value, closedTabsOn.value, activeTab.value?.id, pagesShape.value, owners.value, audible.value, mediaPaused.value, sharing.value, tabMuteStatus.value, askingLines.value, siteIcons.value, movingIcons.value, tabIcons.value, thumbs.value, pinAccents.value, engineList.value, siteRules.value, currentEngine.value, siteMutes.value, settings.value, shareGroupRows.value, openLinksOn, placedUpdates.value];
    schedulePublish();
  });
  // The workspace changed: the host keeps entries per workspace, so what it holds for the new one is unknown.
  const offCtx = mini.on("context", () => { resetPublished(); schedulePublish(0); });
  // The mute-by-site watcher starts here (not in ui/Main.tsx) so it runs wherever the sidebar is published; it stops with it.
  const stopSiteMute = startSiteMute();
  // The daily automatic tidy starts here for the same reason: it runs wherever the sidebar is published, and stops with it.
  const stopAutoTidy = startAutoTidy({ runTidy });
  // Controls for what's playing (Labs) loads with its switch, wherever the sidebar is published.
  const stopPlayer = watchPlayerLab();
  // So does clearing the blank New Tab page you just left.
  const stopBlankClear = startBlankClear();
  // And closing the tab of a page that closed itself.
  const stopSelfClose = startSelfClose();
  // Marks and rows for watched pages that changed, and noticing when the person looks at one.
  const stopUpdates = startUpdates();
  return () => { stop(); offCtx(); stopSiteMute(); stopAutoTidy(); stopPlayer(); stopBlankClear(); stopSelfClose(); stopUpdates(); if (timer) { clearTimeout(timer); timer = null; } };
}

/** Standalone previews with a dev host (`?host=&token=`) can publish; a bare localStorage preview cannot. */
const hasHost = () => typeof location !== "undefined" && new URLSearchParams(location.search).has("host");

/** Forget what the host holds (tests, and after the host restarts). */
export const resetPublished = () => { generation++; sent = null; backoffUntil = 0; ownersSeen = undefined; ownersSeenAt = 0; closedSeenFor = null; };

// ---------------------------------------------------------------- snooze wake-up (headless worker + this view)

export { dropWakeScheduleIfIdle, ensureWakeSchedule } from "./snoozeRuns";

// ---------------------------------------------------------------- commands

/** The label of the toast button after a tidy. Never "Undo": the page-place toast listens for that one (pagePlaceRun.ts). */
const TIDY_UNDO = "Bring back";
/** The closed-tab ids of the last tidy that "Bring back" can still reopen; cleared by the first press. */
let lastTidy: string[] = [];
/** True while a tidy is running: a second press (double click) is ignored rather than answered with a false "nothing closed". */
let tidying = false;

/** How a tidy ended: tabs closed, none idle, nothing could be closed, or another tidy was already running. */
export type TidyOutcome = "closed" | "none" | "failed" | "busy";

/**
 * Close the idle tabs now (Tidy inactive tabs): the menu press and the daily automatic tidy (autoTidy.ts) share this one path, so
 * the never-touch rules, the one batch in the closed ring and the one "Bring back" are the same for both. `quiet` (the automatic
 * run) says nothing when no tab is idle or the close failed, and words the success as the tidy of inactive tabs it was.
 */
export async function runTidy({ quiet }: { quiet: boolean }): Promise<TidyOutcome> {
  if (tidying) return "busy";
  const { ids, left } = tidyCandidates(Date.now());
  if (!ids.length) {
    if (!quiet) mini.ui.toast("Nothing to tidy.");
    return "none";
  }
  tidying = true;
  let result: Awaited<ReturnType<typeof tidyTabs>>;
  try { result = await tidyTabs(ids); } finally { tidying = false; }
  const { closed, evicted } = result;
  if (!closed.length) {
    if (!quiet) mini.ui.toastError("Couldn't tidy your tabs just now. Nothing was closed.");
    return "failed";
  }
  lastTidy = closed;
  const tabsWord = closed.length === 1 ? "tab" : "tabs";
  let words = quiet ? `Tidied ${closed.length} inactive ${tabsWord}.` : `Tidied ${closed.length} ${tabsWord}.`;
  if (!quiet && left > 0) words += ` ${left} more ${left === 1 ? "is" : "are"} still idle.`;
  if (evicted > 0) words += ` ${evicted} older closed ${evicted === 1 ? "tab was" : "tabs were"} forgotten to make room.`;
  mini.ui.toast(words, TIDY_UNDO);
  return "closed";
}

/** The label of the toast button after "Bookmark all tabs" or "Bookmark this group". Not "Undo" or "Bring back": the page-place and tidy toasts listen for those. */
const BOOKMARK_UNDO = "Remove folder";
/** What the last bookmark press saved, for "Remove folder"; cleared by the first press of that button. */
let lastBookmarkSave: { workspace: string | undefined; folderId: string; ids: string[] } | null = null;
/** True while a press is saving: a second press (double click) is ignored. */
let bookmarking = false;

const pagesWord = (n: number) => `${n} ${n === 1 ? "page" : "pages"}`;

/**
 * Save the open tabs (the group's, or all of them) into one new folder: worked out now from the live tabs, written once.
 * A page that is already bookmarked stays where it is. One toast says what happened; "Remove folder" takes it back.
 */
export async function bookmarkOpenTabs(groupId?: string): Promise<void> {
  if (bookmarking) return;
  bookmarking = true;
  try {
    const state = tabs.peek();
    const groupName = groupId ? state.groups.find((g) => g.id === groupId)?.name : undefined;
    const pages = shareableTabs(state, groupId ? { group: groupId } : "window").map(({ tab, url }) => ({ url, title: pageTitle(tab) }));
    if (!pages.length) { mini.ui.toast(groupId ? "There are no pages to bookmark in this group." : "There are no pages to bookmark."); return; }
    const folderId = uid("f");
    const workspace = mini.context?.workspace;
    let plan: TabBookmarkPlan | undefined;
    let name = "";
    try {
      // The list is read fresh and compared on write, so the pages already saved are the ones on disk right now (a retry plans again).
      await mutateBookmarks((cur) => {
        plan = planTabBookmarks(cur, pages, { folderName: defaultFolderName(groupName, new Date()), folderId, newId: () => uid("b"), at: Date.now() });
        name = plan.state.folders.find((f) => f.id === folderId)?.name ?? "";
        return plan.state;
      });
    } catch {
      mini.ui.toastError("Couldn't save the bookmarks. Nothing was saved.");
      return;
    }
    if (!plan || plan.added === 0) { mini.ui.toast("Those pages are already bookmarked."); return; }
    lastBookmarkSave = { workspace, folderId, ids: plan.ids };
    let words = `Saved ${pagesWord(plan.added)} to “${groupNameLine(name, 24)}”.`;
    if (plan.alreadyHad > 0) words += ` ${plan.alreadyHad} ${plan.alreadyHad === 1 ? "was" : "were"} already bookmarked and stayed where ${plan.alreadyHad === 1 ? "it was" : "they were"}.`;
    if (plan.left > 0) words += ` ${pagesWord(plan.left)} ${plan.left === 1 ? "was" : "were"} left out: a folder holds up to 200.`;
    mini.ui.toast(words, BOOKMARK_UNDO);
    if (!groupId) void offerTabsNote();
  } finally {
    bookmarking = false;
  }
}

/** "Remove folder": takes back the last press's pages, and the folder if nothing else is in it. */
async function removeSavedFolder(): Promise<void> {
  // Taken before any await: a second press finds nothing to remove.
  const save = lastBookmarkSave;
  lastBookmarkSave = null;
  tabsNoteOffer.value = null;
  if (!save) return;
  if (save.workspace !== mini.context?.workspace) { mini.ui.toast("Those bookmarks were saved in another workspace, so nothing was removed."); return; }
  try {
    let changed = false;
    await mutateBookmarks((cur) => { const next = undoTabBookmarks(cur, save); changed = next !== cur; return next; });
    mini.ui.toast(changed ? "Removed the folder." : "Those bookmarks are already gone.");
  } catch {
    mini.ui.toastError("Couldn't remove the folder just now. Nothing was changed.");
  }
}

/** Run one effect of a planned command. A close the person can undo answers `undo` for the command's result (flow TAB-03). */
async function perform(e: Effect): Promise<{ undo?: string } | undefined> {
  const tab = tabs.value.tabs.find((t) => t.id === e.id);
  switch (e.kind) {
    case "activate": mini.ui.focus(); break;
    case "close": {
      const outcome = await closeTabOutcome(e.id);
      if (outcome === "remembered") return { undo: UNDO_CLOSE_ACTION };
      if (outcome === "put-away") sayPutAway(e.id);
      break;
    }
    case "mute": await setTabMuted(e.id, e.muted); break;
    case "retryMute": await retryTabMute(e.id); break;
    case "media":
      try { await controlTabMedia(e.id, e.play ? "play" : "pause"); } catch (err) { mini.ui.toastError((err as Error).message); }
      break;
    case "muteSite": {
      try {
        const done = await setSiteMute(e.id, e.on);
        if (done) mini.ui.toast(`${done.site} is ${e.on ? "muted" : "unmuted"}.`);
        else mini.ui.toastError("This page can't be muted by site.");
      } catch (err) { mini.ui.toastError((err as Error).message); }
      break;
    }
    case "duplicate": await duplicateTab(e.id); break;
    case "splitTab": await splitTab(e.id); break;
    case "windowTab": windowTab(e.id); break;
    case "copyLink": {
      if (!tab) break;
      if (!e.markdown) { await copyAndToast(tab.url, "Link copied", "Couldn't copy the link"); break; }
      // Rebuilt from the live tab, and a private tab is refused again here: the tab may have changed since it was planned.
      const text = tab.private ? "" : markdownLink(tab.title, tab.url);
      if (text) await copyAndToast(text, "Markdown link copied", "Couldn't copy the link");
      else mini.ui.toastError("This page can't be copied as a Markdown link.");
      break;
    }
    case "copyLinks": await copyAndToast(e.text, `Copied ${e.count} links`, "Couldn't copy the links"); break;
    case "reopenClosedAll": {
      // A published row may outlive the Labs switch; check again before consuming the current history.
      const enabled = () => closedTabsOn.peek();
      try {
        const back = enabled() ? await reopenSessionClosed(sessionStart, enabled) : [];
        mini.ui.toast(back.length === 0 ? "No closed tabs to reopen." : back.length === 1 ? "Reopened 1 tab." : `Reopened ${back.length} tabs.`);
      } catch {
        mini.ui.toastError("Couldn’t confirm which closed tabs reopened. Check your open tabs before trying again.");
      }
      break;
    }
    case "reopenGroup": {
      // As "Reopen closed tabs": the Labs switch and the ring are read again now, so a stale row reopens only what is left.
      const enabled = () => closedTabsOn.peek();
      try {
        const back = enabled() ? await reopenSessionGroup(e.groupId, sessionStart, enabled) : [];
        if (!back.length) { mini.ui.toast("This group has no closed tabs to bring back."); break; }
        const name = groupNameLine(back[0]?.entry.group?.name ?? "");
        mini.ui.toast(`Reopened group${name ? ` “${name}”` : ""} (${back.length} ${back.length === 1 ? "tab" : "tabs"}).`);
      } catch {
        mini.ui.toastError("Could not confirm which closed tabs this group has. Check your open tabs before trying again.");
      }
      break;
    }
    case "tidyInactive": {
      // The idle tabs are worked out now, not when the menu was drawn, so a stale menu never closes a tab that was used since.
      await runTidy({ quiet: false });
      break;
    }
    case "closeGroup": {
      // Like Tidy: the tabs are worked out now, so a stale menu never closes a tab that moved, and the one "Bring back" is the same.
      if (tidying) break;
      const name = tabs.value.groups.find((g) => g.id === e.groupId)?.name.trim() ?? ""; // can be empty: a saved group without a name is restored as ""
      const { ids, left } = groupToClose(e.groupId);
      if (!ids.length) { mini.ui.toast("Nothing to close in this group."); break; }
      if (left > 0) { mini.ui.toast("This group has too many tabs to close at once."); break; }
      tidying = true;
      let result: Awaited<ReturnType<ReturnType<typeof closeGroupTabs>>>;
      try { result = await closeGroupTabs(e.groupId)(ids); } finally { tidying = false; }
      const { closed, evicted } = result;
      if (!closed.length) { mini.ui.toastError("Couldn't close this group just now. Nothing was closed."); break; }
      lastTidy = closed;
      // The group goes with its last tab (a pinned or snoozed tab kept it); "Bring back" and "Reopen group" make it again by id.
      if (!tabs.peek().tabs.some((t) => t.group === e.groupId)) await dispatch({ type: "removeGroup", id: e.groupId });
      const label = groupNameLine(name, 24);
      let words = `Closed group${label ? ` “${label}”` : ""} (${closed.length} ${closed.length === 1 ? "tab" : "tabs"}).`;
      if (evicted > 0) words += ` ${evicted} older closed ${evicted === 1 ? "tab was" : "tabs were"} forgotten to make room.`;
      mini.ui.toast(words, TIDY_UNDO);
      break;
    }
    case "shareGroup": askTeamGroup(e.groupId); break;
    case "pageSet": pageSetAsk.value = { id: e.groupId }; break;
    case "ungrouped": {
      const label = groupNameLine(e.name, 24);
      mini.ui.toast(`Ungrouped${label ? ` “${label}”` : ""} (${e.count} ${e.count === 1 ? "tab" : "tabs"}).`);
      break;
    }
    case "bookmarkTabs": await bookmarkOpenTabs(e.groupId); break;
    case "boardGroup": await sendToBoard(tabGroupBoard(tabs.peek(), e.groupId)); break;
    case "readLater": await saveTabForLater(e.id); break;
    case "readGroupLater": {
      const { groupId } = e;
      await saveGroupForLater(groupId, () => {
        // As "Close group" in the menu, from a tab the group still has: what is pinned stays, and "Bring back" undoes it.
        const member = tabs.peek().tabs.find((t) => t.group === groupId && !t.private && !t.agent);
        if (!member) { mini.ui.toast("Nothing to close in this group."); return; }
        void handleSidebarCommand("sidebar.action", { id: member.id, action: CLOSE_GROUP_ACTION }).catch((err) => mini.ui.toastError((err as Error).message));
      });
      break;
    }
    case "sleep": await sleepNow(e.id); break;
    case "takeover": await takeOver(e.id); break;
    case "pause": await pauseAgent(e.id); break;
    case "inspect": await inspectTab(e.id).catch((err) => mini.ui.toastError((err as Error).message)); break;
    case "resume": await resume(e.id); break;
    case "home": {
      // Look again may wait for an earlier reading before returning. Only arm the scroll restore if navigation starts.
      await returnToPlace(e.id, e.url, () => {
        if (e.spot) placeSpots().restoreOnLoad(e.id, e.url, e.spot, e.placeId);
        return reopenOrNavigate(e.id, e.url);
      }).went;
      break;
    }
    case "place": noteAtPlace(e.id); void placeSpots().restore(e.id, e.spot, (s) => evalIn(e.id, s), [0, 700], e.placeId); break;
    case "spot": await placeSpots().keepHere(e.id, (s) => evalIn(e.id, s), e.quiet, e.add); break;
    case "reopen": {
      await reopenTab(e.id, { engine: e.engine });
      mini.ui.toast(`Reopened in ${shortName(engineById(e.engine))}. Some sites may ask you to sign in again.`);
      break;
    }
    case "siteRule": {
      const host = tab ? siteOf(tab.url) : "";
      if (!host) break;
      const source = capturePageActionSource(e.id);
      if (!source || source.private) break;
      await saveRule(host, e.engine);
      if (!isCurrentPageActionSource(source)) break;
      if (e.engine === null) { await reopenTab(e.id, { engine: null }); mini.ui.toast(`${host} opens in the usual engine again`); break; }
      if (engineOfTab(e.id) !== e.engine) {
        await reopenTab(e.id, { engine: e.engine });
        await dispatch({ type: "update", id: e.id, patch: { engine: null } }); // the rule keeps it there now
      }
      mini.ui.toast(`${host} will open in ${shortName(engineById(e.engine))}`);
      break;
    }
    case "snoozed":
      saySnoozed(e.id, e.until, e.quiet);
      break;
    case "askSnooze": snoozeAsked.value = { tabId: e.id }; break;
    case "stoppedRepeat": sayStoppedRepeat(e.id); break;
  }
}

/** One sidebar command from the shell. Returns what the shell gets back in `commandResult`. */
export function handleSidebarCommand(name: string, args: unknown) {
  const command = runSidebarCommand(name, args);
  return name === "sidebar.close" ? trackSidebarClose(command) : command;
}

async function runSidebarCommand(name: string, args: unknown): Promise<{ ok: true; groupId?: string; ids?: string[]; undo?: string; kept?: string[]; card?: CardAnswer | null; offer?: OfferAnswer | null; done?: boolean; players?: unknown; note?: unknown } & AcrossAnswer> {
  const a = args && typeof args === "object" ? (args as Record<string, unknown>) : {};
  // Live cards (Labs): the sidebar asks what the card of the tab under the pointer says. Reads only, and first, so that resting
  // on a row costs no read of the stored tabs.
  if (name === "sidebar.action" && a.action === SITE_CARD_ACTION) {
    const card = typeof a.id === "string" ? await siteCardAnswer(a.id) : null;
    // A card in a window of its own: its page stays awake for as long as the shell asks.
    if (card && a.inSight === true) noteCardInSight(a.id as string);
    return { ok: true, card };
  }
  // Controls for what's playing (Labs): the top bar asks what plays here, or passes on a press. No read of the stored tabs either.
  if (name === "sidebar.action" && isPlayerAction(a.action)) return { ok: true, ...(await playerAnswer(a)) };
  // Mini suggests a card by itself (Labs): the sidebar says when the person left a tab, and what they answered.
  if (name === "sidebar.action" && isOfferAction(a.action)) {
    if (typeof a.id !== "string" || !siteCardsOn.value) return { ok: true, offer: null };
    const flow = await import("./cardOffer");
    return { ok: true, ...(await flow.offerWord(a.action, a.id, typeof a.ms === "number" ? a.ms : 0, a.may === true)) };
  }
  // Projects (Labs): the person opens closed pages of a project. It answers a failure rather than throwing, so the shell says it once.
  if (name === "sidebar.action" && a.action === OPEN_PAGES_ACTION) {
    const ask = parsePagesAsk(a);
    if (!ask) throw new MiniApiError("invalid_input", "Those pages can't be opened.");
    const { openPages } = await import("./projectReopen");
    const done = await openPages(ask, { left: typeof a.left === "number" && a.left > 0 ? Math.floor(a.left) : 0 }).then(() => true, () => false);
    schedulePublish(0);
    return { ok: true, done };
  }
  // Dispatch activates optimistically. Even a locally known tab may have closed in another view.
  if (name === "sidebar.activate" && !isClosedId(a.id)) await refreshTabs();
  else await refreshTabs().catch(() => {});
  // Kin's question before a press: which of these closed tabs Reopen could still bring back. Reads only; publishes nothing.
  if (name === "sidebar.action" && a.action === KIN_KEPT_ACTION) return { ok: true, kept: await keptKinTabs(a.ids) };
  // Kin's "Reopen" names a tab that is closed, so it is not planned against the open tabs.
  if (name === "sidebar.action" && a.action === KIN_REOPEN_ACTION) {
    const back = typeof a.id === "string" ? await reopenKinTab(a.id) : null;
    // Not `not_found`, as with Undo close below: the shell takes that for "no handler here" (ui/shell/src/state/uiFrames.ts
    // `isNoHandler`), asks the next frame and then says nothing, so these words never reached the person (round 258).
    if (!back) throw new MiniApiError("conflict", "That tab is no longer in recently closed tabs, so it can't be reopened.");
    schedulePublish(0);
    return { ok: true, ...back };
  }
  // Undo of a close from the sidebar (flow TAB-03): the tab is closed, so it is not planned against the open tabs.
  if (name === "sidebar.action" && a.action === UNDO_CLOSE_ACTION) {
    const back = typeof a.id === "string" ? await undoCloseTab(a.id) : null;
    // Not `not_found`: the shell would take that for "no handler here" and ask another frame, which has nothing either.
    if (!back) throw new MiniApiError("conflict", "That tab is no longer in recently closed tabs, so it can't be brought back.");
    schedulePublish(0);
    return { ok: true, ids: [back] };
  }
  if (isClosedId(a.id)) return closedCommand(name, a);
  const update = updateOfRow(a.id);
  if (update !== undefined) return updateCommand(name, a, update);
  const toChange = name === "sidebar.activate" && typeof a.id === "string" ? wayToChange(a.id) : undefined;
  // Undo of a snooze of several tabs, which the shell speaks for; a snooze of one has its own notice (snoozeRuns.ts).
  if (name === "sidebar.action" && a.action === SNOOZE_UNDO) {
    if (typeof a.id !== "string" || !(await undoSnooze(a.id))) throw new MiniApiError("conflict", "That tab changed since, so its snooze stays as it is.");
    schedulePublish(0);
    return { ok: true };
  }
  // Live cards (Labs): "Live card…" in the tab's menu. The shell brings the tab forward first, and the dialog opens over it.
  if (name === "sidebar.action" && a.action === EDIT_CARD_ACTION) {
    const tab = tabs.value.tabs.find((t) => t.id === a.id);
    if (!siteCardsOn.value || !tab || !mayHaveCard(tab)) throw new MiniApiError("conflict", "This page can't have a live card.");
    cardEditAsked.value = { tabId: tab.id };
    return { ok: true };
  }
  // Compare pages (Labs): a group's tabs, or the ones picked in the sidebar. They are named by id and checked again here.
  if (name === "sidebar.action" && a.action === COMPARE_ACTION) {
    if (!compareOn.value) throw new MiniApiError("conflict", "Turn on Compare pages in Settings › Advanced › Labs first.");
    const ids = (Array.isArray(a.ids) ? a.ids : [a.id]).filter((id): id is string => typeof id === "string").slice(0, 200);
    await openCompare(ids);
    schedulePublish(0);
    return { ok: true };
  }
  // Open links together (Labs): "Back to Trip plan" in a group's menu opens what its links came from.
  if (name === "sidebar.action" && a.action === GROUP_BACK_ACTION) { await goBackFrom(typeof a.id === "string" ? a.id : undefined); return { ok: true }; }
  // Pages across workspaces (Labs): the shell carries tabs to another of the person's workspaces. This view says what they are, closes
  // the ones that arrived there, and brings them back on Undo (across.ts).
  if (name === "sidebar.action" && isAcrossAction(a.action)) {
    const answer = await (await import("./across")).acrossAsked(a.action, a);
    schedulePublish(0);
    return { ok: true, ...answer };
  }
  let plan: ReturnType<typeof planCommand>;
  try { plan = planCommand(tabs.value, name, args, { now: Date.now(), uid }); }
  catch (e) {
    if (e instanceof CommandError) throw new MiniApiError(e.code, e.message);
    throw e;
  }
  if (plan.actions.length) {
    const snoozing = plan.effects.find((e) => e.kind === "snoozed");
    // The place in the page holds a few of its words: those of a private tab are never written down.
    const hidden = snoozing && tabs.peek().tabs.find((t) => t.id === snoozing.id)?.private;
    const spot = snoozing && !hidden && pages.peek()[snoozing.id]?.wvId ? await spotNow((s) => evalIn(snoozing.id, s)) : null;
    // The tab in front goes away: what comes in its place is chosen as for a closed one, never a page that another window shows.
    const leaving = snoozing && tabs.peek().tabs.find((t) => t.id === snoozing.id);
    const next = leaving ? closeActions(leaving).filter((x) => x.type !== "close") : [];
    const run = () => dispatch(...next, ...plan.actions.map((x) => (x.type === "snooze" && spot ? { ...x, spot } : x)));
    const saved = await (snoozing ? withSnoozeUndo(snoozing.id, run) : run());
    // The batched write can replay on a newer group than the query we just planned against.
    if (name === "sidebar.action" && a.action === "pin" && a.requireUngrouped === true) {
      const target = saved.tabs.find(tab => tab.id === a.id);
      if (target?.group) throw new MiniApiError("conflict", PIN_GROUP_NOTICE);
      if (!target?.pinned) throw new MiniApiError("conflict", "Browser couldn’t confirm pinning this tab. Check it before trying again.");
    }
  }
  let extra: { undo?: string } = {};
  for (const e of plan.effects) extra = { ...extra, ...(await perform(e)) };
  // The tab list changed on disk: publish without waiting for the effect's debounce so the sidebar answers at once.
  schedulePublish(0);
  void toChange?.();
  return { ok: true, ...plan.result, ...(name === "sidebar.close" ? extra : {}) };
}

/**
 * A command on the row of a watched page that changed, or with null on the one that stands for the rest of them: a press opens the page
 * at the change (the rest: Page updates, which lists them all), and its menu marks it as seen. There is no tab to close or move.
 */
async function updateCommand(name: string, a: Record<string, unknown>, update: string | null): Promise<{ ok: true }> {
  if (name === "sidebar.activate") {
    const { handleViewParams } = await import("./viewHandoff");
    await handleViewParams(update === null ? { updates: true } : { update }, { say: (text) => mini.ui.toast(text) });
    mini.ui.focus();
  } else if (name === "sidebar.action" && a.action === UPDATE_SEEN_ACTION) await markUpdatesSeen(update);
  else if (name === "sidebar.action" && a.action === UPDATES_ALL_SEEN_ACTION) await markUpdatesSeen(null);
  else throw new MiniApiError("conflict", "This page is not open in a tab.");
  schedulePublish(0);
  return { ok: true };
}

/**
 * A command on one of today's closed tabs (a `closed:` entry). `sidebar.activate` and the `reopen` action open it again through
 * Shift+Cmd+T's path (`reopenClosed`); `ids` (with `activate`, at most the ring's size) reopens several at once, which is how the
 * shell's "Reopen this hour" works. A closed tab cannot be closed, snoozed or moved.
 */
async function closedCommand(name: string, a: Record<string, unknown>): Promise<{ ok: true; ids: string[] }> {
  const id = a.id as string;
  // With the lab off no closed tab is published, so none can be asked for by its sidebar id.
  if (!closedTabsOn.value) throw new MiniApiError("conflict", "Closed tabs are not shown in the sidebar.");
  const reopen = name === "sidebar.activate" || (name === "sidebar.action" && a.action === REOPEN_ACTION);
  if (!reopen) throw new MiniApiError("conflict", "That tab is closed. Reopen it first.");
  const more = name === "sidebar.activate" && Array.isArray(a.ids) ? a.ids.filter(isClosedId).slice(0, CLOSED_CAP) : [];
  const want = [...new Set([id, ...more])];
  const back = await reopenClosed(want);
  schedulePublish(0);
  // Not `not_found`: the shell would take that for "no handler here" and ask another frame, which has nothing either.
  if (!back.length) throw new MiniApiError("conflict", "That tab is no longer in recently closed tabs.");
  if (name === "sidebar.activate") mini.ui.focus();
  return { ok: true, ids: back.map((b) => b.id) };
}

async function bringBackTidied(ids: string[]): Promise<void> {
  const back = await reopenClosed(ids).catch(() => []);
  schedulePublish(0);
  mini.ui.toast(back.length ? `Brought back ${back.length} ${back.length === 1 ? "tab" : "tabs"}.` : "Those tabs can't be brought back.");
}

/** Listens for the tidy toast's "Bring back" (`command toast.action`); one listener at a time, whatever the number of registrations. */
let stopTidyUndo: (() => void) | undefined;
function stopSidebarCommands() {
  stopTidyUndo?.();
  stopTidyUndo = undefined;
}

export function registerSidebarCommands() {
  for (const name of SIDEBAR_COMMANDS) mini.handle(name, (args: unknown) => handleSidebarCommand(name, args));
  stopSidebarCommands();
  // One listener for both toast buttons ("Bring back" after a tidy or a close, "Remove folder" after a bookmark press) and for the two of a snooze.
  stopTidyUndo = mini.on("command", (cmd: { name: string; args?: unknown }) => {
    if (cmd?.name !== "toast.action") return;
    const action = (cmd.args as { action?: unknown } | undefined)?.action;
    if (action === BOOKMARK_UNDO) { void removeSavedFolder(); return; }
    answerSnoozeToast(action, closeTab);
    if (action !== TIDY_UNDO) return;
    // Taken before any await: a second press finds nothing to bring back.
    const ids = lastTidy;
    lastTidy = [];
    if (ids.length) void bringBackTidied(ids);
  });
}
