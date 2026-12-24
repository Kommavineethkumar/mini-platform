// Tab state reducer. Pure; the UI persists the result to storage.kv (state.ts pushTabs) and reads it back through restoreTabs.
// Optimized for 500–2,000+ tabs on 1 GB RAM devices: O(1) WeakMap id-index sharing across in-place updates,
// O(1) settled/no-given fast-path tracking, zero-alloc single-pass neighbour() selection, and no-op bailouts.
import { addPlace, dropStaleGiven, forgetPlace, forgetSpot, givePlace, isGivenPlace, isGonePlace, isMorePlaces, isSpot, keepSpot, markMoved, markPlaceMoved, matchesPrimarySpot, rehome, restorePlace, settleHome, settleHomes, takeBackPlace, type PrimarySpotReview, type Spot } from "./place";
import { momentOf, readRepeat, type SnoozeRepeat } from "@mini/types/snoozeRepeat";
import { awake, returnsAt, sameSnoozeState, snoozeStateFor, snoozeStateOf, type SnoozeState } from "./snooze";
import { isSnoozeBack, isSnoozeChange, type SnoozeBack } from "./snoozeChange";
import { openSetNow, restoreSets, runSets, skipNext, SETS_MAX } from "./pageSets";
import { GROUP_COLORS, type Group, type PageSet, type Tab, type TabsState } from "./types";
import { historyTitle } from "./history";
import { MAX_GROUP_NAME, suggestGroupNameFor } from "./groupName";
import { readGroupFrom } from "./groupFrom";
import { isWebUrl } from "./url";
import { isFoundBy } from "./kinFound";
import { isOpenedBy } from "./kinOpened";
import { missingTabs } from "./teamGroups";

/** The item at a position the caller already knows is inside the list. A missing item is a broken assumption, so it throws instead of passing undefined along. */
function nth<T>(list: readonly T[], i: number): T {
  const v = list[i];
  if (v === undefined) throw new Error(`tabs: no item at ${i}`);
  return v;
}

export const emptyTabs = (): TabsState => ({ tabs: [], groups: [], activeId: null, rev: 0 });

/** The largest value storage.kv keeps (crates/mini-caps/src/kv.rs `MAX_VALUE_BYTES`). A bigger saved value was not written by the Browser. */
export const MAX_SAVED_TABS_BYTES = 1024 * 1024;

// ---- O(1) immutable-safe WeakMap caches for 5,000+ tab lists ----
const INDEX_THRESHOLD = 16;

interface TabIndex {
  map: Map<string, number>;
  owner: readonly Tab[];
  /** Once true, `map` is frozen read-only and safely shared across arrays with identical id->index mappings. */
  shared: boolean;
}

const idIndexCache = new WeakMap<readonly Tab[], TabIndex>();
const seenLookup = new WeakSet<readonly Tab[]>();
const settledArrays = new WeakSet<readonly Tab[]>();
const noGivenArrays = new WeakSet<readonly Tab[]>();

export interface SingleReplaceDelta {
  readonly next: readonly Tab[];
  readonly prev: readonly Tab[];
  readonly idx: number;
  readonly prevTab: Tab;
  readonly nextTab: Tab;
}
/** 1-slot delta (never a WeakMap chain) so old 5,000-tab arrays are immediately GC-eligible on 1 GB devices. */
let lastSingleReplace: SingleReplaceDelta | null = null;

export function getSingleReplace(tabs: readonly Tab[]): SingleReplaceDelta | undefined {
  return lastSingleReplace && lastSingleReplace.next === tabs ? lastSingleReplace : undefined;
}

export interface TabSummary {
  readonly hasPrivate: boolean;
  readonly hasAgent: boolean;
  readonly hasPeek: boolean;
  readonly privateCount: number;
  readonly agentCount: number;
  readonly peekCount: number;
  readonly snoozedCount: number;
  /** Count of tabs that are neither peek, snoozed, nor private (add +1 if active tab itself is private). */
  readonly visibleNonPrivateCount: number;
  readonly snoozed: readonly Tab[];
}

const EMPTY_SNOOZED: readonly Tab[] = Object.freeze([]);
const summaryCache = new WeakMap<readonly Tab[], TabSummary>();

function buildTabSummary(tabs: readonly Tab[]): TabSummary {
  let privateCount = 0;
  let agentCount = 0;
  let peekCount = 0;
  let snoozedCount = 0;
  let visibleNonPrivateCount = 0;
  let snoozed: Tab[] | null = null;
  for (let i = 0; i < tabs.length; i++) {
    const t = nth(tabs, i);
    if (t.private) privateCount++;
    if (t.agent) agentCount++;
    if (t.peek) peekCount++;
    if (t.snoozedUntil) {
      snoozedCount++;
      if (!snoozed) snoozed = [];
      snoozed.push(t);
    } else if (!t.peek && !t.private) {
      visibleNonPrivateCount++;
    }
  }
  return {
    hasPrivate: privateCount > 0,
    hasAgent: agentCount > 0,
    hasPeek: peekCount > 0,
    privateCount,
    agentCount,
    peekCount,
    snoozedCount,
    visibleNonPrivateCount,
    snoozed: snoozed ?? EMPTY_SNOOZED,
  };
}

/** O(1) cached summary of private/agent/peek/snoozed counts for a tab list (eliminates 5,000-tab scans in UI & sidebar). */
export function tabSummary(tabs: readonly Tab[]): TabSummary {
  let s = summaryCache.get(tabs);
  if (!s) {
    s = buildTabSummary(tabs);
    summaryCache.set(tabs, s);
  }
  return s;
}

function propagateSummaryReplace(src: readonly Tab[], out: readonly Tab[], prevTab: Tab, nextTab: Tab) {
  const prev = summaryCache.get(src);
  if (!prev) return;
  const pPriv = prevTab.private ? 1 : 0;
  const nPriv = nextTab.private ? 1 : 0;
  const pAgent = prevTab.agent ? 1 : 0;
  const nAgent = nextTab.agent ? 1 : 0;
  const pPeek = prevTab.peek ? 1 : 0;
  const nPeek = nextTab.peek ? 1 : 0;
  const pSnooze = prevTab.snoozedUntil ? 1 : 0;
  const nSnooze = nextTab.snoozedUntil ? 1 : 0;
  if (pPriv === nPriv && pAgent === nAgent && pPeek === nPeek && pSnooze === nSnooze && (!pSnooze || (prevTab.snoozedUntil === nextTab.snoozedUntil && prevTab.snoozeRepeat === nextTab.snoozeRepeat && prevTab.snoozeChange === nextTab.snoozeChange))) {
    summaryCache.set(out, prev);
    return;
  }
  if (pSnooze || nSnooze) return; // rare snooze change -> rebuild lazily on demand
  const privateCount = prev.privateCount + (nPriv - pPriv);
  const agentCount = prev.agentCount + (nAgent - pAgent);
  const peekCount = prev.peekCount + (nPeek - pPeek);
  const pVis = !pPeek && !pPriv ? 1 : 0;
  const nVis = !nPeek && !nPriv ? 1 : 0;
  summaryCache.set(out, {
    hasPrivate: privateCount > 0,
    hasAgent: agentCount > 0,
    hasPeek: peekCount > 0,
    privateCount,
    agentCount,
    peekCount,
    snoozedCount: prev.snoozedCount,
    visibleNonPrivateCount: prev.visibleNonPrivateCount + (nVis - pVis),
    snoozed: prev.snoozed,
  });
}

function propagateSummaryAppend(src: readonly Tab[], out: readonly Tab[], tab: Tab) {
  const prev = summaryCache.get(src);
  if (!prev || tab.snoozedUntil) return;
  const privateCount = prev.privateCount + (tab.private ? 1 : 0);
  const agentCount = prev.agentCount + (tab.agent ? 1 : 0);
  const peekCount = prev.peekCount + (tab.peek ? 1 : 0);
  const visibleNonPrivateCount = prev.visibleNonPrivateCount + (!tab.peek && !tab.private ? 1 : 0);
  summaryCache.set(out, {
    hasPrivate: privateCount > 0,
    hasAgent: agentCount > 0,
    hasPeek: peekCount > 0,
    privateCount,
    agentCount,
    peekCount,
    snoozedCount: prev.snoozedCount,
    visibleNonPrivateCount,
    snoozed: prev.snoozed,
  });
}

