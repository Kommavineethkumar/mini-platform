// App state: signals backed by storage.kv, shared between the Browser's views (main, sidebar) through kv polling.
import { computed, signal } from "@preact/signals";
import { MiniApiError } from "@mini/sdk";
import { addBookmark, addFolder, editBookmark, emptyBookmarks, removeBookmark, removeFolder, restoreBookmark, restoreFolder, moveBookmark, renameBookmark, renameFolder } from "./core/bookmarks";
import { historyScope, historyTitle, historyUrlKey, historyWindow, lastTitle, ownTitle, recordVisit, restoreEntries, updateTitle } from "./core/history";
import { fromHost, hostHistoryReadScope, hostHistoryRows, mergeByTime, mergeHistory, SAME_VISIT_MS, sameVisitNear, toHostBody, type HostHistoryRow } from "./core/hostHistory";
import { saveBatcher } from "./core/saveBatch";
import { TAB_WRITE_ATTEMPTS, tabPartKeys, tabWriter } from "./core/tabStore";
import { openedJustNow, setTabs, setsDue } from "./core/pageSets";
import { returnsAt } from "./core/snooze";
import { emptyTabs, findTab, findTabIndex, restoreTabs, splitPrivate, tabsReducer, tabSummary, groupOpens, topOpens, type TabAction } from "./core/tabs";
import { DEFAULT_SETTINGS, KV, type BookmarksState, type HistoryEntry, type PageSet, type SearchChoice, type Settings, type Tab, type TabsState } from "./core/types";
import { unseen } from "./unseen";
import { isInternal, isWebUrl, parseCustomSearch, parseInput, parseUrl, searchName } from "./core/url";
import { loadIcons } from "./icons";
import { loadAskedFrom, loadDownloads, loadSitePerms, quietToast } from "./live";
import { recordKey } from "./handoffClaim";
import { forgetClosed, type ClosedBack } from "./forgetClosed";
import { mini, ready as miniReady, standalone, viewInstance, viewParams } from "./mini";
import { forgetTrailSince, forgetTrailVisits, forgetTrails, noteTrailVisit, restoreTrail, type TrailTaken } from "./projectTrail";
import { loadThumbs } from "./thumbs";
import { joinSwitches } from "./core/joinedSwitches";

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
/** The engine every search is built with: the person's own one when they added it, otherwise the chosen built-in. */
export const searchChoice = computed<SearchChoice>(() => settings.value.customSearch ?? settings.value.searchEngine);
export const ready = signal(false);

export const activeTab = computed<Tab | null>(() => findTab(tabs.value.tabs, tabs.value.activeId) ?? null);
export const anyAgentTab = computed(() => tabSummary(tabs.value.tabs).hasAgent);

export function readSettings(raw: Record<string, unknown> | undefined): Settings {
  const s = { ...DEFAULT_SETTINGS };
  if (!raw) return s;
  if (raw.searchEngine === "google" || raw.searchEngine === "bing" || raw.searchEngine === "duckduckgo") s.searchEngine = raw.searchEngine;
  s.customSearch = parseCustomSearch(raw.customSearchName ?? "", raw.customSearchUrl);
  if (typeof raw.homePage === "string" && raw.homePage.trim()) s.homePage = raw.homePage.trim();
  if (typeof raw.startWidgets === "boolean") s.startWidgets = raw.startWidgets;
  if (typeof raw.sleepAfterMinutes === "number" && raw.sleepAfterMinutes >= 0) s.sleepAfterMinutes = raw.sleepAfterMinutes;
  if (typeof raw.maxLiveTabs === "number" && Number.isFinite(raw.maxLiveTabs) && raw.maxLiveTabs >= 0) s.maxLiveTabs = Math.floor(raw.maxLiveTabs);
  if (typeof raw.tidyAfterDays === "number" && Number.isFinite(raw.tidyAfterDays) && raw.tidyAfterDays >= 1) s.tidyAfterDays = Math.min(365, Math.floor(raw.tidyAfterDays));
  if (typeof raw.autoTidy === "boolean") s.autoTidy = raw.autoTidy;
  if (typeof raw.blockThirdPartyCookies === "boolean") s.blockThirdPartyCookies = raw.blockThirdPartyCookies;
  if (typeof raw.linkSafety === "boolean") s.linkSafety = raw.linkSafety;
  if (raw.tabStrip === "auto" || raw.tabStrip === "always" || raw.tabStrip === "never") s.tabStrip = raw.tabStrip;
  if (typeof raw.newTabsOnTop === "boolean") s.newTabsOnTop = raw.newTabsOnTop;
  if (typeof raw.newTabsInGroup === "boolean") s.newTabsInGroup = raw.newTabsInGroup;
  if (typeof raw.askBeforeEngineSwitch === "boolean") s.askBeforeEngineSwitch = raw.askBeforeEngineSwitch;
  if (raw.pdfLinks === "reader" || raw.pdfLinks === "ask" || raw.pdfLinks === "keep") s.pdfLinks = raw.pdfLinks;
  if (typeof raw.labsHands === "boolean") s.labsHands = raw.labsHands;
  if (typeof raw.labsLookAgain === "boolean") s.labsLookAgain = raw.labsLookAgain;
  if (typeof raw.labsAskWhere === "boolean") s.labsAskWhere = raw.labsAskWhere;
  if (typeof raw.labsGathered === "boolean") s.labsGathered = raw.labsGathered;
  if (typeof raw.labsZoom === "boolean") s.labsZoom = raw.labsZoom;
  if (typeof raw.labsDownloads === "boolean") s.labsDownloads = raw.labsDownloads;
  if (typeof raw.labsTypeset === "boolean") s.labsTypeset = raw.labsTypeset;
  if (typeof raw.labsXray === "boolean") s.labsXray = raw.labsXray;
  if (typeof raw.labsRewrite === "boolean") s.labsRewrite = raw.labsRewrite;

  if (typeof raw.labsDesignPick === "boolean") s.labsDesignPick = raw.labsDesignPick;
  if (typeof raw.labsPartCode === "boolean") s.labsPartCode = raw.labsPartCode;
  if (typeof raw.labsEditWords === "boolean") s.labsEditWords = raw.labsEditWords;
  if (typeof raw.labsPageLook === "boolean") s.labsPageLook = raw.labsPageLook;
  if (typeof raw.labsPractice === "boolean") s.labsPractice = raw.labsPractice;
  if (typeof raw.labsMarkup === "boolean") s.labsMarkup = raw.labsMarkup;
  if (typeof raw.labsCollect === "boolean") s.labsCollect = raw.labsCollect;
  if (typeof raw.labsGuide === "boolean") s.labsGuide = raw.labsGuide;
  if (typeof raw.labsFrameRefused === "boolean") s.labsFrameRefused = raw.labsFrameRefused;
  if (typeof raw.labsPageChecks === "boolean") s.labsPageChecks = raw.labsPageChecks;
  if (typeof raw.labsPageCalls === "boolean") s.labsPageCalls = raw.labsPageCalls;
  if (typeof raw.labsPlayer === "boolean") s.labsPlayer = raw.labsPlayer;
  if (typeof raw.labsTranslate === "boolean") s.labsTranslate = raw.labsTranslate;
  if (typeof raw.translateTo === "string") s.translateTo = raw.translateTo.trim().slice(0, 20);
  if (typeof raw.labsComparePages === "boolean") s.labsComparePages = raw.labsComparePages;
  if (typeof raw.labsNotices === "boolean") s.labsNotices = raw.labsNotices;
  if (typeof raw.labsDarkPages === "boolean") s.labsDarkPages = raw.labsDarkPages;
  if (typeof raw.labsDetails === "boolean") s.labsDetails = raw.labsDetails;
  if (typeof raw.labsPageLinks === "boolean") s.labsPageLinks = raw.labsPageLinks;
  if (typeof raw.labsPageOffers === "boolean") s.labsPageOffers = raw.labsPageOffers;
  if (typeof raw.labsTyped === "boolean") s.labsTyped = raw.labsTyped;
  if (typeof raw.labsPageWords === "boolean") s.labsPageWords = raw.labsPageWords;
  if (typeof raw.labsHideParts === "boolean") s.labsHideParts = raw.labsHideParts;
  if (typeof raw.labsVideoNotes === "boolean") s.labsVideoNotes = raw.labsVideoNotes;
  if (typeof raw.labsSameTab === "boolean") s.labsSameTab = raw.labsSameTab;
  if (typeof raw.labsWorkspaceHistory === "boolean") s.labsWorkspaceHistory = raw.labsWorkspaceHistory;
  joinSwitches(raw, s);
  return s;
}

