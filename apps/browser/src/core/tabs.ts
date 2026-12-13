// Tab state reducer. Pure; the UI persists the result to storage.kv (state.ts pushTabs) and reads it back through restoreTabs.
import { addPlace, dropStaleGiven, forgetPlace, forgetSpot, givePlace, isGivenPlace, isGonePlace, isMorePlaces, isSpot, keepSpot, markMoved, markPlaceMoved, matchesPrimarySpot, rehome, restorePlace, settleHomes, takeBackPlace, type PrimarySpotReview, type Spot } from "./place";
import { GROUP_COLORS, type Group, type Tab, type TabsState } from "./types";
import { historyTitle } from "./history";
import { isFoundBy } from "./kinFound";
import { isOpenedBy } from "./kinOpened";

export const emptyTabs = (): TabsState => ({ tabs: [], groups: [], activeId: null, rev: 0 });

/** The largest value storage.kv keeps (crates/mini-caps/src/kv.rs `MAX_VALUE_BYTES`). A bigger saved value was not written by the Browser. */
export const MAX_SAVED_TABS_BYTES = 1024 * 1024;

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

/** Optional tab fields, each kept only when it has its declared type: a wrong one could break the tab strip or the page. */
const OPTIONAL: { [K in keyof Tab]?: (v: unknown) => boolean } = {
  group: strOrNull, control: isControl, paused: bool, sleeping: bool, zoom: num, muted: bool, muteAsk: num, openedAt: num,
  parentId: strOrNull, openedBy: isOpenedBy, forkedFrom: (v) => str(v) && !!v, snoozedUntil: numOrNull, run: isRun, profile: str, engine: strOrNull, home: isTabHome, given: isGivenPlace,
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
  return tab;
}

const restoreGroup = (raw: unknown): Group | null =>
  isObj(raw) && str(raw.id) && raw.id ? { id: raw.id, name: str(raw.name) ? raw.name : "", color: str(raw.color) ? raw.color : GROUP_COLORS[0], collapsed: raw.collapsed === true } : null;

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
 * names a restored tab.
 */
export function restoreTabs(raw: unknown, kind: "shared" | "private"): TabsState {
  if (!isObj(raw) || !Array.isArray(raw.tabs) || !fitsStorage(raw)) return emptyTabs();
  const seen = new Set<string>();
  const tabs: Tab[] = [];
  for (const t of raw.tabs.map(restoreTab)) {
    if (!t || seen.has(t.id) || t.private !== (kind === "private")) continue;
    seen.add(t.id);
    tabs.push(t);
  }
  const groupIds = new Set<string>();
  const groups: Group[] = [];
  for (const g of (Array.isArray(raw.groups) ? raw.groups : []).map(restoreGroup)) {
    if (!g || groupIds.has(g.id)) continue;
    groupIds.add(g.id);
    groups.push(g);
  }
  for (const t of tabs) if (t.group != null && !groupIds.has(t.group)) t.group = null;
  const activeId = str(raw.activeId) && seen.has(raw.activeId) ? raw.activeId : null;
  // A pinned tab saved before places existed takes the page it is on as its place.
  return settleHomes({ tabs, groups, activeId, rev: num(raw.rev) && raw.rev >= 0 ? raw.rev : 0 });
}

type SnoozeReview = Pick<Tab, "url" | "profile" | "openedAt" | "snoozedUntil">;

export const sameSnooze = (tab: Tab | undefined, expected: SnoozeReview): boolean =>
  !!tab?.snoozedUntil && tab.snoozedUntil === expected.snoozedUntil &&
  tab.url === expected.url && tab.profile === expected.profile && tab.openedAt === expected.openedAt;