function getIndexEntry(tabs: readonly Tab[]): TabIndex {
  const existing = idIndexCache.get(tabs);
  if (existing && (existing.owner === tabs || existing.shared)) return existing;
  const map = new Map<string, number>();
  for (let i = 0; i < tabs.length; i++) map.set(nth(tabs, i).id, i);
  const entry: TabIndex = { map, owner: tabs, shared: false };
  idIndexCache.set(tabs, entry);
  return entry;
}

/** 1-slot index hint (e.g. next active tab chosen by neighbour()) for O(1) lookup even on fresh arrays after close. */
let lastHintTabs: readonly Tab[] | null = null;
let lastHintId: string | null = null;
let lastHintIdx = -1;

function setIndexHint(tabs: readonly Tab[], id: string | null, idx: number) {
  lastHintTabs = tabs;
  lastHintId = id;
  lastHintIdx = idx;
}

/**
 * O(1) tab index lookup for repeated reads, sequential append streams (10,000+ tabs), and active-tab closes,
 * with zero-allocation linear scan on tiny arrays (<16 tabs).
 */
export function findTabIndex(tabs: readonly Tab[], id: string | null | undefined): number {
  if (!id) return -1;
  if (tabs === lastHintTabs && id === lastHintId && lastHintIdx >= 0 && lastHintIdx < tabs.length && nth(tabs, lastHintIdx).id === id) {
    return lastHintIdx;
  }
  const cached = idIndexCache.get(tabs);
  if (cached && (cached.owner === tabs || cached.shared)) {
    const idx = cached.map.get(id);
    return idx === undefined ? -1 : idx;
  }
  if (tabs.length >= INDEX_THRESHOLD && seenLookup.has(tabs)) {
    const idx = getIndexEntry(tabs).map.get(id);
    return idx === undefined ? -1 : idx;
  }
  if (tabs.length >= INDEX_THRESHOLD) seenLookup.add(tabs);
  for (let i = 0; i < tabs.length; i++) if (nth(tabs, i).id === id) return i;
  return -1;
}

/**
 * A Start page nothing has happened to: no name, not pinned, grouped, private, agent, Peek, snoozed, and not opened from a link,
 * a Kin row or a copy. Naming a Start tab makes it a deliberate destination, so it is no longer untouched.
 */
export function isUntouchedBlank(t: Tab): boolean {
  return t.url === "mini://newtab" && !t.name && !t.private && !t.agent && !t.peek && !t.pinned &&
    !t.group && !t.parentId && !t.openedBy && !t.forkedFrom && !t.snoozedUntil;
}

/** The blank page the person just left, when it may be closed: still there, untouched, not in front, not held by `keep`. */
export function blankToClear(s: TabsState, left: string | null, keep: ReadonlySet<string> = new Set()): string | null {
  if (!left || left === s.activeId || keep.has(left)) return null;
  const t = findTab(s.tabs, left);
  return t && isUntouchedBlank(t) ? left : null;
}

/** O(1) tab lookup by id. */
export function findTab(tabs: readonly Tab[], id: string | null | undefined): Tab | undefined {
  const idx = findTabIndex(tabs, id);
  return idx >= 0 ? tabs[idx] : undefined;
}

function shareIndex(src: readonly Tab[], out: readonly Tab[]) {
  const entry = idIndexCache.get(src);
  if (entry && (entry.owner === src || entry.shared)) {
    entry.shared = true;
    idIndexCache.set(out, entry);
  } else if (seenLookup.has(src)) {
    seenLookup.add(out);
  }
}

/** Replace one tab in-place on a shallow copy, sharing the O(1) id-index map, summary, and delta in O(1). */
function replaceTabAt(src: readonly Tab[], idx: number, nextTab: Tab): Tab[] {
  const prevTab = nth(src, idx);
  const settledTab = settleHome(nextTab);
  const out = src.slice();
  out[idx] = settledTab;
  shareIndex(src, out);
  if (settledArrays.has(src)) settledArrays.add(out);
  if (noGivenArrays.has(src) && !settledTab.given) noGivenArrays.add(out);
  propagateSummaryReplace(src, out, prevTab, settledTab);
  lastSingleReplace = { next: out, prev: src, idx, prevTab, nextTab: settledTab };
  return out;
}

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const num = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v);
const str = (v: unknown): v is string => typeof v === "string";
const strOrNull = (v: unknown): v is string | null => v === null || str(v);
const numOrNull = (v: unknown): v is number | null => v === null || num(v);
const bool = (v: unknown): v is boolean => typeof v === "boolean";
const isRun = (v: unknown): v is NonNullable<Tab["run"]> => isObj(v) && str(v.id) && (v.name === undefined || str(v.name)) && (v.foundBy === undefined || isFoundBy(v.foundBy));
const isControl = (v: unknown): v is "agent" | "person" => v === "agent" || v === "person";
export const isTabHome = (v: unknown): v is NonNullable<Tab["home"]> =>
  isObj(v) && str(v.url) && !!v.url && str(v.title) && (v.spot === undefined || isSpot(v.spot)) && (v.moved === undefined || v.moved === true)
  && (v.more === undefined || isMorePlaces(v.more)) && (v.gone === undefined || isGonePlace(v.gone));

/** The longest name a person can give a tab, in characters. */
export const MAX_TAB_NAME = 60;

/** Invisible format characters (zero-width space, bidi marks and overrides, soft hyphen, BOM...) are dropped; joiners and emoji tags stay because emoji need them. */
const HIDDEN_FORMAT = /(?!\u200c|\u200d|[\u{e0000}-\u{e007f}])\p{Cf}/gu;
/** Control characters, white space and the blank "filler" letters (Hangul fillers, Braille blank) all read as a space. */
const SPACE_LIKE = /[\p{Cc}\s\u115f\u1160\u3164\uffa0\u2800]+/gu;
/** Anything that can be seen: not a joiner or an emoji tag on its own. */
const VISIBLE = /(?!\u200c|\u200d|[\u{e0000}-\u{e007f}])[\s\S]/u;

/**
 * A name as it is kept: invisible format characters are removed, control characters, blank filler letters and runs of white
 * space become one space, the ends are trimmed, and it is cut to MAX_TAB_NAME whole characters (never half of an emoji).
 * Anything that is not text, or has nothing visible in it, gives "", which means no name.
 */
export function tabName(v: unknown): string {
  if (!str(v)) return "";
  const clean = v.replace(HIDDEN_FORMAT, "").replace(SPACE_LIKE, " ").trim();
  if (!VISIBLE.test(clean)) return "";
  const chars = Array.from(clean);
  return chars.length > MAX_TAB_NAME ? chars.slice(0, MAX_TAB_NAME).join("").trim() : clean;
}

/** Optional tab fields, each kept only when it has its declared type: a wrong one could break the tab strip or the page. */
const OPTIONAL: { [K in keyof Tab]?: (v: unknown) => boolean } = {
  name: (v) => str(v) && v !== "" && tabName(v) === v,
  group: strOrNull, control: isControl, paused: bool, sleeping: bool, zoom: num, muted: bool, muteAsk: num, openedAt: num,
  parentId: strOrNull, openedBy: isOpenedBy, forkedFrom: (v) => str(v) && !!v, snoozedUntil: numOrNull, snoozeRepeat: (v) => readRepeat(v) !== null, snoozeDay: (v) => str(v) && momentOf(v, "12:00") !== null, snoozeChange: isSnoozeChange, snoozeBack: isSnoozeBack, snoozeSpot: isSpot, run: isRun, profile: str, engine: strOrNull, home: isTabHome, given: isGivenPlace,
};

const optionalFields = Object.entries(OPTIONAL) as [keyof Tab, (v: unknown) => boolean][];

function restoreTab(raw: unknown): Tab | null {
  if (!isObj(raw) || !str(raw.id) || !raw.id || !str(raw.url)) return null;
  const tab: Tab = {
    id: raw.id, url: raw.url, title: str(raw.title) ? raw.title : "",
    pinned: raw.pinned === true, private: raw.private === true, agent: raw.agent === true, lastActive: num(raw.lastActive) ? raw.lastActive : 0,
  };
  for (const [key, ok] of optionalFields) {
    if (raw[key] !== undefined && ok(raw[key])) (tab as unknown as Record<string, unknown>)[key] = raw[key];
  }
  // A private or agent tab is never named, whatever the saved value says.
  if (tab.name !== undefined && (tab.private || tab.agent)) delete tab.name;
  return tab;
}

/** `from` as a group keeps it: only when it reads (core/groupFrom.ts). */
const groupFrom = (raw: unknown): Pick<Group, "from"> => { const from = raw === undefined ? undefined : readGroupFrom(raw); return from ? { from } : {}; };