let customSearchWarned = false;
/** Take saved settings. A custom search address that is refused is said once a session (never echoed), so a typo is never silent. */
export function applySettings(raw: Record<string, unknown> | undefined): void {
  const s = readSettings(raw);
  const typed = typeof raw?.customSearchUrl === "string" && raw.customSearchUrl.trim() !== "";
  if (typed && !s.customSearch && !customSearchWarned) {
    customSearchWarned = true;
    quietToast(`Custom search address isn't valid. Using ${searchName(s.searchEngine)}.`);
  }
  settings.value = s;
}

// ---------------------------------------------------------------- tabs persistence

/**
 * storage.kv keeps at most 1 MB under one key. A longer list goes on in more values ("parts"), each with at most this many tabs and
 * this many bytes, so neither thousands of tabs nor a few hundred with very long addresses stop the list from being saved.
 */
const PART_TABS = 1500;
const PART_BYTES = 900 * 1024;

const encoder = new TextEncoder();
/** At least the UTF-8 size of `value` as JSON; exact only where it matters (one UTF-16 unit takes at most three bytes). */
const jsonBytes = (value: unknown, enough = 0): number => {
  const json = JSON.stringify(value) ?? "";
  return json.length * 3 <= enough ? json.length * 3 : encoder.encode(json).length;
};

/** The tabs of `payload` cut into parts; the first goes with everything that is not a tab. */
function partsOf(payload: TabsState | SavedPrivate): Tab[][] {
  const { tabs: list, ...rest } = payload;
  if (list.length <= PART_TABS && jsonBytes(payload, PART_BYTES) <= PART_BYTES) return [list];
  const parts: Tab[][] = [];
  let part: Tab[] = [], bytes = jsonBytes(rest);
  for (const t of list) {
    const size = jsonBytes(t) + 1;
    if (part.length && (part.length >= PART_TABS || bytes + size > PART_BYTES)) { parts.push(part); part = []; bytes = 0; }
    part.push(t);
    bytes += size;
  }
  parts.push(part);
  return parts;
}

function workspaceWriter(workspace: string | undefined) {
  return tabWriter(
    (cap, op, args) => mini.cap?.(cap, op, { ...args, expectedWorkspace: workspace }),
    (key, value) => mini.kv.set(key, value, workspace),
  );
}

function same(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (a === null || b === null || typeof a !== "object" || typeof b !== "object") return false;
  if (Array.isArray(a)) {
    if (!Array.isArray(b) || a.length !== b.length) return false;
    for (let i = 0; i < a.length; i++) if (!same(a[i], b[i])) return false;
    return true;
  }
  if (Array.isArray(b)) return false;
  const ao = a as Record<string, unknown>;
  const bo = b as Record<string, unknown>;
  let ak = 0;
  for (const k in ao) {
    if (ao[k] === undefined) continue;
    ak++;
    if (!same(ao[k], bo[k])) return false;
  }
  let bk = 0;
  for (const k in bo) if (bo[k] !== undefined) bk++;
  return ak === bk;
}

/** A saved list with its parts, and the tabs each part holds, so an unchanged part is not written again. */
interface SavedTabs { state: TabsState; parts: Map<string, Tab[]> }

async function restoreParts(raw: unknown, key: string, kind: "shared" | "private", workspace: string | undefined, requireAll: boolean): Promise<SavedTabs> {
  const base = restoreTabs(raw, kind);
  const parts = new Map<string, Tab[]>();
  const keys = tabPartKeys(raw, key);
  if (!keys.length) return { state: base, parts };
  const values = await Promise.all(keys.map((k) => {
    const read = mini.kv.get<unknown>(k, workspace);
    return requireAll ? read : read.catch(() => null);
  }));
  const merged = base.tabs.slice();
  const seen = new Set<string>(merged.map((t) => t.id));
  // Shared overflow keys hold tabs, not independent group definitions.
  const rootGroupIds = kind === "shared" ? new Set(base.groups.map(g => g.id)) : undefined;
  keys.forEach((k, i) => {
    const sv = values[i];
    const part = restoreTabs(sv, kind, rootGroupIds);
    if (requireAll && (!sv || typeof sv !== "object" || !("tabs" in sv) || !Array.isArray(sv.tabs) ||
        !part.tabs.length || part.tabs.length !== sv.tabs.length)) {
      throw new Error("Couldn’t read the complete saved tab list.");
    }
    // Parts with fixed keys (an older Mini) could be left half written: a tab in both is one tab, and the next save writes them anew.
    const fresh = part.tabs.filter((t) => !seen.has(t.id));
    for (const t of fresh) { seen.add(t.id); merged.push(t); }
    if (fresh.length === part.tabs.length) parts.set(k, part.tabs);
  });
  const activeId = (raw as { activeId?: unknown }).activeId;
  const validActive = typeof activeId === "string" && seen.has(activeId) ? activeId : base.activeId;
  return { state: { ...base, tabs: merged, activeId: validActive }, parts };
}

/** `restoreParts` of the value under `key` now. Another view that saves meanwhile takes the parts we were about to read: look again. */
async function readList(key: string, kind: "shared" | "private", workspace: string | undefined, requireAll: boolean): Promise<SavedTabs & { raw: unknown }> {
  let raw = await mini.kv.get<unknown>(key, workspace);
  for (let attempt = 1; ; attempt++) {
    try {
      return { raw, ...await restoreParts(raw, key, kind, workspace, requireAll) };
    } catch (e) {
      const again = await mini.kv.get<unknown>(key, workspace);
      if (attempt >= TAB_WRITE_ATTEMPTS || same(again, raw)) throw e;
      raw = again;
    }
  }
}

/**
 * The saved tabs (shared and private), checked by restoreTabs. Cold start can show the parts it can read;
 * saves and live refreshes need all of them so incomplete storage cannot displace a known session.
 * Compare-and-swap needs the original root values.
 */
async function readSavedTabs(withPrivate: boolean, requireAll = false) {
  // Each compare-and-swap attempt needs a fresh host read, including writes from another pane.
  const workspace = mini.context?.workspace;
  const [shared, priv] = await Promise.all([
    readList(KV.tabs, "shared", workspace, requireAll),
    withPrivate ? readList(KV.private, "private", workspace, requireAll) : { raw: null, state: restoreTabs(null, "private"), parts: new Map<string, Tab[]>() },
  ]);
  if (workspace !== mini.context?.workspace) throw new Error("The tabs workspace changed.");
  return { rawShared: shared.raw, rawPriv: priv.raw, shared: shared.state, priv: priv.state, parts: new Map([...shared.parts, ...priv.parts]), all: [...shared.state.tabs, ...priv.state.tabs] };
}

type SavedPrivate = Pick<TabsState, "tabs" | "rev">;

function combineTabs(shared: TabsState, priv: SavedPrivate, local: TabsState): TabsState {
  const all = priv.tabs.length ? [...shared.tabs, ...priv.tabs] : shared.tabs.slice();
  // Refreshing shared storage must not tear down a pane's live preview.
  if (tabSummary(local.tabs).hasPeek) {
    for (const tab of local.tabs) if (tab.peek) {
      const source = findTabIndex(all, tab.parentId);
      all.splice(source < 0 ? all.length : source + 1, 0, tab);
    }
  }
  const active = local.activeId ? findTab(all, local.activeId) : undefined;
  const keep = active && !active.snoozedUntil ? local.activeId : null;
  return { tabs: all, groups: shared.groups, activeId: keep, rev: Math.max(shared.rev, priv.rev, local.rev), ...(shared.sets ? { sets: shared.sets } : {}) };
}