export type TabAction =
  | { type: "open"; peek?: true; id: string; url: string; title?: string; private?: boolean; agent?: boolean; group?: string | null; pinned?: boolean; muted?: true; home?: Tab["home"]; activate?: boolean; now: number; after?: string; parentId?: string | null; run?: Tab["run"]; profile?: string; openedBy?: Tab["openedBy"]; forkedFrom?: string }
  | { type: "close"; id: string }
  | { type: "activate"; id: string; now: number }
  | { type: "update"; id: string; patch: Partial<Pick<Tab, "url" | "title" | "zoom" | "muted" | "muteAsk" | "engine" | "run" | "peek">> }
  /** With `now`, unpinning keeps the place a minute so it can be taken back (core/place.ts `givePlace`). */
  | { type: "pin"; id: string; pinned: boolean; now?: number }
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
  | { type: "createGroup"; id: string; name: string; tabId?: string; color?: string; ifMissing?: true }
  | { type: "renameGroup"; id: string; name: string }
  | { type: "toggleGroup"; id: string }
  | { type: "removeGroup"; id: string }
  | { type: "move"; id: string; beforeId: string | null }
  | { type: "touch"; id: string; now: number }
  | { type: "sleep"; id: string }
  | { type: "wake"; id: string }
  | { type: "control"; id: string; control: "agent" | "person"; paused?: boolean }
  | { type: "release"; id: string }
  | { type: "snooze"; id: string; until: number; now: number }
  | { type: "unsnooze"; id: string; now: number; expected?: SnoozeReview }
  | { type: "wakeDue"; now: number }
  /** Sidebar drag: `groupId` string = into that group (made when missing), null = out of any group, undefined = unchanged; `order` = index in the tab list. */
  | { type: "moveTo"; id: string; groupId?: string | null; order?: number; now?: number }
  | { type: "closePrivate" }
  | { type: "replace"; state: TabsState };

const bump = (s: TabsState, patch: Partial<TabsState>): TabsState => ({ ...s, ...patch, rev: s.rev + 1 });

/** Tab to show after `id` closes: the most recently used tab in the same privacy mode, else any. */
function neighbour(s: TabsState, closing: Tab): string | null {
  const rest = s.tabs.filter((t) => t.id !== closing.id && !t.snoozedUntil);
  if (!rest.length) return null;
  const same = rest.filter((t) => t.private === closing.private && !t.agent);
  const pool = same.length ? same : rest.filter((t) => !t.agent).length ? rest.filter((t) => !t.agent) : rest;
  return [...pool].sort((a, b) => b.lastActive - a.lastActive)[0]!.id;
}

/**
 * The next tab state. After any change, each pinned tab's place is kept true to its pin (`settleHome`): pinning, reopening
 * pinned or dragging among the pinned gives a tab its place, unpinning or grouping drops it. An action that changes nothing
 * returns the same state.
 */
export function tabsReducer(s: TabsState, a: TabAction): TabsState {
  const next = reduce(s, a);
  const settled = next === s ? s : settleHomes(next);
  // A place given up is kept only a minute: an action that knows the time forgets the ones Undo can no longer bring back.
  const now = "now" in a && typeof a.now === "number" ? a.now : null;
  if (now == null || !settled.tabs.some((t) => t.given)) return settled;
  let changed = false;
  const tabs = settled.tabs.map((t) => { const n = dropStaleGiven(t, now); if (n !== t) changed = true; return n; });
  return changed ? { ...settled, tabs } : settled;
}