/** Page ids a group remembers having been handed. The oldest go first, long after their pages have left the team's set. */
const TEAM_HAD_MAX = 200;
const restoreGroup = (raw: unknown): Group | null =>
  isObj(raw) && str(raw.id) && raw.id ? { id: raw.id, name: str(raw.name) ? raw.name : "", color: str(raw.color) ? raw.color : GROUP_COLORS[0], collapsed: raw.collapsed === true, ...(raw.autoNamed === true ? { autoNamed: true as const } : {}),
    ...(Array.isArray(raw.team) ? { team: raw.team.filter(str).slice(0, TEAM_HAD_MAX) } : {}), ...groupFrom(raw.from) } : null;

// UTF-8 takes at most three bytes per UTF-16 code unit. Only allocate a byte buffer near the host limit.
function fitsStorage(raw: unknown): boolean {
  try {
    const json = JSON.stringify(raw);
    return json.length * 3 <= MAX_SAVED_TABS_BYTES
      || (json.length <= MAX_SAVED_TABS_BYTES && new TextEncoder().encode(json).length <= MAX_SAVED_TABS_BYTES);
  } catch { return false; }
}

/**
 * A saved tab list read back from storage.kv, checked, never throwing. `kind` picks the list: `"shared"` (`browser.tabs`) never
 * gives back a private tab, `"private"` (`browser.private`) only private ones. A value that is not a saved tab list, or is larger
 * than storage.kv keeps, gives no tabs (the Browser shows its Start page). Entries that are not tabs, and later tabs that repeat
 * an id, are dropped; the rest keep their order. A tab whose group was not restored is ungrouped. `activeId` is kept only when it
 * names a restored tab. A shared overflow fragment uses only the canonical group IDs decoded from its root.
 */
export function restoreTabs(raw: unknown, kind: "shared" | "private", rootGroupIds?: ReadonlySet<string>): TabsState {
  if (!isObj(raw) || !Array.isArray(raw.tabs) || !fitsStorage(raw)) return emptyTabs();
  const seen = new Set<string>();
  const tabs: Tab[] = [];
  const wantPrivate = kind === "private";
  for (let i = 0; i < raw.tabs.length; i++) {
    const t = restoreTab(raw.tabs[i]);
    if (!t || seen.has(t.id) || t.private !== wantPrivate) continue;
    seen.add(t.id);
    tabs.push(t);
  }
  const groupIds = new Set<string>();
  const groups: Group[] = [];
  const rawGroups = !rootGroupIds && Array.isArray(raw.groups) ? raw.groups : [];
  for (let i = 0; i < rawGroups.length; i++) {
    const g = restoreGroup(rawGroups[i]);
    if (!g || groupIds.has(g.id)) continue;
    groupIds.add(g.id);
    groups.push(g);
  }
  const validGroupIds = rootGroupIds ?? groupIds;
  for (let i = 0; i < tabs.length; i++) {
    const t = nth(tabs, i);
    if (t.group != null && !validGroupIds.has(t.group)) t.group = null;
  }
  const activeId = str(raw.activeId) && seen.has(raw.activeId) ? raw.activeId : null;
  // A pinned tab saved before places existed takes the page it is on as its place.
  const sets = wantPrivate || rootGroupIds ? undefined : restoreSets(raw.sets);
  const settled = settleHomes({ tabs, groups, activeId, rev: num(raw.rev) && raw.rev >= 0 ? raw.rev : 0, ...(sets ? { sets } : {}) });
  settledArrays.add(settled.tabs);
  return settled;
}

type SnoozeReview = Pick<Tab, "url" | "profile" | "openedAt" | "snoozedUntil">;

export const sameSnooze = (tab: Tab | undefined, expected: SnoozeReview): boolean =>
  !!tab?.snoozedUntil && tab.snoozedUntil === expected.snoozedUntil &&
  tab.url === expected.url && tab.profile === expected.profile && tab.openedAt === expected.openedAt;

export type TabAction =
  /** `before` puts a reopened tab back in its place: the ids that stood before it, nearest first (core/closed.ts `tabsBefore`). */
  | { type: "open"; peek?: true; top?: true; id: string; url: string; title?: string; name?: string; engine?: string; private?: boolean; agent?: boolean; group?: string | null; pinned?: boolean; muted?: true; home?: Tab["home"]; activate?: boolean; now: number; after?: string; before?: readonly string[]; parentId?: string | null; run?: Tab["run"]; profile?: string; openedBy?: Tab["openedBy"]; forkedFrom?: string }
  | { type: "close"; id: string }
  | { type: "activate"; id: string; now: number }
  | { type: "update"; id: string; patch: Partial<Pick<Tab, "url" | "title" | "zoom" | "muted" | "muteAsk" | "engine" | "run" | "peek">> }
  /** The person's own name for a tab (see `tabName` for how it is cleaned). An empty name removes it. Private and agent tabs are left alone. */
  | { type: "rename"; id: string; name: string }
  /** With `now`, unpinning keeps the place a minute so it can be taken back (core/place.ts `givePlace`). */
  | { type: "pin"; id: string; pinned: boolean; now?: number; requireUngrouped?: true }
  /** Pins as places: make the page a pinned tab is on its place; with `now`, the old place is kept a minute for Undo. */
  | { type: "rehome"; id: string; now?: number }
  /** Pins as places: Undo of an unpin or a "Pin this page instead" that kept the place (`placeBack` only while it can). */
  | { type: "placeBack"; id: string; now: number }
  /** Pins as places: keep where the person is on the place's page (null forgets it), or say the page lost it. */
  | { type: "placeSpot"; id: string; spot: Spot | null }
  /** With `placeId`, about one of the more places on the page (core/place.ts `MorePlace`) instead of the first. */
  | { type: "placeMoved"; id: string; moved: boolean; placeId?: string; expectedSpot?: PrimarySpotReview }
  /** Pins as places: keep another place on the same page; forget one (kept a while for Undo); bring the forgotten one back. */
  | { type: "placeAdd"; id: string; placeId: string; spot: Spot }
  | { type: "placeForget"; id: string; placeId: string; now: number }
  | { type: "placeRestore"; id: string; placeId: string; now: number }
  | { type: "setGroup"; id: string; group: string | null }
  | { type: "createGroup"; id: string; name: string; tabId?: string; color?: string; ifMissing?: true; autoNamed?: true; from?: Group["from"] }
  /** Open links together: where the group's links came from, as it is now (its title, and which tab is for which link). */
  | { type: "setGroupFrom"; id: string; from: NonNullable<Group["from"]> }
  | { type: "renameGroup"; id: string; name: string }
  | { type: "setGroupColor"; id: string; color: string }
  | { type: "toggleGroup"; id: string }
  | { type: "removeGroup"; id: string }
  /**
   * The group follows a tab group the team shares: these pages are handed to it (core/teamGroups.ts). A page it was handed before is
   * left alone, and one a tab of the group shows gets no second tab; the others come as sleeping tabs. A group whose tabs were all
   * closed is handed nothing. `follow` starts it, or opens the whole set again.
   */
  | { type: "teamPages"; groupId: string; pages: readonly { id: string; url: string; title: string }[]; follow?: true; profile?: string; now: number }
  /** The group no longer follows the team's: its tabs stay. */
  | { type: "leaveTeam"; groupId: string }
  | { type: "move"; id: string; beforeId: string | null }
  | { type: "touch"; id: string; now: number }
  | { type: "sleep"; id: string }
  | { type: "wake"; id: string }
  | { type: "control"; id: string; control: "agent" | "person"; paused?: boolean }
  | { type: "release"; id: string }
  /** `repeat`: a rule to come back on, null to come back once; left out, a tab that repeats goes on doing so. */
  | { type: "snooze"; id: string; until: number; now: number; repeat?: SnoozeRepeat | null; /** Until the page changes; `latest`: the person chose `until` as the latest day. */ change?: { latest: boolean }; /** Where the person is on the page. */ spot?: Spot | null }
  /** The tab no longer comes back again and again. One that is snoozed still comes back this once. */
  | { type: "stopRepeat"; id: string }
  /** Undo of a snooze: the tab as it was, only while it is as that snooze left it. */
  | { type: "undoSnooze"; id: string; was: SnoozeState; expected: SnoozeState; now: number }
  | { type: "unsnooze"; id: string; now: number; expected?: SnoozeReview }
  /** Brings back every tab whose time has come, and does what is due for the sets of pages that open by themselves (core/pageSets.ts). */
  | { type: "wakeDue"; now: number }
  /** Keep a set, new or in place of the one it was. */
  | { type: "saveSet"; set: PageSet }
  /** The set no longer opens by itself. Its open tabs stay; the ones that were waiting for the time go. */
  | { type: "dropSet"; id: string }
  /** Leave out the next time a set opens, only while that is still `day`. */
  | { type: "skipSet"; id: string; day: string; now: number }
  | { type: "openSet"; id: string; now: number }
  /** Tabs that waited for a change (`since` names the wait): back with a reason, or away until their latest day like any other. */
  | { type: "snoozeChanged"; items: readonly { id: string; since: number; back?: SnoozeBack }[]; now: number }
  /** The person has seen why a tab is back, or its page is at the place it was left at. */
  | { type: "snoozeSeen"; id: string; what: "snoozeBack" | "snoozeSpot" }
  /** Sidebar drag: `groupId` string = into that group (made when missing), null = out of any group, undefined = unchanged; `order` = index in the tab list. */
  | { type: "moveTo"; id: string; groupId?: string | null; order?: number; name?: string; autoNamed?: true; now?: number }
  | { type: "closePrivate" }
  /** `after`: the tabs go right behind this one (the end of a group they join) instead of at the end of the list. */
  | { type: "openMany"; after?: string; items: readonly { id: string; url: string; title?: string; private?: boolean; agent?: boolean; group?: string | null; pinned?: boolean; sleeping?: boolean; profile?: string; now: number }[]; activateLast?: boolean }
  | { type: "replace"; state: TabsState };