/** Let go of parts no saved list names. One that can't be deleted now goes when the Browser next starts (`dropLostParts`). */
const dropParts = (keys: readonly string[], workspace: string | undefined) =>
  Promise.all(keys.map((k) => Promise.resolve().then(() => mini.kv.delete(k, workspace)).catch(() => {})));

/**
 * Save a list whole or not at all. Its parts go first, under new keys, and the first value, exchanged last, names them: a crash, a
 * failure or another view in between leaves the list as it was, with every part it names. A part that did not change keeps its key.
 */
async function writeList(
  writeTabs: (key: string, expected: unknown, replacement: unknown) => Promise<boolean>,
  key: string,
  rawExpected: unknown,
  held: ReadonlyMap<string, Tab[]>,
  payload: TabsState | SavedPrivate,
  workspace: string | undefined,
): Promise<boolean> {
  const before = tabPartKeys(rawExpected, key);
  const [first = [], ...more] = partsOf(payload);
  const added: string[] = [];
  const parts = await Promise.all(more.map(async (list, i) => {
    const had = before[i];
    if (had !== undefined && same(held.get(had), list)) return had;
    const k = `${key}.shard.${uid("p")}`;
    added.push(k);
    await mini.kv.set(k, { tabs: list, groups: [], activeId: null, rev: payload.rev }, workspace);
    return k;
  }));
  const swapped = await writeTabs(key, rawExpected, parts.length ? { ...payload, tabs: first, shards: parts.length, parts } : payload);
  // A write that failed without an answer may have landed, so nothing is deleted after a throw.
  await dropParts(swapped ? before.filter((k) => !parts.includes(k)) : added, workspace);
  return swapped;
}

const LOST_PART_MS = 10 * 60_000;
/** An id of `uid` made just now may belong to a save that is still on its way. */
const madeJustNow = (id: string) => Number.parseInt(/^[a-z]+_(\w{8})/.exec(id)?.[1] ?? "0", 36) > Date.now() - LOST_PART_MS;
/** The first Browser view of a session: nothing of the last one's private tabs stays, nor parts that a crash left without a list. */
async function dropLostParts(): Promise<void> {
  const workspace = mini.context?.workspace;
  try {
    const found = await mini.kv.list(`${KV.tabs}.shard.`, workspace);
    const named = new Set(found.length ? tabPartKeys(await mini.kv.get<unknown>(KV.tabs, workspace), KV.tabs) : []);
    await dropParts([...found.filter((k) => !named.has(k) && !madeJustNow(k.slice(KV.tabs.length + 7))), ...await mini.kv.list(`${KV.private}.shard.`, workspace)], workspace);
  } catch { /* the next start tries again */ }
}
/** And who held the page of a tab that is gone (handoffClaim.ts): some at each start, so that a long past is no slow start. */
async function dropLostRecords(): Promise<void> {
  const workspace = mini.context?.workspace;
  try {
    const found = await mini.kv.list(recordKey(""), workspace);
    if (!found.length) return;
    const there = new Set((await readList(KV.tabs, "shared", workspace, true)).state.tabs.map((t) => recordKey(t.id)));
    await dropParts(found.filter((k) => !there.has(k) && !madeJustNow(k.slice(recordKey("").length))).slice(0, 500), workspace);
  } catch { /* the next start tries again */ }
}

async function saveTabs(actions: TabAction[], local: TabsState): Promise<TabsState> {
  const workspace = mini.context?.workspace;
  const writeTabs = workspaceWriter(workspace);
  let sharedCommitted: { before: TabsState } | undefined;
  for (let attempt = 0; attempt < TAB_WRITE_ATTEMPTS; attempt++) {
    if (workspace !== mini.context?.workspace) throw new Error("The tabs workspace changed.");
    const { rawShared, rawPriv, shared, priv, parts } = await readSavedTabs(true, true);
    // A private conflict replays against the pre-write public state. A mixed batch's public changes commit only once.
    const base = combineTabs(sharedCommitted ? sharedCommitted.before : shared, priv, local);
    const next = actions.reduce(tabsReducer, base);
    const split = splitPrivate(next);
    const rev = Math.max(base.rev + 1, next.rev);
    let savedShared = shared;
    if (!sharedCommitted) {
      const { tabs: publicTabs, groups, sets } = split.shared;
      const storedActive = shared.activeId;
      const selected = next.activeId !== base.activeId || actions.some((a) => a.type === "activate" && a.id === next.activeId);
      const splitActive = selected && split.shared.activeId ? findTab(publicTabs, split.shared.activeId) : undefined;
      const storedMatch = storedActive ? findTab(publicTabs, storedActive) : undefined;
      let activeId: string | null = (splitActive && !splitActive.snoozedUntil ? splitActive.id : null)
        ?? (storedMatch && !storedMatch.snoozedUntil ? storedMatch.id : null);
      if (activeId === null) {
        // Single-pass MRU scan (avoids allocating and sorting a 5,000-element array on save).
        let best: Tab | null = null;
        for (const t of publicTabs) {
          if (!t.snoozedUntil && (!best || t.lastActive > best.lastActive)) best = t;
        }
        activeId = best?.id ?? null;
      }
      if (!same(publicTabs, shared.tabs) || !same(groups, shared.groups) || !same(sets, shared.sets) || activeId !== storedActive) {
        savedShared = { tabs: publicTabs, groups, activeId, rev, ...(sets ? { sets } : {}) };
        if (!await writeList(writeTabs, KV.tabs, rawShared, parts, savedShared, workspace)) continue;
      }
      sharedCommitted = { before: shared };
    }
    let savedPrivate: SavedPrivate = priv;
    if (!same(split.priv, priv.tabs)) {
      savedPrivate = { tabs: split.priv, rev };
      if (!await writeList(writeTabs, KV.private, rawPriv, parts, savedPrivate, workspace)) continue;
    }
    return combineTabs(savedShared, savedPrivate, next);
  }
  throw new Error("The tab list kept changing while saving.");
}

let queue: Promise<unknown> = Promise.resolve();
const enqueue = <T>(fn: () => Promise<T>): Promise<T> => {
  const p = queue.then(fn, fn);
  queue = p.catch(() => {});
  return p;
};
let historyQueue: Promise<unknown> = Promise.resolve();
const enqueueHistory = <T>(fn: () => Promise<T>): Promise<T> => {
  const p = historyQueue.then(fn, fn);
  historyQueue = p.catch(() => {});
  return p;
};

const pendingTabs: TabAction[][] = [];
let settledTabs = emptyTabs();

/**
 * `next` with every row that says what it said before as the very object this view already holds. A read of the store makes all of
 * them anew, and to the tab strip, the sidebar and the address bar a new object is a changed tab.
 */
function keepSame<T extends { id: string }>(was: readonly T[], next: T[]): T[] {
  const had = new Map(was.map((x) => [x.id, x]));
  return next.map((x) => { const old = had.get(x.id); return old && same(old, x) ? old : x; });
}

function publishTabs(base: TabsState) {
  settledTabs = base;
  const next = pendingTabs.reduce((state, actions) => actions.reduce(tabsReducer, state), base);
  const cur = tabs.peek();
  const sameTabs = same(next.tabs, cur.tabs), sameGroups = same(next.groups, cur.groups);
  if (next.activeId !== cur.activeId || !sameTabs || !sameGroups || !same(next.sets, cur.sets)) {
    tabs.value = { ...next, rev: Math.max(next.rev, cur.rev), tabs: sameTabs ? cur.tabs : keepSame(cur.tabs, next.tabs), groups: sameGroups ? cur.groups : keepSame(cur.groups, next.groups) };
  }
}

/** Debounce for batches of only cosmetic tab changes (see core/saveBatch.ts); a quit or hidden page flushes them. */
export const TAB_SAVE_DEBOUNCE_MS = 500;
const TAB_SAVE_MAX_WAIT_MS = 2000;

/** Changes nothing else depends on being stored at once: a late title, which tab is in front, a last-used time. */
const cosmetic = (a: TabAction) =>
  a.type === "activate" || a.type === "touch" || (a.type === "update" && Object.keys(a.patch).every((k) => k === "title"));

/** How many of `pendingTabs`' first groups a save has already failed for. They stay in this view's list and go with the next save. */
let unsaved = 0, unsavedIn: string | undefined;
/** Past this many changes storage is not coming back by itself; the oldest are not kept for ever. */
const UNSAVED_MAX = 2000;