function reduce(s: TabsState, a: TabAction): TabsState {
  switch (a.type) {
    case "replace":
      return a.state;
    case "open": {
      if (s.tabs.some((t) => t.id === a.id)) return s;
      const tab: Tab = {
        id: a.id, url: a.url, title: historyTitle(a.title ?? ""), group: a.group ?? null, pinned: !!a.pinned,
        private: !!a.private, agent: !!a.agent, control: a.agent ? "agent" : undefined, lastActive: a.now,
        ...(a.muted === true && !a.private && !a.agent ? { muted: true } : {}),
        ...(a.pinned && !a.private && !a.agent && isTabHome(a.home) ? { home: a.home } : {}),
        ...(a.peek ? { peek: true } : {}), openedAt: a.now, ...(a.parentId ? { parentId: a.parentId } : {}), ...(a.agent && a.run ? { run: a.run } : {}),
        ...(a.profile && !a.private && !a.agent ? { profile: a.profile } : {}),
        ...(a.openedBy && !a.private && !a.agent && isOpenedBy(a.openedBy) ? { openedBy: { appId: a.openedBy.appId, id: a.openedBy.id } } : {}),
        ...(a.forkedFrom && !a.private && !a.agent && a.forkedFrom !== a.id ? { forkedFrom: a.forkedFrom } : {}),
      };
      let tabs = [...s.tabs];
      const at = a.after ? tabs.findIndex((t) => t.id === a.after) : -1;
      if (at >= 0) { tab.group = tab.group ?? tabs[at]!.group ?? null; tabs.splice(at + 1, 0, tab); } else tabs.push(tab);
      const activate = a.activate ?? !a.agent;
      return bump(s, { tabs, activeId: activate ? a.id : s.activeId });
    }
    case "close": {
      const t = s.tabs.find((x) => x.id === a.id);
      if (!t) return s;
      const tabs = s.tabs.filter((x) => x.id !== a.id);
      const activeId = s.activeId === a.id ? neighbour(s, t) : s.activeId;
      return bump(s, { tabs, activeId });
    }
    case "activate": {
      const t = s.tabs.find((x) => x.id === a.id);
      if (!t) return s;
      // Showing a snoozed tab brings it back.
      const tabs = s.tabs.map((x) => (x.id === a.id ? { ...x, lastActive: a.now, sleeping: false, snoozedUntil: null } : x));
      return bump(s, { tabs, activeId: a.id });
    }
    case "touch":
      return bump(s, { tabs: s.tabs.map((t) => (t.id === a.id ? { ...t, lastActive: a.now } : t)) });
    case "update": {
      // A late page title shares the same one-MiB storage value as every other tab.
      const patch = a.patch.title === undefined ? a.patch : { ...a.patch, title: historyTitle(a.patch.title) };
      return bump(s, { tabs: s.tabs.map((t) => (t.id === a.id ? { ...t, ...patch } : t)) });
    }
    case "pin": {
      // Unpinning from Mini (with the time) keeps the place a minute for Undo; pinning again starts a new place.
      const give = (t: Tab): Tab => {
        if (a.pinned) { if (!t.given) return t; const { given: _g, ...rest } = t; return rest; }
        return a.now != null && t.pinned ? givePlace(t, "unpinned", a.now) : t;
      };
      const tabs = s.tabs.map((t) => (t.id === a.id ? { ...give(t), pinned: a.pinned, group: a.pinned ? null : t.group } : t));
      // pinned tabs lead the list
      const pinned = tabs.filter((t) => t.pinned);
      return bump(s, { tabs: [...pinned, ...tabs.filter((t) => !t.pinned)] });
    }
    case "rehome": {
      const t = s.tabs.find((x) => x.id === a.id);
      if (!t) return s;
      const moved = rehome(t);
      if (moved === t) return s;
      const kept = a.now != null && t.home && t.home.url !== moved.home?.url ? { ...moved, given: givePlace(t, "swapped", a.now).given } : moved;
      return bump(s, { tabs: s.tabs.map((x) => (x.id === a.id ? kept : x)) });
    }
    case "placeBack": {
      const t = s.tabs.find((x) => x.id === a.id);
      if (!t) return s;
      const back = takeBackPlace(t, a.now);
      if (back === t) return s;
      const tabs = s.tabs.map((x) => (x.id === a.id ? back : x));
      // Pinned tabs lead the list.
      return bump(s, { tabs: [...tabs.filter((x) => x.pinned), ...tabs.filter((x) => !x.pinned)] });
    }
    case "placeSpot": case "placeMoved": case "placeAdd": case "placeForget": case "placeRestore": {
      const t = s.tabs.find((x) => x.id === a.id);
      if (!t) return s;
      // A shared tab may have changed since its old page replied; check again when replaying on saved tabs.
      if (a.type === "placeMoved" && a.expectedSpot && !matchesPrimarySpot(t, a.expectedSpot)) return s;
      const next = a.type === "placeMoved" ? (a.placeId ? markPlaceMoved(t, a.placeId, a.moved) : markMoved(t, a.moved))
        : a.type === "placeAdd" ? addPlace(t, a.placeId, a.spot)
        : a.type === "placeForget" ? forgetPlace(t, a.placeId, a.now)
        : a.type === "placeRestore" ? restorePlace(t, a.placeId, a.now)
        : a.spot ? keepSpot(t, a.spot) : forgetSpot(t);
      return next === t ? s : bump(s, { tabs: s.tabs.map((x) => (x.id === a.id ? next : x)) });
    }
    case "setGroup": {
      if (a.group && !s.groups.some((g) => g.id === a.group)) return s;
      return bump(s, { tabs: s.tabs.map((t) => (t.id === a.id ? { ...t, group: a.group, pinned: a.group ? false : t.pinned } : t)) });
    }
    case "createGroup": {
      if (a.ifMissing && s.groups.some(g => g.id === a.id)) return s;
      const g: Group = { id: a.id, name: a.name.trim() || "Group", color: a.color ?? GROUP_COLORS[s.groups.length % GROUP_COLORS.length]!, collapsed: false };
      const tabs = a.tabId ? s.tabs.map((t) => (t.id === a.tabId ? { ...t, group: g.id, pinned: false } : t)) : s.tabs;
      return bump(s, { groups: [...s.groups, g], tabs });
    }
    case "renameGroup":
      return bump(s, { groups: s.groups.map((g) => (g.id === a.id ? { ...g, name: a.name.trim() || g.name } : g)) });
    case "toggleGroup":
      return bump(s, { groups: s.groups.map((g) => (g.id === a.id ? { ...g, collapsed: !g.collapsed } : g)) });
    case "removeGroup":
      return bump(s, { groups: s.groups.filter((g) => g.id !== a.id), tabs: s.tabs.map((t) => (t.group === a.id ? { ...t, group: null } : t)) });
    case "move": {
      const t = s.tabs.find((x) => x.id === a.id);
      if (!t || a.id === a.beforeId) return s;
      const rest = s.tabs.filter((x) => x.id !== a.id);
      const idx = a.beforeId ? rest.findIndex((x) => x.id === a.beforeId) : -1;
      const target = idx >= 0 ? rest[idx]! : null;
      const moved: Tab = target ? { ...t, group: target.group ?? null, pinned: target.pinned } : t;
      if (idx >= 0) rest.splice(idx, 0, moved); else rest.push(moved);
      return bump(s, { tabs: rest });
    }
    case "sleep": {
      const t = s.tabs.find((x) => x.id === a.id);
      if (!t || t.id === s.activeId || t.sleeping) return s;
      return bump(s, { tabs: s.tabs.map((x) => (x.id === a.id ? { ...x, sleeping: true } : x)) });
    }
    case "wake":
      return bump(s, { tabs: s.tabs.map((t) => (t.id === a.id ? { ...t, sleeping: false } : t)) });
    case "control":
      return bump(s, { tabs: s.tabs.map((t) => (t.id === a.id && t.agent ? { ...t, control: a.control, paused: a.control === "person" && a.paused ? true : undefined } : t)) });
    case "release":
      return bump(s, { tabs: s.tabs.map((t) => (t.id === a.id ? { ...t, agent: false, control: undefined, paused: undefined } : t)) });
    case "snooze": {
      const t = s.tabs.find((x) => x.id === a.id);
      if (!t || !(a.until > a.now)) return s;
      const hidden = { ...s, tabs: s.tabs.map((x) => (x.id === a.id ? { ...x, snoozedUntil: a.until, sleeping: false } : x)) };
      // The active tab steps aside to the next most recent one.
      const activeId = s.activeId === a.id ? neighbour(hidden, t) : s.activeId;
      return bump(hidden, { activeId });
    }
    case "unsnooze": {
      const tab = s.tabs.find((x) => x.id === a.id);
      if (!tab?.snoozedUntil || (a.expected && !sameSnooze(tab, a.expected))) return s;
      return bump(s, { tabs: s.tabs.map((x) => (x.id === a.id ? { ...x, snoozedUntil: null, lastActive: a.now } : x)) });
    }
    case "wakeDue": {
      if (!s.tabs.some((x) => x.snoozedUntil && x.snoozedUntil <= a.now)) return s;
      return bump(s, { tabs: s.tabs.map((x) => (x.snoozedUntil && x.snoozedUntil <= a.now ? { ...x, snoozedUntil: null, lastActive: a.now } : x)) });
    }
    case "moveTo": {
      const t = s.tabs.find((x) => x.id === a.id);
      if (!t || (t.private && a.groupId)) return s;
      let groups = s.groups;
      let moved: Tab = t;
      if (a.groupId !== undefined) {
        if (a.groupId === null) moved = { ...t, group: null };
        else {
          if (!groups.some((g) => g.id === a.groupId)) groups = [...groups, { id: a.groupId, name: "Group", color: GROUP_COLORS[groups.length % GROUP_COLORS.length]!, collapsed: false }];
          moved = { ...t, group: a.groupId, pinned: false };
        }
      }
      let tabs = s.tabs.filter((x) => x.id !== a.id);
      let at = typeof a.order === "number" && Number.isFinite(a.order) ? Math.max(0, Math.min(tabs.length, Math.floor(a.order))) : s.tabs.findIndex((x) => x.id === a.id);
      // Moving a tab into a group without a position puts it at the end of that group.
      if (typeof a.order !== "number" && a.groupId) { const last = tabs.map((x) => x.group).lastIndexOf(a.groupId); at = last >= 0 ? last + 1 : tabs.length; }
      tabs.splice(at, 0, moved);
      // Pinned tabs lead the list.
      tabs = [...tabs.filter((x) => x.pinned), ...tabs.filter((x) => !x.pinned)];
      return bump(s, { tabs, groups });
    }
    case "closePrivate": {
      const tabs = s.tabs.filter((t) => !t.private);
      const active = s.tabs.find((t) => t.id === s.activeId);
      return bump(s, { tabs, activeId: active?.private ? neighbour({ ...s, tabs }, active) : s.activeId });
    }
  }
}