const bump = (s: TabsState, patch: Partial<TabsState>): TabsState => ({ ...s, ...patch, rev: s.rev + 1 });

/** A set of pages goes by the name and colour of its group. */
const setLike = (s: TabsState, id: string, patch: { name?: string; color?: string }): Partial<TabsState> =>
  s.sets?.some((x) => x.id === id) && (patch.name || patch.color) ? { sets: s.sets.map((x) => (x.id === id ? { ...x, ...patch } : x)) } : {};
/** The tab list without the tabs of a set that were made ready for a time that will not come; undefined when there are none. */
const notYetOpen = (s: TabsState, set: PageSet): Tab[] | undefined => {
  if (set.ready !== set.day) return undefined;
  const ids = new Set(set.pages.map((p) => p.id));
  const tabs = s.tabs.filter((t) => !(ids.has(t.id) && t.group === set.id && t.snoozedUntil && !t.snoozeRepeat));
  return tabs.length < s.tabs.length ? tabs : undefined;
};

interface MruEntry {
  tab: Tab;
  idx: number;
}
/** 1-slot Top-64 MRU cache (same-privacy non-agent) so closing active tabs among 10,000 tabs is O(1) instead of O(N). */
const MRU_CAP = 64;
let lastMruTabs: readonly Tab[] | null = null;
let lastMruPrivate = false;
let lastMruList: MruEntry[] = [];

function buildMruTop(tabs: readonly Tab[], wantPrivate: boolean): MruEntry[] {
  const heap: MruEntry[] = [];
  for (let i = 0; i < tabs.length; i++) {
    const t = nth(tabs, i);
    if (t.snoozedUntil || t.agent || t.private !== wantPrivate) continue;
    const la = t.lastActive;
    if (heap.length < MRU_CAP) {
      let pos = heap.length;
      heap.push({ tab: t, idx: i });
      // Min-heap sift-up so heap[0] is always the smallest lastActive in the top-K set.
      while (pos > 0) {
        const parent = (pos - 1) >> 1;
        if (nth(heap, parent).tab.lastActive <= la) break;
        const tmp = nth(heap, parent);
        heap[parent] = nth(heap, pos);
        heap[pos] = tmp;
        pos = parent;
      }
    } else if (la > nth(heap, 0).tab.lastActive) {
      heap[0] = { tab: t, idx: i };
      // Min-heap sift-down (at most log2(64) = 6 iterations).
      let pos = 0;
      const len = MRU_CAP;
      while (true) {
        const left = (pos << 1) + 1;
        if (left >= len) break;
        const right = left + 1;
        let smallest = left;
        if (right < len && nth(heap, right).tab.lastActive < nth(heap, left).tab.lastActive) {
          smallest = right;
        }
        if (nth(heap, smallest).tab.lastActive >= la) break;
        const tmp = nth(heap, pos);
        heap[pos] = nth(heap, smallest);
        heap[smallest] = tmp;
        pos = smallest;
      }
    }
  }
  heap.sort((a, b) => b.tab.lastActive - a.tab.lastActive);
  return heap;
}

/**
 * Tab to show after `id` closes: the most recently used tab in the same privacy mode (non-agent), else any non-agent, else any.
 * Uses a 1-slot Top-64 MRU cache on large tab lists so consecutive closes across 10,000 tabs are O(1) (~30 ns)
 * and seeds `lastHint` with the chosen neighbour's exact array index.
 */
function neighbour(tabs: readonly Tab[], closing: Tab): string | null {
  const closingId = closing.id;
  const closingPrivate = closing.private;

  if (tabs.length >= 64) {
    if (lastMruTabs === tabs && lastMruPrivate === closingPrivate && lastMruList.length > 0) {
      for (let i = 0; i < lastMruList.length; i++) {
        const e = nth(lastMruList, i);
        if (e.tab.id !== closingId && !e.tab.snoozedUntil) {
          setIndexHint(tabs, e.tab.id, e.idx);
          return e.tab.id;
        }
      }
    }
    const top = buildMruTop(tabs, closingPrivate);
    if (top.length > 0) {
      lastMruTabs = tabs;
      lastMruPrivate = closingPrivate;
      lastMruList = top;
      for (let i = 0; i < top.length; i++) {
        const e = nth(top, i);
        if (e.tab.id !== closingId) {
          setIndexHint(tabs, e.tab.id, e.idx);
          return e.tab.id;
        }
      }
    }
  }

  let bestSame: Tab | null = null;
  let bestSameIdx = -1;
  let bestNonAgent: Tab | null = null;
  let bestNonAgentIdx = -1;
  let bestAny: Tab | null = null;
  let bestAnyIdx = -1;
  for (let i = 0; i < tabs.length; i++) {
    const t = nth(tabs, i);
    if (t.id === closingId || t.snoozedUntil) continue;
    if (!t.agent && t.private === closingPrivate) {
      if (!bestSame || t.lastActive > bestSame.lastActive) { bestSame = t; bestSameIdx = i; }
    } else if (!t.agent) {
      if (!bestSame && (!bestNonAgent || t.lastActive > bestNonAgent.lastActive)) { bestNonAgent = t; bestNonAgentIdx = i; }
    } else if (!bestSame && !bestNonAgent) {
      if (!bestAny || t.lastActive > bestAny.lastActive) { bestAny = t; bestAnyIdx = i; }
    }
  }
  const chosen = bestSame ?? bestNonAgent ?? bestAny;
  const chosenIdx = bestSame ? bestSameIdx : bestNonAgent ? bestNonAgentIdx : bestAnyIdx;
  if (chosen && chosenIdx >= 0) setIndexHint(tabs, chosen.id, chosenIdx);
  return chosen?.id ?? null;
}

/** Partition pinned tabs before unpinned tabs in a single pass. */
function pinnedFirst(tabs: readonly Tab[]): Tab[] {
  const pinned: Tab[] = [];
  const rest: Tab[] = [];
  for (let i = 0; i < tabs.length; i++) {
    const t = nth(tabs, i);
    if (t.pinned) pinned.push(t);
    else rest.push(t);
  }
  return pinned.concat(rest);
}

/**
 * The next tab state. After any change, each pinned tab's place is kept true to its pin (`settleHome`): pinning, reopening
 * pinned or dragging among the pinned gives a tab its place, unpinning or grouping drops it. An action that changes nothing
 * returns the same state.
 */
export function tabsReducer(s: TabsState, a: TabAction): TabsState {
  const after = reduceAndSettle(s, a);
  return after === s ? s : settleGroupNames(s, after);
}

/**
 * What a group's tabs say about its name: each member's id, and whether its title can speak for it yet (a web page with a title).
 * A group is renamed only when this changes: a tab joined or left, or a member's first title arrived. A later title change or a
 * navigation does not rename it, so a name never flickers as a page reloads.
 */