/** Since when tab changes wait for storage, and whether the person was told: a short hiccup says nothing, a full disk does. */
let waitingSince = 0, waitingSaid = false;
const SAY_UNSAVED_MS = 20_000;
/** What SQLite and the systems say of a full disk (ui/shell/src/pages/common/fixPlanners.ts). */
const DISK_FULL = /no space left on device|not enough space on the disk|database or disk is full/i;
function sayUnsaved(e: unknown): void {
  const now = Date.now();
  waitingSince ||= now;
  if (waitingSaid || now - waitingSince < SAY_UNSAVED_MS) return;
  waitingSaid = true;
  const full = DISK_FULL.test(e instanceof Error ? e.message : "");
  quietToast(full ? "This computer’s disk is full, so your latest tab changes aren’t saved. Free some space, and keep Mini open until then." : "Your latest tab changes aren’t saved yet. Keep Mini open. Browser goes on trying.", undefined, 12_000);
}
function saidSaved(): void {
  if (waitingSaid) quietToast("Your tabs are saved again.");
  waitingSince = 0;
  waitingSaid = false;
}

/** The host looked at the change and said no (too large, another workspace): the same change would be refused again. */
const refused = (e: unknown) => !!e && typeof e === "object" && "code" in e && e.code === "invalid_input";

/** A save whose answer was lost may have landed, so what is sent again must come out the same when it is applied twice. */
function repeatable(actions: TabAction[]): TabAction[] {
  if (!actions.some((a) => a.type === "createGroup" || a.type === "toggleGroup")) return actions;
  return actions.map((a): TabAction => {
    if (a.type === "createGroup") return { ...a, ifMissing: true };
    const now = a.type === "toggleGroup" ? tabs.peek().groups.find((g) => g.id === a.id) : undefined;
    return a.type === "toggleGroup" && now ? { ...a, to: now.collapsed } : a;
  });
}

/** Store what earlier saves could not, then `more` groups. A failure that may pass keeps them all for the next save. */
async function settleTabs(more: number): Promise<TabsState> {
  const workspace = mini.context?.workspace;
  if (unsaved && unsavedIn !== workspace) { pendingTabs.splice(0, unsaved); unsaved = 0; waitingSince = 0; waitingSaid = false; }
  const count = unsaved + more;
  const actions = pendingTabs.slice(0, count).flat();
  const base = settledTabs;
  let next: TabsState;
  try {
    next = await saveTabs(actions, base);
    saidSaved();
  } catch (e) {
    console.warn("tabs not saved", e);
    next = actions.reduce(tabsReducer, base);
    if (!refused(e) && workspace === mini.context?.workspace && actions.length <= UNSAVED_MAX) {
      // Forgetting them here would close a tab the person just opened, or bring back one they closed, at the next refresh.
      for (let i = 0; i < count; i++) pendingTabs[i] = repeatable(pendingTabs[i] ?? []);
      unsaved = count;
      unsavedIn = workspace;
      sayUnsaved(e);
      return next;
    }
    waitingSince = 0;
    waitingSaid = false;
  }
  unsaved = 0;
  pendingTabs.splice(0, count);
  publishTabs(next);
  return next;
}

// One read and compare-and-swap write per batch, not per dispatch: dispatches join the batch until its save starts.
const tabSaves = saveBatcher<TabAction, TabsState>({
  run: (groups) => settleTabs(groups.length),
  urgent: (a) => !cosmetic(a),
  enqueue: (job) => { void enqueue(job); },
  debounceMs: TAB_SAVE_DEBOUNCE_MS,
  maxWaitMs: TAB_SAVE_MAX_WAIT_MS,
});

/**
 * Apply tab actions on top of the latest stored state, then store the result. The returned promise settles once it
 * is stored. A dispatch of only cosmetic actions that nobody waits on is stored within `TAB_SAVE_DEBOUNCE_MS`, with
 * whatever else is dispatched meanwhile; awaiting it (or `.then`) stores it at once.
 */
export function dispatch(...given: TabAction[]): Promise<TabsState> {
  const local = tabs.peek();
  const { newTabsInGroup, newTabsOnTop } = settings.peek();
  // The group wins: an open placed in the current group names a place, so "at the top" leaves it alone.
  const actions = topOpens(groupOpens(given, newTabsInGroup, local), newTabsOnTop);
  if (!pendingTabs.length) settledTabs = local;
  pendingTabs.push(actions);
  // Queue before publishing: a signal effect can synchronously dispatch another action (it joins this batch).
  const saved = tabSaves.add(actions);
  tabs.value = actions.reduce(tabsReducer, local);
  return saved;
}

/** Store tab changes still waiting for their debounce, or for storage to answer again. Called on pagehide, a hidden page and beforeunload. */
export function flushTabs(): Promise<void> {
  if (unsaved && !tabSaves.waiting()) return enqueue(async () => { if (unsaved) await settleTabs(0); });
  return tabSaves.flush();
}

/** Read one public tab's persisted state without replacing the live session or reading private tabs. */
export async function readSavedPublicTab(id: string): Promise<Tab | undefined> {
  const { shared } = await readSavedTabs(false, true);
  return findTab(shared.tabs, id);
}

/** Re-read tabs written by other views, and store what could not be stored before. A failed read leaves the open session intact for retry. */
export async function refreshTabs() {
  await enqueue(async () => {
    const { shared, priv } = await readSavedTabs(true, true);
    publishTabs(combineTabs(shared, priv, pendingTabs.length ? settledTabs : tabs.peek()));
    if (unsaved) await settleTabs(0);
  });
}

// ---------------------------------------------------------------- history

type PendingVisit = { url: string; title?: string; at: number; by: "you" | "agent"; run?: string; runName?: string; profile?: string };
type PendingTitle = { url: string; title: string; scope: string };
const visitOwner = (tab: Tab) => tab.agent
  ? { by: "agent" as const, run: tab.run?.id, runName: tab.run?.name }
  : { by: "you" as const, profile: tab.profile };
/** Visits not yet written to the Browser's own list. They are written at once: a quit or a stopped host a second later must not lose them. */
let unsavedVisits: PendingVisit[] = [];
let visitSaveQueued = false;
const HOST_HISTORY_LIMIT = 400;
/** Visits and title patches waiting for the debounced flush, which patches titles and tells the host (with the final title). */
let pendingVisits: PendingVisit[] = [];
let pendingTitles: PendingTitle[] = [];
let flushTimer: ReturnType<typeof setTimeout> | null = null;

// A delayed save must never replay the previous workspace's URLs or titles into the new one.
let pendingWorkspace: string | undefined;
function historyWorkspace() {
  const workspace = mini.context?.workspace;
  if (workspace !== pendingWorkspace) {
    pendingWorkspace = workspace;
    unsavedVisits = [];
    pendingVisits = [];
    pendingTitles = [];
    flushDelay = FLUSH_MS;
    if (flushTimer) clearTimeout(flushTimer);
    flushTimer = null;
  }
  return workspace;
}

/** Record a visit. Private tabs are dropped here and nowhere else gets to see them (not the Browser's list, not the host's). */
export function noteVisit(tab: Tab, url: string, title?: string) {
  if (tab.private || tab.peek) return;
  // A page of a set that loaded by itself was not visited by the person yet (pageSets.ts notes it once they look).
  if (unseen.peek().has(tab.id)) return;
  historyWorkspace();
  const v: PendingVisit = { url, title: title && historyTitle(title), at: Date.now(), ...visitOwner(tab) };
  unsavedVisits.push(v); pendingVisits.push(v);
  noteTrailVisit(tab, tabs.peek().tabs, url, v.at);
  // One immediate save per burst. Otherwise a failed batch retries once per visit before backoff starts.
  if (!visitSaveQueued) {
    visitSaveQueued = true;
    queueMicrotask(() => { if (visitSaveQueued) saveVisits().catch((e) => console.warn("history not saved", e)); });
  }
  schedule();
}
export function noteTitle(tab: Tab, url: string, title: string) {
  if (tab.private || tab.peek || !title) return;
  historyWorkspace();
  // Include an early title in the visit's first write. Keep the patch in case the write is already in flight.
  const last = unsavedVisits.at(-1);
  const patch = { url, title: historyTitle(title), scope: historyScope(visitOwner(tab)) };
  if (last?.url === url && historyScope(last) === patch.scope) last.title = patch.title;
  pendingTitles.push(patch);
  schedule();
}
/** The wait before a history flush: short normally, doubling (up to the cap) while storage keeps failing, back to short after a write lands. */
const FLUSH_MS = 1200;
const MAX_FLUSH_MS = 30_000;
let flushDelay = FLUSH_MS;
function schedule() { if (!flushTimer) flushTimer = setTimeout(() => { flushTimer = null; flushHistoryQuietly(); }, flushDelay); }
/** For callers nobody awaits: a failed flush is logged, not an unhandled rejection. */
function flushHistoryQuietly() { flushHistory().catch((e) => console.warn("history not saved", e)); }