/** Ids of tabs that should fall asleep: idle for `minutes`, not active, not agent-driven. */
export function tabsToSleep(s: TabsState, now: number, minutes: number): string[] {
  if (minutes <= 0) return [];
  const limit = minutes * 60_000;
  return s.tabs
    .filter((t) => t.id !== s.activeId && !t.sleeping && !t.snoozedUntil && !t.agent && now - t.lastActive >= limit)
    .map((t) => t.id);
}

/** Split into the sections the tab list shows: pinned, groups (in order), loose, private. Agent tabs sit among the others and carry a mark. */
export function sections(s: TabsState) {
  const pinned: Tab[] = [];
  const loose: Tab[] = [];
  const priv: Tab[] = [];
  const grouped = new Array<{ group: Group; tabs: Tab[] }>(s.groups.length);
  const byGroup = new Map<string, Tab[]>();
  for (let i = 0; i < s.groups.length; i++) {
    const g = s.groups[i]!;
    const list: Tab[] = [];
    grouped[i] = { group: g, tabs: list };
    byGroup.set(g.id, list);
  }
  for (let i = 0; i < s.tabs.length; i++) {
    const t = s.tabs[i]!;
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

export const splitPrivate = (s: TabsState) => ({
  shared: { ...s, tabs: s.tabs.filter((t) => !t.private && !t.peek), activeId: s.tabs.find((t) => t.id === s.activeId && !t.private && !t.peek)?.id ?? null },
  priv: s.tabs.filter((t) => t.private && !t.peek),
});