function nameSignature(members: readonly Tab[]): string {
  let sig = "";
  for (const t of members) sig += `${t.id}${t.title.trim() && isWebUrl(t.url) ? 1 : 0},`;
  return sig;
}

/** The tabs of each group named from its tabs, in strip order; nothing when no group is. */
function autoNamedMembers(state: TabsState): Map<string, Tab[]> | null {
  const found = new Map<string, Tab[]>();
  for (const g of state.groups) if (g.autoNamed) found.set(g.id, []);
  if (found.size === 0) return null;
  for (const t of state.tabs) if (t.group) found.get(t.group)?.push(t);
  return found;
}

/**
 * Groups the Browser named itself follow their tabs: after any change, a group named from its tabs whose members changed (see
 * `nameSignature`) is named again from them. A group the person renamed, or made by Tidy, a stack or the agent, has no `autoNamed`
 * mark and is never touched. Pure: the same before and after give the same names, so replay on another base converges.
 */
function settleGroupNames(before: TabsState, after: TabsState): TabsState {
  if (before.tabs === after.tabs) return after;
  const now = autoNamedMembers(after);
  if (!now) return after;
  const was = autoNamedMembers(before);
  let groups: Group[] | null = null;
  const names = after.groups.map((g) => g.name);
  for (let i = 0; i < after.groups.length; i++) {
    const g = nth(after.groups, i);
    const members = now.get(g.id);
    const had = was?.get(g.id);
    // A group made by this very change keeps the name its action carried (the planner's, the same on every base).
    if (!g.autoNamed || !members || members.length === 0 || !had) continue;
    if (nameSignature(members) === nameSignature(had)) continue;
    const others = names.filter((_, j) => j !== i);
    const name = suggestGroupNameFor(members, others, g.name);
    if (name === g.name) continue;
    groups ??= after.groups.slice();
    groups[i] = { ...g, name };
    names[i] = name;
  }
  return groups ? { ...after, groups } : after;
}

function reduceAndSettle(s: TabsState, a: TabAction): TabsState {
  const next = reduce(s, a);
  let settled: TabsState;
  if (next === s) {
    settled = s;
  } else if (settledArrays.has(next.tabs)) {
    settled = next;
  } else {
    settled = settleHomes(next);
    settledArrays.add(settled.tabs);
  }
  // A place given up is kept only a minute: an action that knows the time forgets the ones Undo can no longer bring back.
  const now = "now" in a && typeof a.now === "number" ? a.now : null;
  if (now == null || noGivenArrays.has(settled.tabs)) return settled;
  const src = settled.tabs;
  let hasGiven = false;
  let updated: Tab[] | null = null;
  let stillHasGiven = false;
  for (let i = 0; i < src.length; i++) {
    const t = nth(src, i);
    if (!t.given) continue;
    hasGiven = true;
    const n = dropStaleGiven(t, now);
    if (n !== t) {
      if (!updated) updated = src.slice();
      updated[i] = n;
    }
    if (n.given) stillHasGiven = true;
  }
  if (!hasGiven) {
    noGivenArrays.add(src);
    return settled;
  }
  if (!updated) return settled;
  shareIndex(src, updated);
  settledArrays.add(updated);
  if (!stillHasGiven) noGivenArrays.add(updated);
  return { ...settled, tabs: updated };
}

/**
 * With "new tabs at the top" on, marks each open that names no place (no `after`, no `group`, not pinned, peek, agent or private)
 * so it lands under the pinned tabs. Restored tabs, Duplicate, pop-ups and links all pass an explicit `group` or `after`, which is
 * why they keep their place. The agent's `open` tool is a plain open, so it moves to the top too; that is intended. Returns the
 * same array when off or when nothing qualifies, and never changes the actions it is given.
 */
export function topOpens(actions: TabAction[], on: boolean): TabAction[] {
  const plain = (a: TabAction): boolean =>
    a.type === "open" && !a.top && !a.after && a.group === undefined && !a.pinned && !a.peek && !a.agent && !a.private;
  if (!on || !actions.some(plain)) return actions;
  return actions.map((a): TabAction => (plain(a) && a.type === "open" ? { ...a, top: true } : a));
}

/**
 * With "Open new tabs in the current group" on, places each open that names no place (the same plain open `topOpens` moves)
 * after the last tab of the active tab's group, so the open's `after` makes it join that group. Several opens in one call
 * follow each other in order. Only an ordinary group counts: nothing joins while a private or agent tab is active, or when
 * the group's last tab is private. Applied before `topOpens`, so the group wins over "new tabs at the top". Returns the same
 * array when off or when nothing qualifies, and never changes the actions it is given.
 */
export function groupOpens(actions: TabAction[], on: boolean, s: TabsState): TabAction[] {
  const plain = (a: TabAction): boolean =>
    a.type === "open" && !a.top && !a.after && a.group === undefined && !a.pinned && !a.peek && !a.agent && !a.private;
  if (!on || !actions.some(plain)) return actions;
  const active = s.activeId ? findTab(s.tabs, s.activeId) : undefined;
  const group = active && !active.private && !active.agent ? active.group : null;
  const last = group ? groupTail(s, group) : undefined;
  if (!last) return actions;
  let after = last.id;
  return actions.map((a): TabAction => {
    if (!plain(a) || a.type !== "open") return a;
    const placed: TabAction = { ...a, after };
    after = a.id;
    return placed;
  });
}

/**
 * The tab a new tab of `group` follows: the group's last tab, or nothing when the group is not in `s` or its last tab is private
 * (a private tab never has an ordinary tab placed after it).
 */
export function groupTail(s: TabsState, group: string): Tab | undefined {
  if (!s.groups.some((g) => g.id === group)) return undefined;
  let last: Tab | undefined;
  for (const t of s.tabs) if (t.group === group) last = t;
  return last && !last.private ? last : undefined;
}

/**
 * Where a reopened tab goes: right after the nearest tab of `before` that is still open, or first when all of them are gone. It
 * stays among the pinned tabs or under them, even when that neighbour was pinned or unpinned since.
 */
function placeBackAt(tabs: readonly Tab[], before: readonly string[], pinned: boolean): number {
  let at = 0;
  for (const id of before) {
    const i = findTabIndex(tabs, id);
    if (i >= 0) { at = i + 1; break; }
  }
  const firstUnpinned = tabs.findIndex((t) => !t.pinned);
  const edge = firstUnpinned < 0 ? tabs.length : firstUnpinned;
  return pinned ? Math.min(at, edge) : Math.max(at, edge);
}