/** The most visits or title patches kept for a retry while storage keeps failing. */
const MAX_RETRY = 500;

/** Bound the retry queue and try again on the next flush. */
function requeue<T>(items: T[]): T[] {
  schedule();
  flushDelay = Math.min(flushDelay * 2, MAX_FLUSH_MS);
  return items.slice(-MAX_RETRY);
}

/** A stored value is never trusted to have the shape this code wrote: anything else reads as empty. */
function readHistory(raw: unknown): HistoryEntry[] {
  if (!Array.isArray(raw)) return [];
  return raw.filter((h): h is HistoryEntry => !!h && typeof h === "object" && typeof h.url === "string" && typeof h.title === "string" && typeof h.visitedAt === "number" && (h.by === "you" || h.by === "agent"));
}

function readBookmarks(raw: unknown): BookmarksState {
  if (!raw || typeof raw !== "object") return emptyBookmarks();
  const { folders, items } = raw as Partial<Record<keyof BookmarksState, unknown>>;
  const isObject = (x: unknown): x is Record<string, unknown> => !!x && typeof x === "object";
  return {
    folders: Array.isArray(folders) ? folders.filter((f): f is BookmarksState["folders"][number] => isObject(f) && typeof f.id === "string" && typeof f.name === "string") : [],
    items: Array.isArray(items) ? items.filter((b): b is BookmarksState["items"][number] => isObject(b) && typeof b.id === "string" && typeof b.url === "string" && typeof b.title === "string" && typeof b.addedAt === "number" && (b.folder === null || typeof b.folder === "string")) : [],
  };
}

/** A list may be displayable after filtering, but it is not safe to replace unless every saved row was readable. */
function readCompleteBookmarks(raw: unknown): BookmarksState | undefined {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return;
  const { folders, items } = raw as Partial<Record<keyof BookmarksState, unknown>>;
  if (!Array.isArray(folders) || !Array.isArray(items)) return;
  const next = readBookmarks(raw);
  if (next.folders.length !== folders.length || next.items.length !== items.length) return;
  return next;
}

/**
 * Change the stored history as it is now. Another window may note a visit or delete some between the read and the write: then `fn` is
 * asked again about the list as it is, so no visit is lost and none that was deleted comes back. The same list means nothing to write.
 */
async function changeHistory(workspace: string | undefined, fn: (list: HistoryEntry[]) => HistoryEntry[]): Promise<{ was: HistoryEntry[]; next: HistoryEntry[] }> {
  for (let attempt = 0; attempt < TAB_WRITE_ATTEMPTS; attempt++) {
    requireHistoryWorkspace(workspace);
    const raw = await mini.kv.get<unknown>(KV.history, workspace);
    requireHistoryWorkspace(workspace);
    const was = readHistory(raw), next = fn(was);
    if (next !== was) {
      const swapped = await mini.kv.compareExchange?.(KV.history, raw, next, workspace);
      if (swapped === false) continue;
      if (swapped === undefined) await mini.kv.set(KV.history, next, workspace);
      requireHistoryWorkspace(workspace);
    }
    return { was, next };
  }
  throw new Error("The history kept changing while saving.");
}

function saveVisits(): Promise<void> {
  visitSaveQueued = false;
  if (!unsavedVisits.length) return Promise.resolve();
  return enqueueHistory(async () => {
    const workspace = historyWorkspace();
    // Keep in-flight visits visible to clearHistory. Failed writes must never resurrect a deleted visit.
    if (!unsavedVisits.length) return;
    const visits = new Set(unsavedVisits);
    let list: HistoryEntry[];
    try {
      ({ next: list } = await changeHistory(workspace, (was) => historyWindow([...visits].reduce((l, v) => recordVisit(l, v, v), was))));
    } catch (e) {
      if (workspace === historyWorkspace()) {
        console.warn("history not saved", e);
        unsavedVisits = requeue(unsavedVisits);
      }
      return;
    }
    if (workspace !== historyWorkspace()) return;
    unsavedVisits = unsavedVisits.filter((v) => !visits.has(v));
    flushDelay = FLUSH_MS;
    history.value = list;
  });
}

export async function flushHistory(): Promise<void> {
  const workspace = historyWorkspace();
  await saveVisits();
  if (workspace !== historyWorkspace()) return;
  if (!pendingVisits.length && !pendingTitles.length) return;
  const visits = pendingVisits, titles = pendingTitles;
  pendingVisits = []; pendingTitles = [];
  await enqueueHistory(async () => {
    if (workspace !== historyWorkspace()) return;
    if (titles.length) {
      // Use the same case-sensitive history key as updateTitle when combining several queued title updates.
      const latest = new Map(titles.map(t => [t.scope + historyUrlKey(t.url), t]));
      try {
        const { was, next } = await changeHistory(workspace, (list) => {
          const named = [...latest.values()].reduce((l, t) => updateTitle(l, t.url, t.title, t.scope), list);
          return named === list ? list : historyWindow(named);
        });
        if (next !== was) flushDelay = FLUSH_MS;
        history.value = next;
      } catch (e) {
        if (workspace !== historyWorkspace()) return;
        console.warn("history not saved", e);
        pendingTitles = requeue([...titles, ...pendingTitles]);
      }
    }
    await mirrorToHost(visits, titles);
  });
}

/** Tell the host about each visit, so its history (sealed, with who opened it) is complete. Failures are not the Browser's problem. */
async function mirrorToHost(visits: PendingVisit[], titles: PendingTitle[]) {
  if (!visits.length) return;
  const workspace = mini.context?.workspace;
  const scope = hostHistoryReadScope(mini.context);
  const latestTitle = new Map(titles.map((t) => [t.scope + t.url, t.title] as const));
  const posted: HistoryEntry[] = [];
  for (const v of visits) {
    try {
      const said = latestTitle.size ? latestTitle.get(historyScope(v) + v.url) ?? v.title : v.title;
      // History shows the host's row for this visit, so a page with no title yet keeps its last good name there too.
      const title = ownTitle(said, v.url) || lastTitle(history.peek(), v.url, v) || said;
      const r = await mini.request<{ recorded?: boolean; entry?: HostHistoryRow }>("POST", "/api/v1/history", toHostBody({ ...v, title }, settings.peek().labsWorkspaceHistory ? workspace : undefined));
      if (workspace !== mini.context?.workspace) return;
      if (r?.recorded && r.entry) posted.push(fromHost(r.entry));
    } catch { return; /* no host, locked, or an older host: the Browser's own list still has it */ }
  }
  if (posted.length && scope === hostHistoryReadScope(mini.context)) {
    clearOtherHostHistoryScope(scope);
    hostHistory.value = mergeByTime(hostHistory.value, posted).slice(-HOST_HISTORY_LIMIT);
  }
}

// Leaving (quit, reload, view closed) or going to the background: store what still waits, tabs first.
if (typeof window !== "undefined") {
  window.addEventListener("pagehide", () => { void flushTabs(); flushHistoryQuietly(); });
  window.addEventListener("beforeunload", () => { void flushTabs(); });
  document.addEventListener("visibilitychange", () => { if (document.visibilityState === "hidden") void flushTabs(); });
}