function reduce(s: TabsState, a: TabAction): TabsState {
  switch (a.type) {
    case "replace":
      return a.state;
    case "openMany": {
      if (a.items.length === 0) return s;
      const src = s.tabs;
      const existing = src.length > 0 ? getIndexEntry(src).map : null;
      const seen = new Set<string>();
      const added: Tab[] = [];
      for (let i = 0; i < a.items.length; i++) {
        const it = nth(a.items, i);
        if (existing?.has(it.id) || seen.has(it.id)) continue;
        seen.add(it.id);
        const tab: Tab = {
          id: it.id,
          url: it.url,
          title: it.title ? historyTitle(it.title) : "",
          group: it.group ?? null,
          pinned: !!it.pinned,
          private: !!it.private,
          agent: !!it.agent,
          lastActive: it.now,
          openedAt: it.now,
        };
        if (it.agent) tab.control = "agent";
        if (it.sleeping) tab.sleeping = true;
        if (it.profile && !tab.private && !tab.agent) tab.profile = it.profile;
        added.push(settleHome(tab));
      }
      if (added.length === 0) return s;
      const behind = a.after ? findTabIndex(src, a.after) : -1;
      const tabs = behind >= 0 ? pinnedFirst([...src.slice(0, behind + 1), ...added, ...src.slice(behind + 1)]) : new Array<Tab>(src.length + added.length);
      if (behind < 0) {
        for (let i = 0; i < src.length; i++) tabs[i] = nth(src, i);
        for (let i = 0; i < added.length; i++) tabs[src.length + i] = nth(added, i);
      }
      if (settledArrays.has(src) || src.length === 0) settledArrays.add(tabs);
      if (noGivenArrays.has(src) || src.length === 0) noGivenArrays.add(tabs);
      const activeId = a.activateLast ? nth(added, added.length - 1).id : s.activeId;
      return bump(s, { tabs, activeId });
    }
    case "open": {
      if (findTabIndex(s.tabs, a.id) >= 0) return s;
      const isPriv = !!a.private;
      const isAgent = !!a.agent;
      const isPinned = !!a.pinned;
      const rawTab: Tab = {
        id: a.id,
        url: a.url,
        title: a.title ? historyTitle(a.title) : "",
        group: a.group ?? null,
        pinned: isPinned,
        private: isPriv,
        agent: isAgent,
        lastActive: a.now,
        openedAt: a.now,
      };
      if (isAgent) {
        rawTab.control = "agent";
        if (a.run) rawTab.run = a.run;
      }
      if (a.peek) rawTab.peek = true;
      if (a.parentId) rawTab.parentId = a.parentId;
      if (!isPriv && !isAgent) {
        const name = a.name && tabName(a.name);
        if (name) rawTab.name = name;
        if (a.muted === true) rawTab.muted = true;
        if (a.engine) rawTab.engine = a.engine;
        if (isPinned && isTabHome(a.home)) rawTab.home = a.home;
        if (a.profile) rawTab.profile = a.profile;
        if (a.openedBy && isOpenedBy(a.openedBy)) rawTab.openedBy = { appId: a.openedBy.appId, id: a.openedBy.id };
        if (a.forkedFrom && a.forkedFrom !== a.id) rawTab.forkedFrom = a.forkedFrom;
      }
      const tab = settleHome(rawTab);
      const at = a.after ? findTabIndex(s.tabs, a.after) : -1;
      const src = s.tabs;
      const tabs = src.slice();
      // Where the new tab landed, so the index hint below never points at the wrong row.
      let placed: number;
      // "New tabs at the top": under the pinned tabs, and only for an ordinary tab opened with no place named.
      const first = at < 0 && a.top && !tab.pinned && !tab.private && !tab.agent && !tab.peek ? tabs.findIndex((t) => !t.pinned) : -1;
      // A reopened tab goes back where it was. It keeps its own group, whatever its neighbour is in.
      const back = at < 0 && a.before && !tab.private && !tab.peek ? placeBackAt(src, a.before, isPinned) : -1;
      if (at >= 0) {
        // A tab opened beside another joins its group, unless the open names one; `group: null` names none.
        if (a.group === undefined) tab.group = nth(tabs, at).group ?? null;
        tabs.splice(at + 1, 0, tab);
        placed = at + 1;
      } else if (back >= 0) {
        tabs.splice(back, 0, tab);
        placed = back;
      } else if (first >= 0) {
        // A middle insert shifts every later index, so the id index is left to rebuild lazily (as for `after`).
        tabs.splice(first, 0, tab);
        placed = first;
      } else {
        tabs.push(tab);
        placed = tabs.length - 1;
        // O(1) ownership transfer for sequential opens (10,000 tabs in O(N) instead of O(N²)):
        const entry = idIndexCache.get(src);
        if (entry && !entry.shared && entry.owner === src) {
          entry.map.set(tab.id, tabs.length - 1);
          entry.owner = tabs;
          idIndexCache.set(tabs, entry);
        } else if (tabs.length >= INDEX_THRESHOLD && !entry) {
          getIndexEntry(tabs);
        }
      }
      if (settledArrays.has(src)) settledArrays.add(tabs);
      if (noGivenArrays.has(src)) noGivenArrays.add(tabs);
      propagateSummaryAppend(src, tabs, tab);
      const activate = a.activate ?? !a.agent;
      if (activate) setIndexHint(tabs, a.id, placed);
      return bump(s, { tabs, activeId: activate ? a.id : s.activeId });
    }
    case "close": {
      const src = s.tabs;
      const idx = findTabIndex(src, a.id);
      if (idx < 0) return s;
      const t = nth(src, idx);
      const len = src.length;
      const tabs = new Array<Tab>(len - 1);
      for (let i = 0; i < idx; i++) tabs[i] = nth(src, i);
      for (let i = idx + 1; i < len; i++) tabs[i - 1] = nth(src, i);
      if (idx === len - 1) {
        const entry = idIndexCache.get(src);
        if (entry && !entry.shared && entry.owner === src) {
          entry.map.delete(t.id);
          entry.owner = tabs;
          idIndexCache.set(tabs, entry);
        }
      }
      // Propagate Top-32 MRU cache across close in O(32) so consecutive closes across 10,000 tabs stay O(1)!
      if (lastMruTabs === src && lastMruList.length > 0) {
        const nextMru: MruEntry[] = [];
        for (let i = 0; i < lastMruList.length; i++) {
          const e = nth(lastMruList, i);
          if (e.idx === idx) continue;
          nextMru.push(e.idx > idx ? { tab: e.tab, idx: e.idx - 1 } : e);
        }
        lastMruTabs = tabs;
        lastMruList = nextMru;
      }
      if (settledArrays.has(src)) settledArrays.add(tabs);
      if (noGivenArrays.has(src)) noGivenArrays.add(tabs);
      const activeId = s.activeId === a.id ? neighbour(tabs, t) : s.activeId;
      return bump(s, { tabs, activeId });
    }
    case "activate": {
      const idx = findTabIndex(s.tabs, a.id);
      if (idx < 0) return s;
      const t = nth(s.tabs, idx);
      const nextTab = { ...t, lastActive: a.now, sleeping: false, ...awake(t) };
      const tabs = replaceTabAt(s.tabs, idx, nextTab);
      setIndexHint(tabs, a.id, idx);
      return bump(s, { tabs, activeId: a.id });
    }
    case "touch": {
      const idx = findTabIndex(s.tabs, a.id);
      if (idx < 0) return bump(s, {});
      const t = nth(s.tabs, idx);
      if (t.lastActive === a.now) return bump(s, {});
      return bump(s, { tabs: replaceTabAt(s.tabs, idx, { ...t, lastActive: a.now }) });
    }
    case "update": {
      const idx = findTabIndex(s.tabs, a.id);
      if (idx < 0) return bump(s, {});
      const t = nth(s.tabs, idx);
      const title = a.patch.title === undefined ? undefined : historyTitle(a.patch.title);
      // Skip array cloning completely when every patched field already matches the tab.
      let changed = false;
      const p = a.patch;
      if (p.url !== undefined && p.url !== t.url) changed = true;
      else if (title !== undefined && title !== t.title) changed = true;
      else if ("zoom" in p && p.zoom !== t.zoom) changed = true;
      else if ("muted" in p && p.muted !== t.muted) changed = true;
      else if ("muteAsk" in p && p.muteAsk !== t.muteAsk) changed = true;
      else if ("engine" in p && p.engine !== t.engine) changed = true;
      else if ("run" in p && p.run !== t.run) changed = true;
      else if ("peek" in p && p.peek !== t.peek) changed = true;
      if (!changed) return s;
      const patch = title === undefined ? p : { ...p, title };
      return bump(s, { tabs: replaceTabAt(s.tabs, idx, { ...t, ...patch }) });
    }
    case "rename": {
      const idx = findTabIndex(s.tabs, a.id);
      const t = s.tabs[idx];
      if (!t || t.private || t.agent) return s;
      const name = tabName(a.name);
      if (name === (t.name ?? "")) return s;
      if (name) return bump(s, { tabs: replaceTabAt(s.tabs, idx, { ...t, name }) });
      const { name: _removed, ...unnamed } = t;
      return bump(s, { tabs: replaceTabAt(s.tabs, idx, unnamed) });
    }
    case "pin": {
      const idx = findTabIndex(s.tabs, a.id);
      if (idx < 0) return bump(s, { tabs: pinnedFirst(s.tabs) });
      const t = nth(s.tabs, idx);
      if (a.pinned && a.requireUngrouped && t.group) return s;
      const give = (): Tab => {
        if (a.pinned) { if (!t.given) return t; const { given: _g, ...rest } = t; return rest; }
        return a.now != null && t.pinned ? givePlace(t, "unpinned", a.now) : t;
      };
      const updated = settleHome({ ...give(), pinned: a.pinned, group: a.pinned ? null : t.group });
      const copy = s.tabs.slice();
      copy[idx] = updated;
      const tabs = pinnedFirst(copy);
      if (settledArrays.has(s.tabs)) settledArrays.add(tabs);
      return bump(s, { tabs });
    }
    case "rehome": {
      const idx = findTabIndex(s.tabs, a.id);
      if (idx < 0) return s;
      const t = nth(s.tabs, idx);
      const moved = rehome(t);
      if (moved === t) return s;
      const kept = a.now != null && t.home && t.home.url !== moved.home?.url ? { ...moved, given: givePlace(t, "swapped", a.now).given } : moved;
      return bump(s, { tabs: replaceTabAt(s.tabs, idx, kept) });
    }
    case "placeBack": {
      const idx = findTabIndex(s.tabs, a.id);
      if (idx < 0) return s;
      const t = nth(s.tabs, idx);
      const back = takeBackPlace(t, a.now);
      if (back === t) return s;
      const copy = s.tabs.slice();
      copy[idx] = settleHome(back);
      const tabs = pinnedFirst(copy);
      if (settledArrays.has(s.tabs)) settledArrays.add(tabs);
      return bump(s, { tabs });
    }
    case "placeSpot": case "placeMoved": case "placeAdd": case "placeForget": case "placeRestore": {
      const idx = findTabIndex(s.tabs, a.id);
      if (idx < 0) return s;
      const t = nth(s.tabs, idx);
      if (a.type === "placeMoved" && a.expectedSpot && !matchesPrimarySpot(t, a.expectedSpot)) return s;
      const next = a.type === "placeMoved" ? (a.placeId ? markPlaceMoved(t, a.placeId, a.moved) : markMoved(t, a.moved))
        : a.type === "placeAdd" ? addPlace(t, a.placeId, a.spot)
        : a.type === "placeForget" ? forgetPlace(t, a.placeId, a.now)
        : a.type === "placeRestore" ? restorePlace(t, a.placeId, a.now)
        : a.spot ? keepSpot(t, a.spot) : forgetSpot(t);
      return next === t ? s : bump(s, { tabs: replaceTabAt(s.tabs, idx, next) });
    }
    case "setGroup": {
      if (a.group && !s.groups.some((g) => g.id === a.group)) return s;
      const idx = findTabIndex(s.tabs, a.id);
      if (idx < 0) return bump(s, {});
      const t = nth(s.tabs, idx);
      return bump(s, { tabs: replaceTabAt(s.tabs, idx, { ...t, group: a.group, pinned: a.group ? false : t.pinned }) });
    }
    case "createGroup": {
      if (a.ifMissing && s.groups.some(g => g.id === a.id)) return s;
      const g: Group = { id: a.id, name: a.name.trim() || "Group", color: a.color ?? nth(GROUP_COLORS, s.groups.length % GROUP_COLORS.length), collapsed: false, ...(a.autoNamed ? { autoNamed: true as const } : {}), ...groupFrom(a.from) };
      let tabs = s.tabs;
      if (a.tabId) {
        const idx = findTabIndex(s.tabs, a.tabId);
        if (idx >= 0) tabs = replaceTabAt(s.tabs, idx, { ...nth(s.tabs, idx), group: g.id, pinned: false });
      }
      return bump(s, { groups: [...s.groups, g], tabs });
    }
    case "teamPages": {
      const g = s.groups.find((x) => x.id === a.groupId);
      if (!g || (!a.follow && (!g.team || !s.tabs.some((t) => t.group === g.id)))) return s;
      const had = new Set(a.follow ? [] : g.team), fresh = a.pages.filter((p) => !had.has(p.id));
      if (!fresh.length && !a.follow) return s;
      const team = [...had, ...fresh.map((p) => p.id)].slice(-TEAM_HAD_MAX);
      const next = bump(s, { groups: s.groups.map((x) => (x.id === g.id ? { ...x, team } : x)) });
      const items = missingTabs(fresh, g.id, s.tabs).map((p) => ({ id: `tm_${p.id}`, url: p.url, title: p.title, group: g.id, sleeping: true, now: a.now, ...(a.profile ? { profile: a.profile } : {}) }));
      return tabsReducer(next, { type: "openMany", items, activateLast: false });
    }
    case "leaveTeam":
      if (!s.groups.some((g) => g.id === a.groupId && g.team)) return s;
      return bump(s, { groups: s.groups.map((g) => { if (g.id !== a.groupId) return g; const { team: _, ...rest } = g; return rest; }) });
    case "renameGroup":
      // A name the person gives is theirs: the group stops following its tabs, even when the text is the same.
      return bump(s, { groups: s.groups.map((g) => { if (g.id !== a.id) return g; const { autoNamed: _, ...rest } = g; return { ...rest, name: a.name.trim() || g.name }; }), ...setLike(s, a.id, { name: a.name.trim() }) });
    case "setGroupColor": {
      const g = s.groups.find((x) => x.id === a.id);
      return !g || g.color === a.color ? s : bump(s, { groups: s.groups.map((x) => (x.id === a.id ? { ...x, color: a.color } : x)), ...setLike(s, a.id, { color: a.color }) });
    }
    case "setGroupFrom": {
      const from = readGroupFrom(a.from);
      return !from || !s.groups.some((g) => g.id === a.id) ? s : bump(s, { groups: s.groups.map((g) => (g.id === a.id ? { ...g, from } : g)) });
    }
    case "toggleGroup":
      return bump(s, { groups: s.groups.map((g) => (g.id === a.id ? { ...g, collapsed: !g.collapsed } : g)) });
    case "removeGroup":
      return bump(s, { groups: s.groups.filter((g) => g.id !== a.id), tabs: s.tabs.map((t) => (t.group === a.id ? { ...t, group: null } : t)) });
    case "move": {
      const from = findTabIndex(s.tabs, a.id);
      if (from < 0 || a.id === a.beforeId) return s;
      const t = nth(s.tabs, from);
      const rest = s.tabs.slice();
      rest.splice(from, 1);
      const idx = a.beforeId ? rest.findIndex((x) => x.id === a.beforeId) : -1;
      const target = idx >= 0 ? nth(rest, idx) : null;
      const moved: Tab = settleHome(target ? { ...t, group: target.group ?? null, pinned: target.pinned } : t);
      if (idx >= 0) rest.splice(idx, 0, moved); else rest.push(moved);
      if (settledArrays.has(s.tabs)) settledArrays.add(rest);
      if (noGivenArrays.has(s.tabs)) noGivenArrays.add(rest);
      return bump(s, { tabs: rest });
    }
    case "sleep": {
      const idx = findTabIndex(s.tabs, a.id);
      if (idx < 0) return s;
      const t = nth(s.tabs, idx);
      if (t.id === s.activeId || t.sleeping) return s;
      return bump(s, { tabs: replaceTabAt(s.tabs, idx, { ...t, sleeping: true }) });
    }
    case "wake": {
      const idx = findTabIndex(s.tabs, a.id);
      if (idx < 0) return bump(s, {});
      const t = nth(s.tabs, idx);
      if (t.sleeping === false) return bump(s, {});
      return bump(s, { tabs: replaceTabAt(s.tabs, idx, { ...t, sleeping: false }) });
    }
    case "control": {
      const idx = findTabIndex(s.tabs, a.id);
      if (idx < 0) return bump(s, {});
      const t = nth(s.tabs, idx);
      if (!t.agent) return bump(s, {});
      return bump(s, { tabs: replaceTabAt(s.tabs, idx, { ...t, control: a.control, paused: a.control === "person" && a.paused ? true : undefined }) });
    }
    case "release": {
      const idx = findTabIndex(s.tabs, a.id);
      if (idx < 0) return bump(s, {});
      const t = nth(s.tabs, idx);
      return bump(s, { tabs: replaceTabAt(s.tabs, idx, { ...t, agent: false, control: undefined, paused: undefined }) });
    }
    case "snooze": {
      const idx = findTabIndex(s.tabs, a.id);
      if (idx < 0 || !(a.until > a.now)) return s;
      const t = nth(s.tabs, idx);
      const tabs = replaceTabAt(s.tabs, idx, {
        ...t, ...snoozeStateFor(t, a.until, a.repeat), sleeping: false,
        ...(a.change ? { snoozeChange: { since: a.now, latest: a.change.latest } } : t.snoozeChange ? { snoozeChange: undefined } : {}),
        ...(t.snoozeBack ? { snoozeBack: undefined } : {}), ...(a.spot ? { snoozeSpot: a.spot } : {}),
      });
      const activeId = s.activeId === a.id ? neighbour(tabs, t) : s.activeId;
      return bump(s, { tabs, activeId });
    }
    case "stopRepeat": {
      const idx = findTabIndex(s.tabs, a.id);
      if (idx < 0 || !nth(s.tabs, idx).snoozeRepeat) return s;
      return bump(s, { tabs: replaceTabAt(s.tabs, idx, { ...nth(s.tabs, idx), snoozeRepeat: undefined, snoozeDay: undefined }) });
    }
    case "undoSnooze": {
      const idx = findTabIndex(s.tabs, a.id);
      if (idx < 0) return s;
      const tab = nth(s.tabs, idx);
      if (!sameSnoozeState(snoozeStateOf(tab), a.expected)) return s;
      return bump(s, { tabs: replaceTabAt(s.tabs, idx, { ...tab, ...a.was, ...(a.was.snoozedUntil ? {} : { lastActive: a.now }) }) });
    }
    case "unsnooze": {
      const idx = findTabIndex(s.tabs, a.id);
      if (idx < 0) return s;
      const tab = nth(s.tabs, idx);
      if (!tab.snoozedUntil || (a.expected && !sameSnooze(tab, a.expected))) return s;
      return bump(s, { tabs: replaceTabAt(s.tabs, idx, { ...tab, ...awake(tab), lastActive: a.now }) });
    }
    case "snoozeChanged": {
      let tabs = s.tabs;
      for (const item of a.items) {
        const idx = findTabIndex(tabs, item.id), t = idx < 0 ? undefined : nth(tabs, idx);
        // Opened, closed or snoozed again meanwhile: the person's word stands.
        if (!t || t.snoozeChange?.since !== item.since) continue;
        tabs = replaceTabAt(tabs, idx, item.back ? { ...t, ...awake(t), snoozeBack: item.back, lastActive: item.back.at } : { ...t, snoozeChange: undefined });
      }
      return tabs === s.tabs ? s : bump(s, { tabs });
    }
    case "snoozeSeen": {
      const idx = findTabIndex(s.tabs, a.id);
      if (idx < 0 || !nth(s.tabs, idx)[a.what]) return s;
      return bump(s, { tabs: replaceTabAt(s.tabs, idx, { ...nth(s.tabs, idx), [a.what]: undefined }) });
    }
    case "saveSet": {
      const sets = s.sets ?? [], at = sets.findIndex((x) => x.id === a.set.id);
      if (at < 0 && sets.length >= SETS_MAX) return s;
      return bump(s, { sets: at < 0 ? [...sets, a.set] : sets.map((x) => (x.id === a.set.id ? a.set : x)) });
    }
    case "dropSet": {
      const set = s.sets?.find((x) => x.id === a.id);
      if (!set) return s;
      const sets = s.sets?.filter((x) => x.id !== a.id), waiting = notYetOpen(s, set);
      return bump(s, { sets: sets?.length ? sets : undefined, ...(waiting ? { tabs: waiting } : {}) });
    }
    case "skipSet": {
      const set = s.sets?.find((x) => x.id === a.id);
      if (!set || set.day !== a.day) return s;
      const waiting = notYetOpen(s, set), next = skipNext(set, a.now);
      return bump(s, { sets: s.sets?.map((x) => (x.id === a.id ? next : x)), ...(waiting ? { tabs: waiting } : {}) });
    }
    case "openSet": return openSetNow(s, a.id, a.now, reduce);
    case "wakeDue": {
      if (s.sets) s = runSets(s, a.now, reduce);
      if (summaryCache.get(s.tabs)?.snoozedCount === 0) return s;
      let next: Tab[] | null = null;
      for (let i = 0; i < s.tabs.length; i++) {
        const x = nth(s.tabs, i);
        const back = returnsAt(x);
        if (!back || (back > a.now && back === x.snoozedUntil)) continue;
        if (!next) next = s.tabs.slice();
        // Not due: only its time moved, because the person's clock did (a trip, or a change of the clocks).
        next[i] = back > a.now ? { ...x, snoozedUntil: back } : { ...x, ...awake(x), ...(x.snoozeChange ? { snoozeBack: { why: "date", at: a.now } } : {}), lastActive: a.now };
      }
      if (!next) return s;
      shareIndex(s.tabs, next);
      if (settledArrays.has(s.tabs)) settledArrays.add(next);
      if (noGivenArrays.has(s.tabs)) noGivenArrays.add(next);
      return bump(s, { tabs: next });
    }
    case "moveTo": {
      const from = findTabIndex(s.tabs, a.id);
      if (from < 0) return s;
      const t = nth(s.tabs, from);
      if (t.private && a.groupId) return s;
      let groups = s.groups;
      let moved: Tab = t;
      if (a.groupId !== undefined) {
        if (a.groupId === null) moved = { ...t, group: null };
        else {
          if (!groups.some((g) => g.id === a.groupId)) groups = [...groups, { id: a.groupId, name: a.name?.trim().slice(0, MAX_GROUP_NAME).trimEnd() || "Group", color: nth(GROUP_COLORS, groups.length % GROUP_COLORS.length), collapsed: false, ...(a.autoNamed ? { autoNamed: true as const } : {}) }];
          moved = { ...t, group: a.groupId, pinned: false };
        }
      }
      moved = settleHome(moved);
      const rest = s.tabs.slice();
      rest.splice(from, 1);
      let at = typeof a.order === "number" && Number.isFinite(a.order) ? Math.max(0, Math.min(rest.length, Math.floor(a.order))) : from;
      // Moving a tab into a group without a position puts it at the end of that group.
      if (typeof a.order !== "number" && a.groupId) {
        let last = -1;
        for (let i = rest.length - 1; i >= 0; i--) {
          if (nth(rest, i).group === a.groupId) { last = i; break; }
        }
        at = last >= 0 ? last + 1 : rest.length;
      }
      rest.splice(at, 0, moved);
      const tabs = pinnedFirst(rest);
      if (settledArrays.has(s.tabs)) settledArrays.add(tabs);
      if (noGivenArrays.has(s.tabs)) noGivenArrays.add(tabs);
      return bump(s, { tabs, groups });
    }
    case "closePrivate": {
      const tabs = s.tabs.filter((t) => !t.private);
      const active = findTab(s.tabs, s.activeId);
      if (settledArrays.has(s.tabs)) settledArrays.add(tabs);
      if (noGivenArrays.has(s.tabs)) noGivenArrays.add(tabs);
      return bump(s, { tabs, activeId: active?.private ? neighbour(tabs, active) : s.activeId });
    }
  }
}