/** One read for a burst of writes: every visit in any window is one. */
const FOLLOW_HISTORY_MS = 400;
let followTimer: ReturnType<typeof setTimeout> | undefined;
/** The stored list changed, here or elsewhere: the address bar and History of this window go by it too, also after pages were deleted. */
function followHistory() {
  if (followTimer === undefined) followTimer = setTimeout(() => {
    followTimer = undefined;
    const workspace = historyWorkspace();
    void enqueueHistory(async () => {
      const list = readHistory(await mini.kv.get<unknown>(KV.history, workspace));
      if (workspace !== mini.context?.workspace) return;
      const shorter = list.length < history.peek().length;
      // Mostly this view's own write, which it shows already: nothing is drawn again for it.
      if (!same(list, history.peek())) history.value = list;
      // Deleted in another window or in Settings: the host's rows that this window still holds went too.
      if (shorter && hostHistory.peek().length) await loadHostHistory();
    }).catch(() => { /* the next change reads again */ });
  }, FOLLOW_HISTORY_MS);
}

export async function loadHistory() {
  const workspace = historyWorkspace();
  await enqueueHistory(async () => {
    if (workspace !== mini.context?.workspace) return;
    const rows = await mini.kv.get<unknown>(KV.history, workspace);
    if (workspace === mini.context?.workspace) history.value = readHistory(rows);
  });
  if (workspace === mini.context?.workspace) await loadHostHistory();
}

let hostHistoryRead = 0;
// This module is imported before the SDK handshake. Only a normal read or visit receipt establishes cache ownership.
let hostHistoryOwner: string | undefined;
export const hostHistoryStatus = signal<{ scope: string; kind: "loading" | "unavailable" }>();

function clearOtherHostHistoryScope(scope: string) {
  const previous = hostHistoryOwner;
  hostHistoryOwner = scope;
  if (previous !== undefined && previous !== scope) hostHistory.value = [];
}

function hostHistoryRefused(error: unknown): boolean {
  if (!(error instanceof MiniApiError)) return false;
  const detail = error.detail as { reason?: unknown } | null | undefined;
  return error.status === 401 || error.status === 403 || (error.code === "conflict" && detail?.reason === "sealed_locked") ||
    ["unauthenticated", "forbidden", "capability_not_declared", "capability_not_granted", "denied_by_rule", "request_denied"].includes(error.code);
}

/** The host's newest visits. A temporary failure can keep only the current scope's last confirmed rows. */
export async function loadHostHistory() {
  const scope = hostHistoryReadScope(mini.context);
  const read = ++hostHistoryRead;
  const pending = { scope, kind: "loading" as const };
  hostHistoryStatus.value = pending;
  clearOtherHostHistoryScope(scope);
  const current = () => read === hostHistoryRead && scope === hostHistoryReadScope(mini.context);
  try {
    // The existing Host history view stays Host-wide; skip same-path Relay sharing when this frame needs a fresh read.
    const reply = await mini.request<unknown>("GET", `/api/v1/history?limit=${HOST_HISTORY_LIMIT}`, undefined, { cache: "no-store" });
    if (!current()) return;
    const rows = hostHistoryRows(reply);
    if (!rows) { hostHistoryStatus.value = { scope, kind: "unavailable" }; return; }
    hostHistory.value = rows.map(fromHost).sort((a, b) => a.visitedAt - b.visitedAt).slice(-HOST_HISTORY_LIMIT);
  } catch (error) {
    if (current()) {
      if (hostHistoryRefused(error)) hostHistory.value = [];
      hostHistoryStatus.value = { scope, kind: "unavailable" };
    }
  } finally {
    if (hostHistoryStatus.peek() === pending) hostHistoryStatus.value = undefined;
  }
}

function requireHistoryWorkspace(workspace: string | undefined) {
  if (mini.context?.workspace !== workspace) throw new Error("The History workspace changed.");
}

/**
 * Delete browsing data from the Browser: with no `pred`, everything here and on the host (the same as Settings, Privacy and
 * data, Delete Browsing Data); with one, the matching entries of the Browser's own list and the host's rows with those ids. The
 * notes of which pages belong to a project (projectTrail.ts) and the closed tabs that can be reopened lose the same pages.
 */
export function clearHistory(pred?: (h: HistoryEntry) => boolean) {
  const workspace = historyWorkspace();
  // Visits still waiting locally must not be sent to the host after the deletion.
  const keep = ({ at, title, ...visit }: PendingVisit) =>
    !!pred && !pred({ ...visit, title: title ?? "", visitedAt: at });
  unsavedVisits = unsavedVisits.filter(keep);
  pendingVisits = pendingVisits.filter(keep);
  if (!pred) pendingTitles = [];
  return enqueueHistory(async () => {
    const { was: cur, next } = await changeHistory(workspace, (list) => (pred ? list.filter((h) => !pred(h)) : []));
    history.value = next;
    // A page with no visit left is not offered again as a closed tab either, whenever that tab was closed.
    const page = (h: { url: string; profile?: string }) => `${h.profile ?? ""}\u0000${historyUrlKey(h.url)}`;
    const both = pred ? [...cur, ...hostHistory.peek()].filter((h) => h.by === "you") : [];
    const still = new Set(both.filter((h) => !pred?.(h)).map(page));
    const goes = new Set(both.map(page).filter((k) => !still.has(k)));
    await forgetClosed((r) => !pred || goes.has(page(r)) || pred({ url: r.url, title: r.title, visitedAt: r.closedAt, ...(r.profile ? { profile: r.profile } : {}) } as HistoryEntry));
    if (!pred) {
      const forgotten = await forgetTrails().then(() => true, () => false);
      try {
        await mini.request("POST", "/api/v1/data/clear-browsing", {});
        requireHistoryWorkspace(workspace);
        hostHistoryRead++;
        hostHistory.value = [];
        return forgotten;
      } catch { return false; }
    }
    let ok = true;
    let older: HistoryEntry[] = [];
    try { older = await olderHostVisits(cur.filter(pred), next); } catch { ok = false; }
    requireHistoryWorkspace(workspace);
    const gone = [...hostHistory.value.filter((h) => !!h.id && pred(h)), ...older];
    const deletedIds = new Set<string>();
    for (let i = 0; i < gone.length; i += 8) {
      const chunk = gone.slice(i, i + 8);
      const results = await Promise.all(chunk.map(async (g) => {
        const id = g.id;
        if (!id) return null;
        try {
          await mini.request("DELETE", `/api/v1/history?id=${encodeURIComponent(id)}`);
          return id;
        } catch {
          return null;
        }
      }));
      requireHistoryWorkspace(workspace);
      for (const id of results) {
        if (id) deletedIds.add(id);
        else ok = false;
      }
      if (!ok) break;
    }
    if (deletedIds.size) {
      hostHistoryRead++;
      hostHistory.value = hostHistory.value.filter((h) => !h.id || !deletedIds.has(h.id));
    }
    const left = hostHistory.peek();
    const forgotten = await forgetTrailVisits([...cur.filter(pred), ...gone], next, left).then(() => true, () => false);
    return ok && forgotten;
  });
}

/** The most visits the host gives in one answer. */
const HOST_PART = 1000;
/**
 * This view holds only the host's newest visits. Pages further back are listed from the Browser's own list, so for the ones that go
 * from it the host is asked for its rows of them, or it would keep what the person removed. `left` are the visits that stay.
 */
async function olderHostVisits(removed: readonly HistoryEntry[], left: readonly HistoryEntry[]): Promise<HistoryEntry[]> {
  const held = hostHistory.peek();
  if (held.length < HOST_HISTORY_LIMIT) return [];
  const shown = sameVisitNear(held);
  const older = removed.filter((h) => !shown(h));
  if (!older.length) return [];
  const times = older.map((h) => h.visitedAt);
  const from = times.reduce((a, b) => Math.min(a, b)) - SAME_VISIT_MS, to = times.reduce((a, b) => Math.max(a, b)) + SAME_VISIT_MS;
  const rows: HostHistoryRow[] = [];
  for (let before = to; ; ) {
    const part = hostHistoryRows(await mini.request<unknown>("GET", `/api/v1/history?since=${from}&before=${before}&limit=${HOST_PART}`, undefined, { cache: "no-store" }));
    if (!part) throw new Error("Couldn’t read the older visits.");
    rows.push(...part);
    const oldest = part.at(-1)?.visitedAt;
    if (part.length < HOST_PART || oldest === undefined) break;
    // Again from the last millisecond, which may hold more than fitted; the ones read twice are one visit by their id.
    before = oldest + 1 < before ? oldest + 1 : oldest;
  }
  const ids = new Set(held.map((h) => h.id)), goes = sameVisitNear(older);
  // One of the Browser's own entries can stand for several visits; those of an entry that stays are kept.
  const stays = new Set(left.map((h) => `${h.visitedAt}\u0000${h.url}`));
  return [...new Map(rows.map((r) => [r.id, r])).values()].map(fromHost).filter((h) => !ids.has(h.id) && (!h.workspace || h.workspace === mini.context?.workspace) && goes(h) && !stays.has(`${h.visitedAt}\u0000${h.url}`));
}