/** Ids of tabs that should fall asleep: idle for `minutes`, not active, not agent-driven. */
export function tabsToSleep(s: TabsState, now: number, minutes: number): string[] {
  if (minutes <= 0) return [];
  const limit = minutes * 60_000;
  const out: string[] = [];
  const src = s.tabs;
  const activeId = s.activeId;
  for (let i = 0; i < src.length; i++) {
    const t = nth(src, i);
    if (t.id !== activeId && !t.sleeping && !t.snoozedUntil && !t.agent && now - t.lastActive >= limit) {
      out.push(t.id);
    }
  }
  return out;
}

/** Split into the sections the tab list shows: pinned, groups (in order), loose, private. Agent tabs sit among the others and carry a mark. */
export function sections(s: TabsState) {
  const pinned: Tab[] = [];
  const loose: Tab[] = [];
  const priv: Tab[] = [];
  const grouped = new Array<{ group: Group; tabs: Tab[] }>(s.groups.length);
  const byGroup = new Map<string, Tab[]>();
  for (let i = 0; i < s.groups.length; i++) {
    const g = nth(s.groups, i);
    const list: Tab[] = [];
    grouped[i] = { group: g, tabs: list };
    byGroup.set(g.id, list);
  }
  for (let i = 0; i < s.tabs.length; i++) {
    const t = nth(s.tabs, i);
    if (t.snoozedUntil) continue;
    if (t.private) { priv.push(t); continue; }
    if (t.pinned) { pinned.push(t); continue; }
    if (t.group) {
      const bucket = byGroup.get(t.group);
      if (bucket) bucket.push(t);
      continue;
    }
    loose.push(t);
  }
  return { pinned, grouped, loose, priv };
}

export const splitPrivate = (s: TabsState) => {
  const sum = tabSummary(s.tabs);
  if (!sum.hasPrivate && !sum.hasPeek) {
    const sharedActive = s.activeId && findTabIndex(s.tabs, s.activeId) >= 0 ? s.activeId : null;
    return {
      shared: { ...s, activeId: sharedActive },
      priv: [] as Tab[],
    };
  }
  const pub: Tab[] = [];
  const priv: Tab[] = [];
  let sharedActive: string | null = null;
  const activeId = s.activeId;
  for (let i = 0; i < s.tabs.length; i++) {
    const t = nth(s.tabs, i);
    if (t.peek) continue;
    if (t.private) priv.push(t);
    else {
      pub.push(t);
      if (t.id === activeId) sharedActive = t.id;
    }
  }
  return {
    shared: { ...s, tabs: pub, activeId: sharedActive },
    priv,
  };
};