export interface RangeClear {
  /** The host confirmed the deletion. */
  ok: boolean;
  /** The entries taken from the Browser's own list (what Undo can put back). */
  removed: HistoryEntry[];
  /** Rows the host deleted from its sealed history (null: it did not say). Those cannot come back. */
  host: number | null;
  /** What went from the projects' notes with it (projectTrail.ts), for the same Undo. */
  trail?: TrailTaken;
  /** Puts back the closed tabs that went with it (forgetClosed.ts), for the same Undo. */
  closed?: ClosedBack;
}

/**
 * BRW-18: delete every visit at or after `since` (the last hour, today), from the Browser's own list and, through Delete
 * Browsing Data with `since`, from the host's history and the Browser's list in every workspace. Visits still waiting to be
 * saved or mirrored in that range go too.
 */
export function clearHistorySince(since: number): Promise<RangeClear> {
  const workspace = historyWorkspace();
  const keep = (v: PendingVisit) => v.at < since;
  unsavedVisits = unsavedVisits.filter(keep);
  pendingVisits = pendingVisits.filter(keep);
  return enqueueHistory(async () => {
    const before = (list: HistoryEntry[]) => (list.some((h) => h.visitedAt >= since) ? list.filter((h) => h.visitedAt < since) : list);
    const { was, next } = await changeHistory(workspace, before);
    const removed = was.filter((h) => h.visitedAt >= since);
    history.value = next;
    let trail: TrailTaken | undefined;
    try { trail = await forgetTrailSince(since); } catch { /* said with the answer below */ }
    const closed = await forgetClosed((r) => r.closedAt >= since);
    try {
      const r = await mini.request<{ host?: unknown }>("POST", "/api/v1/data/clear-browsing", { since });
      requireHistoryWorkspace(workspace);
      hostHistoryRead++;
      hostHistory.value = hostHistory.value.filter((h) => h.visitedAt < since);
      return { ok: !!trail, removed, host: typeof r?.host === "number" ? r.host : null, closed, ...(trail?.size ? { trail } : {}) };
    } catch { return { ok: false, removed, host: null }; }
  });
}

/**
 * Labs, History by workspace: delete this workspace's visits, all of them or those from `since` on. The host does it, for its own rows
 * and this workspace's list together, so nothing goes when it can't; a Mini that does not know how refuses and deletes nothing.
 * `left`: visits in that time that Mini noted no workspace for are still kept.
 */
export function clearWorkspaceHistory(since?: number): Promise<RangeClear & { left: boolean }> {
  const workspace = historyWorkspace(), from = since ?? Number.NEGATIVE_INFINITY;
  const keep = (v: PendingVisit) => v.at < from;
  unsavedVisits = unsavedVisits.filter(keep);
  pendingVisits = pendingVisits.filter(keep);
  if (since === undefined) pendingTitles = [];
  return enqueueHistory(async () => {
    requireHistoryWorkspace(workspace);
    if (!workspace) return { ok: false, removed: [], host: null, left: false };
    const removed = readHistory(await mini.kv.get<unknown>(KV.history, workspace)).filter((h) => h.visitedAt >= from);
    requireHistoryWorkspace(workspace);
    let reply: { host?: unknown; left?: unknown };
    try {
      const q = new URLSearchParams({ workspace, ...(since === undefined ? {} : { since: String(Math.floor(since)) }) });
      reply = await mini.request<{ host?: unknown; left?: unknown }>("DELETE", `/api/v1/history?${q}`);
    } catch { return { ok: false, removed: [], host: null, left: false }; }
    requireHistoryWorkspace(workspace);
    // The host rewrote the list. What it had to leave (the Browser was being updated just then) goes here.
    const { next } = await changeHistory(workspace, (list) => (list.some((h) => h.visitedAt >= from) ? list.filter((h) => h.visitedAt < from) : list));
    history.value = next;
    const exact = (h: HistoryEntry) => `${h.visitedAt}\u0000${h.url}\u0000${h.by}\u0000${h.profile ?? ""}`;
    const mine = new Set(removed.map(exact));
    hostHistoryRead++;
    hostHistory.value = hostHistory.value.filter((h) => h.visitedAt < from || (h.workspace ? h.workspace !== workspace : !mine.has(exact(h))));
    let trail: TrailTaken | undefined;
    try { if (since === undefined) await forgetTrails(); else trail = await forgetTrailSince(since); }
    catch { return { ok: false, removed, host: null, left: false }; }
    const closed = await forgetClosed((r) => r.closedAt >= from);
    return { ok: true, removed, host: typeof reply?.host === "number" ? reply.host : null, left: typeof reply?.left === "number" && reply.left > 0, closed, ...(trail?.size ? { trail } : {}) };
  });
}

/** Undo of a range deletion that touched only the Browser's own list: those entries go back where they were. */
export function restoreHistory(back: HistoryEntry[], workspace = mini.context?.workspace, trail?: TrailTaken, closed?: ClosedBack): Promise<void> {
  return enqueueHistory(async () => {
    const { next } = await changeHistory(workspace, (list) => historyWindow(restoreEntries(list, back)));
    history.value = next;
    if (trail) await restoreTrail(trail).catch(() => { /* the visits are back; which project they were in is not worth an error */ });
    // The closed tabs are kept for the workspace on screen, as they were when they went.
    if (closed && mini.context?.workspace === workspace) await closed().catch(() => { /* the visits are back, and open the same pages */ });
  });
}

// ---------------------------------------------------------------- bookmarks

export const bookmarksRead = signal<{ workspace: string | undefined; kind: "loading" | "unavailable" }>();

/**
 * Show the list that was read or saved. Saving one bookmark reads all of them and hears of its own write right after, so only what
 * differs is new: Bookmarks draws its rows, and the address bar looks at every address, once more for each object it has not seen.
 */
function showBookmarks(next: BookmarksState): BookmarksState {
  const cur = bookmarks.peek(), items = same(next.items, cur.items), folders = same(next.folders, cur.folders);
  if (items && folders) return cur;
  bookmarks.value = { items: items ? cur.items : keepSame(cur.items, next.items), folders: folders ? cur.folders : keepSame(cur.folders, next.folders) };
  return bookmarks.peek();
}

export function loadBookmarks() {
  const workspace = mini.context?.workspace;
  const pending = { workspace, kind: "loading" as const };
  bookmarksRead.value = pending;
  return enqueue(async () => {
    try {
      if (mini.context?.workspace !== workspace) return;
      const raw = await mini.kv.get<unknown>(KV.bookmarks, workspace);
      if (mini.context?.workspace !== workspace) return;
      const saved = raw === undefined ? emptyBookmarks() : readCompleteBookmarks(raw);
      if (!saved) throw new Error("Couldn’t read the complete saved bookmarks list.");
      showBookmarks(saved);
    } catch (error) {
      if (bookmarksRead.peek() === pending && mini.context?.workspace === workspace) bookmarksRead.value = { workspace, kind: "unavailable" };
      throw error;
    } finally {
      if (bookmarksRead.peek() === pending) bookmarksRead.value = undefined;
    }
  });
}

/** Read back a bookmark change without normalizing a partial reply into an empty list. */
export function reconcileBookmarks(workspace: string | undefined, isCurrent: () => boolean): Promise<BookmarksState | undefined> {
  const current = () => isCurrent() && mini.context?.workspace === workspace;
  const record = (value: unknown): value is Record<string, unknown> => value !== null && typeof value === "object" && !Array.isArray(value);
  return enqueue(async () => {
    if (!current()) return;
    // A fresh one-key read: getMany omits missing keys and keeps explicit null, unlike kv.get.
    const reply = await mini.cap<unknown>("storage.kv", "getMany", {
      keys: [KV.bookmarks], ...(workspace === undefined ? {} : { expectedWorkspace: workspace }),
    });
    if (!current() || !record(reply) || !record(reply.values) || Object.keys(reply.values).some(key => key !== KV.bookmarks)) return;
    let next = emptyBookmarks();
    if (Object.hasOwn(reply.values, KV.bookmarks)) {
      const complete = readCompleteBookmarks(reply.values[KV.bookmarks]);
      if (!complete || complete.items.some(bookmark => !Number.isFinite(bookmark.addedAt) ||
          (bookmark.private !== undefined && bookmark.private !== true))) return;
      next = complete;
    }
    return showBookmarks(next);
  });
}

export function mutateBookmarks(fn: (s: BookmarksState) => BookmarksState) {
  const workspace = mini.context?.workspace;
  const requireWorkspace = () => {
    if (workspace !== mini.context?.workspace) throw new Error("The bookmarks workspace changed.");
  };
  return enqueue(async () => {
    const write = workspaceWriter(workspace);
    for (let attempt = 0; attempt < TAB_WRITE_ATTEMPTS; attempt++) {
      requireWorkspace();
      const stored = await mini.kv.get<BookmarksState>(KV.bookmarks, workspace);
      requireWorkspace();
      const cur = stored === undefined ? emptyBookmarks() : readCompleteBookmarks(stored);
      if (!cur) throw new Error("Couldn’t read the complete saved bookmarks list.");
      const next = fn(cur);
      if (next !== cur && !await write(KV.bookmarks, stored, next)) continue;
      requireWorkspace();
      return showBookmarks(next);
    }
    throw new Error("Bookmarks kept changing while saving.");
  });
}
export const bm = { add: addBookmark, remove: removeBookmark, restore: restoreBookmark, addFolder, removeFolder, restoreFolder, move: moveBookmark, rename: renameBookmark, edit: editBookmark, renameFolder };

// ---------------------------------------------------------------- boot

let settingsWired = false;

/** Safe to run again after a failed attempt: the settings listener is added once and tabs are only read, never rewritten. */
export async function boot(opts: { wipePrivate: boolean; /** The tab a pane that starts again had in it (paneFront.ts). */ front?: string | null }) {
  const init = await miniReady();
  applySettings(init.settings);
  if (standalone) {
    const stored = await mini.kv.get<Partial<Settings>>(KV.settings);
    if (stored) applySettings({ ...stored });
  }
  if (!settingsWired) {
    settingsWired = true;
    mini.on("settings", (s: Record<string, unknown>) => { applySettings(s); });
    mini.on("storage.changed", (event) => {
      if (event.appId !== mini.app?.id || event.workspace !== mini.context?.workspace) return;
      if (event.key === KV.bookmarks) void loadBookmarks().catch(() => {});
      if (event.key === KV.history) followHistory();
      // A permission taken back (or given) in another window counts in this one too.
      if (event.key === KV.sitePerms) void loadSitePerms();
    });
  }
  if (opts.wipePrivate) {
    // A fresh Browser session never restores private tabs (their webview data is gone).
    try { await mini.kv.delete(KV.private); } catch { /* nothing stored */ }
    // In line before any save of this view, which makes parts of its own.
    void enqueue(dropLostParts);
    void enqueue(dropLostRecords);
  }
  const { shared, all } = await readSavedTabs(!opts.wipePrivate);
  // Its own tab from the first moment: the shared list names the tab in front last, whichever view that was in. A view that took
  // that one until it had read what it was opened with left the other to say that its page is open elsewhere.
  const params = viewParams();
  const wanted = opts.front ?? params.tabId ?? (typeof params.url === "string" && params.fresh !== true ? all.find((t) => t.url === params.url && !t.snoozedUntil && !t.private && !t.agent)?.id : undefined);
  // The focus hint only picks which tab is active; without it the saved active tab is used.
  const focus = await mini.kv.get<{ tabId?: unknown }>(KV.focus).catch(() => undefined);
  const active = [wanted, shared.activeId, focus?.tabId].find((id) => id && all.some((t) => t.id === id && !t.snoozedUntil)) as string | undefined ?? null;
  tabs.value = { tabs: all, groups: shared.groups, activeId: active, rev: shared.rev, ...(shared.sets ? { sets: shared.sets } : {}) };
  await Promise.all([loadHistory().catch(() => {}), loadBookmarks().catch(() => {}), loadIcons(), loadThumbs(), loadDownloads(), loadSitePerms(), loadAskedFrom()]);
  noteSnoozed();
  ready.value = true;
}

// ---------------------------------------------------------------- snooze

let snoozedSeen = new Map<string, number>();
const snoozedNow = () => new Map(tabs.value.tabs.flatMap((t) => (t.snoozedUntil ? [[t.id, t.snoozedUntil] as const] : [])));

let setsOpened: PageSet[] = [];
/** The sets of pages (core/pageSets.ts) that the last `wakeSnoozed` opened, once. */
export const takeOpenedSets = (): PageSet[] => { const out = setsOpened; setsOpened = []; return out; };

/**
 * Bring back tabs whose time has come (this view's own check; the headless worker does the same on a schedule so tabs
 * return with no Browser view open). Returns the tabs that came back because their time passed, from either source;
 * a tab the person opened early is not reported.
 */
export async function wakeSnoozed(now = Date.now()): Promise<Tab[]> {
  // By the clock where the person is now: a repeating tab's time moves with it, so it can be due before the time noted here.
  const due = new Set<string>();
  let moved = false;
  for (const t of tabs.value.tabs) {
    const at = returnsAt(t);
    if (at !== null && at <= now) due.add(t.id);
    else if (at !== null && at !== t.snoozedUntil) moved = true;
  }
  if (due.size || moved || setsDue(tabs.value.sets, now)) await dispatch({ type: "wakeDue", now });
  // Only what this view's own save opened: when the worker was first, it has said so. A set speaks for its pages.
  setsOpened = openedJustNow(tabs.value, now);
  const ofSets = new Set((tabs.value.sets ?? []).flatMap((set) => (set.opened && set.opened.at >= now - 120_000 ? setTabs(tabs.value, set).map((t) => t.id) : [])));
  const cur = snoozedNow();
  const back = tabs.value.tabs.filter((t) => !ofSets.has(t.id) && snoozedSeen.has(t.id) && !cur.has(t.id) && (due.has(t.id) || snoozedSeen.get(t.id)! <= now + 2000));
  snoozedSeen = cur;
  return back;
}
/** Those of `back` that this view's own save brought back, at `now`. The worker, or another open view, that was first has told the person. */
export const backByThisView = (back: readonly Tab[], now: number): Tab[] => back.filter((t) => t.lastActive === now);
/** Remember what is snoozed so a later return is noticed. */
export const noteSnoozed = () => { snoozedSeen = snoozedNow(); };

const HOME_BARE_HOST = /^(?:[a-z\d](?:[a-z\d-]*[a-z\d])?\.)+[a-z\d](?:[a-z\d-]*[a-z\d])?(?::\d{1,5})?(?:[/?#]|$)/i;
const HOME_WEB_USERINFO = /^https?:[\\/]+[^/?#\\]*@/i;

export const homeUrl = () => {
  const h = settings.value.homePage;
  if (isInternal(h)) return h;
  if (isWebUrl(h)) {
    // Keep explicit addresses as written (including single-label intranet hosts), but do not open userinfo on startup.
    const url = parseUrl(h);
    if (url?.host && !HOME_WEB_USERINFO.test(h) && !HOME_WEB_USERINFO.test(url.href)) return h;
  } else if (HOME_BARE_HOST.test(h)) {
    // Reuse address normalization for an unambiguous bare host, never its search fallback.
    const parsed = parseInput(h);
    if (parsed.kind === "url") return parsed.url;
  }
  return DEFAULT_SETTINGS.homePage;
};
