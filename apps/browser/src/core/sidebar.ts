// What the Browser publishes to Mini's sidebar (`shell.sidebar`, CONTRACT § 3.4) and how it answers the sidebar's commands.
// Pure: no DOM, no host calls, so the UI, the headless worker and the tests share it.
import type { KinLink } from "@mini/types";
import { fallbackIcon, validIcon } from "./icon";
import { accentHex } from "./pinAccent";
import { readRepeat, type SnoozeRepeat } from "@mini/types/snoozeRepeat";
import { defaultLatest, mayWait, OPEN_ENDED_MS } from "./snoozeChange";
import { SNOOZE_PRESETS, isPreset, snoozeTime, validSnoozeUntil, type SnoozePreset } from "./snooze";
import { getSingleReplace, groupsInUse, MAX_TAB_NAME, tabName, tabSummary, type TabAction } from "./tabs";
import type { Group, Tab, TabsState } from "./types";
import { backWords } from "./groupFrom";
import { engineActions, shortName, type EngineMenuCtx } from "../engines/model";
import { hostOf, isWebUrl, pageTitle } from "./url";
import { MAX_GROUP_NAME, suggestGroupName } from "./groupName";
import { canMarkdownLink } from "./tabsMarkdown";
import { COPY_LINKS_GROUP, COPY_LINKS_WINDOW, copyLinkFlags, copyRowsOf, linksOf, linksText, shareableTabs, type CopyLinkFlags, type CopyLinkRows } from "./tabLinks";
import { UNDO_PLACE, atPlace, canAddPlace, canRestorePlace, canTakeBackPlace, hasSpot, isAway, isMoved, morePlaceNames, morePlaces, placeName, type Spot } from "./place";
import { ASKING_BADGE } from "./askPulse";
import { foundLinkOf } from "./kinFound";
import { closedToday, isClosedId, isTabId, type ClosedTab } from "./closed";
import { openedByLinkOf } from "./kinOpened";
import { CHANGED, isUpdateId, updateTitle, updateWhat, type PageUpdate, type PlacedUpdates } from "./pageUpdates";

export interface SidebarAction { id: string; label: string; destructive?: boolean }

/** The host keeps at most this many actions on one entry and refuses the entry past it (crates/mini-host/src/sidebar.rs). */
export const MAX_ACTIONS = 32;

/** An element of an array or typed array that the caller knows is in range; an index out of range is a bug, so it throws. */
function at<T>(list: ArrayLike<T>, index: number): T {
  const v = list[index];
  if (v === undefined) throw new Error(`sidebar: no item at index ${index}`);
  return v;
}

/**
 * Pins as places, more places on one page (core/place.ts `MorePlace`): `place:<id>` goes back to one, `movedPlace:<id>` is offered
 * instead when its page lost the spot (and forgets it), `forgetPlace:<id>` forgets one and `restorePlace:<id>` is its Undo (both
 * sent by Mini's Places section, never in the menu). `addPlace` keeps another place where the person is.
 */
export const MORE_PLACE_OPEN = "place:";
export const MORE_PLACE_MOVED = "movedPlace:";
export const MORE_PLACE_FORGET = "forgetPlace:";
export const MORE_PLACE_RESTORE = "restorePlace:";
export const ADD_PLACE = "addPlace";

/** Snooze: the Browser's own picker (never published: the shell has its own), the end of a repeat, and the Undo of the last snooze. */
export const SNOOZE_PICK = "snooze:pick";
/** Until the page changes, for a month at most: the one-press choice. A row lists it when Mini may look at its page by itself. */
export const SNOOZE_CHANGE = "snooze:change";
export const SNOOZE_STOP = "snooze:stop";
export const SNOOZE_UNDO = "snooze:undo";

/**
 * Keep a menu within `MAX_ACTIONS`, so the host never refuses the tab's entry: the group's "board" row, the "bookmark" row and the two "copy links" rows go first, then the
 * moves to other groups (from the last), then the engine choices, the tidy row and "Reopen group", then the end of the list.
 */
export function fitActions(out: SidebarAction[], max = MAX_ACTIONS): SidebarAction[] {
  if (out.length <= max) return out;
  const drop = (pred: (a: SidebarAction) => boolean, list: SidebarAction[]) => {
    const next = [...list];
    for (let i = next.length - 1; i >= 0 && next.length > max; i--) { const a = next[i]; if (a && pred(a)) next.splice(i, 1); }
    return next;
  };
  let next = drop((a) => a.id === BOARD_GROUP_ACTION || a.id === COMPARE_ACTION || a.id === BOOKMARK_TABS_GROUP || a.id === BOOKMARK_TABS_WINDOW || a.id === COPY_LINKS_GROUP || a.id === COPY_LINKS_WINDOW, out);
  next = drop((a) => a.id.startsWith("group:") && a.id !== "group:new" && a.id !== "group:none", next);
  next = drop((a) => a.id.startsWith("site:") || a.id.startsWith("reopen:") || a.id === TIDY_ACTION || a.id.startsWith(REOPEN_GROUP_PREFIX), next);
  return next.slice(0, max);
}
export interface SidebarEntry {
  id: string;
  /** `item`: a watched page that changed and has no open tab (`updateEntries`). */
  kind: "tab" | "item";
  /** The row holds words of a page: Mini hides them while it is locked or Presenting. */
  private?: boolean;
  title: string;
  subtitle?: string;
  badge?: string;
  ownerInstance?: string;
  icon?: string;
  /** The site's icon as it moves, on the tab in front only. Mini plays it in place of `icon`, never with motion reduced. */
  iconMotion?: string;
  url?: string;
  group?: { id: string; title: string; color?: string };
  parentId?: string;
  /**
   * Kin (CONTRACT § 3.4 `from`): the tab this one was opened from, as `opened`, the row in another app whose link opened it,
   * as `opened` with that app, and for an agent tab the chat whose run opened it, as `found`. Never on or to a private tab.
   */
  from?: KinLink[];
  pinned?: boolean;
  openedAt?: number;
  lastActiveAt?: number;
  snoozedUntil?: number;
  snoozeRepeat?: SnoozeRepeat;
  /** The page comes back when it changes; `latest`: at `snoozedUntil` at the latest, by the person's own choice. */
  snoozeChange?: { latest: boolean };
  state?: { active?: boolean; loading?: boolean; audible?: boolean; sharing?: boolean; agent?: boolean; unread?: boolean; badge?: string };
  thumbnail?: string;
  /** The page's colour as #rrggbb, pinned web tabs only; the shell draws it on the selected pinned tile. */
  accent?: string;
  order?: number;
  actions?: SidebarAction[];
}

/**
 * A tab's mute request the host has not confirmed (`pending`) or refused / never confirmed (`failed`). No entry means
 * the persisted `tab.muted` is applied. Structural copy of pageAudio's `MuteStatus`, so this module stays pure.
 */
export interface TabMuteStatus { muted: boolean; state: "pending" | "failed"; error?: string }

/** The host keeps at most 500 entries per app and workspace. */
export const MAX_ENTRIES = 500;
const MAX_THUMBS_BYTES = 900_000;
const MAX_THUMB = 64 * 1024;
const cut = (s: string, n: number) => (s.length > n ? s.slice(0, n - 1) + "…" : s);

export interface EntryEnv {
  now: number;
  /** Tab shown by the view that publishes. */
  activeId?: string | null;
  loading?: ReadonlySet<string>;
  audible?: ReadonlySet<string>;
  /** tab id -> "playing" (its page makes sound) or "paused" (Mini paused it): the tab's menu offers Pause or Play (media.ts). */
  media?: Readonly<Record<string, "playing" | "paused">>;
  /** Tabs whose page shares its screen. */
  sharing?: ReadonlySet<string>;
  /** host -> data URL the page gave as its icon */
  icons?: Readonly<Record<string, string>>;
  /** host -> the same icon as it moves, checked (core/movingIcon.ts). Only the tab in front carries it. */
  moving?: Readonly<Record<string, string>>;
  /** tab id -> JPEG data URL, ≤ 64 KB */
  thumbs?: Readonly<Record<string, string>>;
  /** tab id -> the page's colour as #rrggbb; only pinned web tabs (not private, not the agent's) carry it into their entry. */
  accents?: Readonly<Record<string, string>>;
  /** Engines, site rules and where each tab runs, for "Reopen in Chromium" and "Always open … in …". */
  engines?: EngineMenuCtx;
  owners?: Record<string, { instance: string; engine?: string; loading?: boolean; audible?: boolean; sharing?: boolean; asking?: string; /** The icon its page shows now, when it is not the site's own. */ icon?: string }>;
  /**
   * Labs, Ask from where it asked: tab id -> "news.example is asking to use your camera" for a tab whose permission card waits for
   * the person (core/askPulse.ts). The holder's owner entry says it for a page held in another view.
   */
  asking?: Readonly<Record<string, string>>;
  /** Whether the engine of this tab can open its web inspector; an engine that says it cannot hides "Inspect page". */
  inspect?: (tabId: string) => boolean;
  /**
   * tab id -> unsettled mute request, wherever the page runs (this view's own, or the holder's from its owner entry). A
   * muted tab stays audible until its mute is confirmed.
   */
  mute?: Readonly<Record<string, TabMuteStatus>>;
  /** Compare pages (Labs) is on: ordinary web tabs offer to be compared. */
  compare?: boolean;
  /** Open links together (Labs) is on: the tabs of a group whose links came from another app offer the way back. */
  openLinks?: boolean;
  /** How many tabs this Browser view closed that "Reopen closed tabs" would bring back (0 when the Lab is off). */
  closedCount?: number;
  /** Whether a tab's site is muted (siteMute.ts): undefined for a tab with no site to mute, so its menu has no such row. */
  siteMuted?: (t: Tab) => boolean | undefined;
  /** True only while the "inactive tabs" setting is on and at least one tab could be tidied: then a normal tab's menu offers it. */
  tidyReady?: boolean;
  /** The groups whose tabs can be closed together (2 to `CLOSED_CAP` that the press would take): their tabs' menus offer "Close group". Counted by the Browser, which knows the other windows. */
  closeGroups?: ReadonlySet<string>;
  /** The groups that have something to share with the team, each with what its row says. */
  shareGroups?: ReadonlyMap<string, string>;
  /** Tabs whose page changed since the person last looked (core/pageUpdates.ts `placeUpdates`). */
  changed?: Pick<ReadonlyMap<string, unknown>, "has">;
  /** The group whose tabs this view closed last (2 or more of them, see `closedGroups`): a normal tab's menu offers to reopen it. */
  reopenGroup?: ReopenGroupOffer | null;
}

/** The tab-menu row that is Shift+Cmd+T applied to everything this Browser view closed today; offered from two tabs. */
export const REOPEN_ALL_ACTION = "reopenClosedAll";
export const REOPEN_ALL_MIN = 2;

/** The tab-menu row "Reopen group “Trip” (3 tabs)": `reopenGroup:<group id>` brings back that group's closed tabs, in the group. */
export const REOPEN_GROUP_PREFIX = "reopenGroup:";
/** A closed group the menu offers to bring back: its saved id and name, and how many of its tabs are in the ring. */
export interface ReopenGroupOffer { id: string; name: string; count: number }

/**
 * A group's name as one plain line for a label or toast: control characters and runs of spaces become one space, and a name
 * longer than `max` is cut by whole characters (never through an emoji) with "…". Empty when the group has no name.
 */
export function groupNameLine(name: string, max = 40): string {
  const chars = [...name.replace(/[\s\p{Cc}]+/gu, " ").trim()];
  return chars.length > max ? `${chars.slice(0, max - 1).join("").trimEnd()}…` : chars.join("");
}

/** The "Reopen group" row for this offer, or none without one. At most 65 characters, inside the host's 80. */
export function reopenGroupRow(offer: ReopenGroupOffer | null | undefined): SidebarAction | undefined {
  if (!offer) return undefined;
  const name = groupNameLine(offer.name);
  return { id: `${REOPEN_GROUP_PREFIX}${offer.id}`, label: `Reopen group${name ? ` “${name}”` : ""} (${offer.count} ${offer.count === 1 ? "tab" : "tabs"})` };
}

/**
 * The tab-menu row "Rename tab…": `sidebar.action {id, action: "rename", name}` gives the tab the person's own name (an empty
 * name takes it away again, so the page title shows). Offered in the sidebar's menu and the Browser strip's own.
 */
export const RENAME_ACTION = "rename";
/**
 * The tab-menu row "Rename group…" on a tab in a group: `sidebar.action {id, action: "renameGroup", name}` renames the tab's
 * group (cut at `MAX_GROUP_NAME`). Not "group:…", which moves the tab into a group.
 */
export const RENAME_GROUP_ACTION = "renameGroup";
/**
 * Offered beside it only on a tab the person has already named: `sidebar.action {id, action: "renameReset"}` takes the name
 * away. The shell keeps it out of the menu and shows it as "Reset name" in the rename dialog; that it is offered at all is how
 * the shell knows the tab has a name of its own.
 */
export const RENAME_RESET_ACTION = "renameReset";

/** The tab-menu row that closes the inactive tabs in one step (core/tidy.ts), with one "Bring back" for all of them. */
export const TIDY_ACTION = "tidyInactive";
/** The tab-menu row that closes every tab of the tab's group in one step (tabActions.ts `closableGroups`, `groupToClose`). */
export const CLOSE_GROUP_ACTION = "closeGroup";
/** "Ungroup" in a group's header menu: the group goes and its tabs stay open and loose (`sidebar.action {id, action: "ungroup"}` on one of its tabs). */
export const UNGROUP_ACTION = "ungroup";
/**
 * Compare pages (Labs): on each ordinary web tab while the switch is on. Mini shows it only where several tabs are meant, in a group's
 * header menu and the menu of picked tabs, and sends it with their `ids`; a tab's own menu leaves it out.
 */
export const COMPARE_ACTION = "comparePages";
/**
 * Open links together (Labs): "Back to Trip plan" on each ordinary tab of a group whose links came from another app
 * (core/groupFrom.ts). Mini shows it in the group's header menu and in the tab's own.
 */
export const GROUP_BACK_ACTION = "groupBack";
/**
 * "Share group with the team…" or "Share 2 more with the team…" in a group's header menu (../teamGroups.ts): it opens the dialog that lists
 * what would be shared. The shell keeps it out of a tab's own menu, as it does "Ungroup".
 */
export const SHARE_GROUP_ACTION = "shareGroup";
/** "Open at a set time…" in a group's header menu (../pageSets.ts): it opens the dialog that asks for the time. The shell keeps it out of a tab's own menu. */
export const PAGE_SET_ACTION = "pageSet";
/** The tab-menu rows that save the tab's group, or every tab, into a new bookmarks folder (apps/browser/src/sidebar.ts `bookmarkOpenTabs`). */
export const BOOKMARK_TABS_GROUP = "bookmarkTabs:group";
export const BOOKMARK_TABS_WINDOW = "bookmarkTabs:window";
/** "Put on a board" in a group's header menu: a sticky note for each of the group's pages, in Canvas (apps/browser/src/boardSend.ts). */
export const BOARD_GROUP_ACTION = "board:group";

/** "Read later" in a tab's menu: the tab's page goes on the list (../readLater.ts). */
export const READ_LATER_ACTION = "readLater";
/** "Read this group later" in a group's header menu: every web page of the tab's group goes on the list. */
export const READ_GROUP_LATER_ACTION = "readGroupLater";

const muteVerb = (muted: boolean) => (muted ? "mute" : "unmute");
/** What the sidebar says about an unsettled mute, next to any other subtitle. */
const muteNote = (m: TabMuteStatus) => (m.state === "pending" ? (m.muted ? "Muting…" : "Unmuting…") : `Couldn't ${muteVerb(m.muted)}`);

/** Menu the sidebar shows for a tab (context menu). */
export function tabActions(t: Tab, s: TabsState, eng?: EngineMenuCtx, inspect = false, mute?: TabMuteStatus, closedCount = 0, siteMute?: boolean, tidyReady = false, withRename = false, copy?: CopyLinkRows, closeGroup = false, reopenGroup?: SidebarAction, media?: "playing" | "paused", compare = false, shareGroup?: string, back = false): SidebarAction[] {
  const out: SidebarAction[] = [];
  if (t.agent && t.control !== "person") out.push({ id: "pause", label: "Pause agent" });
  if (t.agent) out.push(t.control === "person" ? { id: "resume", label: t.paused ? "Resume agent" : "Hand back to agent" } : { id: "takeover", label: "Take over this tab" });
  // Pins as places: a pinned tab away from the page it was pinned on offers the way back first, and can keep this page instead.
  const away = isAway(t);
  if (away) out.push({ id: "home", label: `Back to ${placeName(t)}` });
  // At its place with a kept spot: back to where the person was on the page (the page may have been scrolled since).
  else if (hasSpot(t) && atPlace(t) && !isMoved(t)) out.push({ id: "place", label: "Back to where you were" });
  if (!t.agent) out.push({ id: t.pinned ? "unpin" : "pin", label: t.pinned ? "Unpin tab" : "Pin tab" });
  if (withRename && !t.private && !t.agent) {
    out.push({ id: RENAME_ACTION, label: "Rename tab…" });
    if (t.name) out.push({ id: RENAME_RESET_ACTION, label: "Reset name" });
    const group = t.group ? s.groups.find((g) => g.id === t.group) : undefined;
    if (group) {
      if (back && group.from) out.push({ id: GROUP_BACK_ACTION, label: backWords(group.from) });
      out.push({ id: RENAME_GROUP_ACTION, label: "Rename group…" });
      out.push({ id: UNGROUP_ACTION, label: "Ungroup" });
      if (shareGroup) out.push({ id: SHARE_GROUP_ACTION, label: shareGroup });
      if (isWebUrl(t.url)) out.push({ id: READ_GROUP_LATER_ACTION, label: "Read this group later" }, { id: PAGE_SET_ACTION, label: "Open at a set time…" });
    }
  }
  if (away) out.push({ id: "rehome", label: "Pin this page instead" });
  if (atPlace(t)) out.push({ id: "spot", label: "Remember this spot" });
  if (canAddPlace(t)) out.push({ id: ADD_PLACE, label: "Keep another place on this page" });
  if (isMoved(t)) out.push({ id: "forgetSpot", label: "Forget the moved spot" });
  // More places on the same page, each its own way back (or, when its page lost it, the way to forget it).
  const names = morePlaceNames(t);
  for (const p of morePlaces(t)) {
    const name = names.get(p.id) ?? "";
    out.push(p.moved ? { id: `${MORE_PLACE_MOVED}${p.id}`, label: `Forget the moved place ${name}` } : { id: `${MORE_PLACE_OPEN}${p.id}`, label: `Back to ${name}` });
  }
  if (t.snoozedUntil) out.push({ id: "unsnooze", label: "Bring back now" });
  // A private tab is gone when Mini closes, so it could not come back at the time.
  else if (!t.private) {
    for (const p of SNOOZE_PRESETS) out.push({ id: `snooze:${p.id}`, label: `Snooze until ${p.label.toLowerCase()}` });
    if (mayWait(t)) out.push({ id: SNOOZE_CHANGE, label: "Snooze until it changes" });
  }
  if (t.snoozeRepeat) out.push({ id: SNOOZE_STOP, label: "Stop repeating" });
  if (!t.private) {
    if (isWebUrl(t.url)) out.push({ id: READ_LATER_ACTION, label: "Read later" });
    out.push({ id: "group:new", label: "Add to new group" });
    for (const g of groupsInUse(s).filter((x) => x.id !== t.group).slice(-5)) out.push({ id: `group:${g.id}`, label: `Move to ${cut(g.name, 24)}` });
    if (t.group) out.push({ id: "group:none", label: "Remove from group" });
    out.push({ id: "copyLink", label: "Copy link" });
    // The same test the planner uses, so a row is never offered for an address the action then refuses (too long, not on the web).
    if (canMarkdownLink(t.url)) out.push({ id: "copyMarkdownLink", label: "Copy as Markdown link" });
    // Only with 2 or more different links to copy; the caller that builds many menus passes the answer it worked out once.
    // Known exception to the ~10-row menu budget (docs/dev/SIMPLE_FIRST.md): this host menu has no "More…" row. These are the
    // first rows fitActions drops. Another copy row belongs behind "More…" together with these, not as a third row here.
    if (!t.agent) {
      const rows = copy ?? copyRowsOf(t, copyLinkFlags(s));
      if (rows.group) out.push({ id: COPY_LINKS_GROUP, label: "Copy links for this group" });
      if (rows.all) out.push({ id: COPY_LINKS_WINDOW, label: "Copy all tab links" });
      // One row for the same condition as the copy rows: the group's for a grouped tab, every tab's otherwise.
      if (rows.group) out.push({ id: BOOKMARK_TABS_GROUP, label: "Bookmark this group" }, { id: BOARD_GROUP_ACTION, label: "Put this group on a board" });
      else if (rows.all && !t.group) out.push({ id: BOOKMARK_TABS_WINDOW, label: "Bookmark all tabs" });
    }
  }
  if (eng && !t.agent) for (const a of engineActions(t, eng)) out.push({ id: a.id, label: a.label });
  if (inspect && !t.sleeping && /^https?:/i.test(t.url)) out.push({ id: "inspect", label: "Inspect page" });
  out.push({ id: "splitTab", label: "Open in split pane" }, { id: "windowTab", label: "Open in new window" });
  // A refused (or never confirmed) request is offered again for the same state; the toggle stays to change one's mind.
  if (mute?.state === "failed") out.push({ id: "retryMute", label: mute.muted ? "Try muting again" : "Try unmuting again" });
  // Pause or resume the sound, offered only for a page this view runs that plays sound or that Mini paused (media.ts).
  if (media === "playing") out.push({ id: "pauseMedia", label: "Pause" });
  else if (media === "paused") out.push({ id: "playMedia", label: "Play" });
  out.push({ id: t.muted ? "unmute" : "mute", label: t.muted ? "Unmute tab" : "Mute tab" });
  // `siteMute` is whether the tab's site is muted; the caller leaves it out for a page with no site, so no row then.
  if (siteMute !== undefined && !t.private && !t.agent) out.push({ id: siteMute ? "unmuteSite" : "muteSite", label: siteMute ? "Unmute this site" : "Mute this site" });
  out.push({ id: "duplicate", label: "Duplicate" });
  if (!t.sleeping && t.id !== s.activeId && !t.agent && !t.snoozedUntil) out.push({ id: "sleep", label: "Put to sleep" });
  if (closedCount >= REOPEN_ALL_MIN && !t.private) out.push({ id: REOPEN_ALL_ACTION, label: "Reopen closed tabs" });
  if (reopenGroup && !t.private) out.push(reopenGroup);
  if (tidyReady && !t.private && !t.agent) out.push({ id: TIDY_ACTION, label: "Tidy inactive tabs" });
  if (compare) out.push({ id: COMPARE_ACTION, label: "Compare pages" });
  if (closeGroup && !t.private && !t.agent) out.push({ id: CLOSE_GROUP_ACTION, label: "Close group", destructive: true });
  out.push({ id: "close", label: "Close tab", destructive: true });
  return fitActions(out);
}

/** Id lookups for one state, built once per `buildEntries` so each entry is O(1) instead of a scan of every tab. */
export interface StateIndex { tabs: ReadonlyMap<string, Tab>; groups: ReadonlyMap<string, Group> }

const stateIndexCache = new WeakMap<readonly Tab[], Map<string, Tab>>();
const groupIndexCache = new WeakMap<readonly Group[], Map<string, Group>>();

function tabMapOf(tabs: readonly Tab[]): Map<string, Tab> {
  let m = stateIndexCache.get(tabs);
  if (!m) {
    m = new Map();
    for (const t of tabs) m.set(t.id, t);
    stateIndexCache.set(tabs, m);
  }
  return m;
}

function groupMapOf(groups: readonly Group[]): Map<string, Group> {
  let m = groupIndexCache.get(groups);
  if (!m) {
    m = new Map();
    for (const g of groups) m.set(g.id, g);
    groupIndexCache.set(groups, m);
  }
  return m;
}

export const indexState = (s: TabsState): StateIndex => ({
  tabs: tabMapOf(s.tabs),
  groups: groupMapOf(s.groups),
});

/** Whether a tab can be one of the pages set side by side: the same rule as compareOpen.ts `mayCompare`. */
const offersCompare = (t: Tab, on: boolean | undefined) => !!on && !t.private && !t.agent && !t.peek && !t.snoozedUntil && isWebUrl(t.url);

/** Whether a tab's menu offers "Close group": its group is one the shell said can be closed whole, and it is an ordinary tab. */
const offersCloseGroup = (t: Tab, closeGroups: EntryEnv["closeGroups"]) => !!t.group && !t.private && !t.agent && !!closeGroups?.has(t.group);

export function tabToEntry(t: Tab, s: TabsState, index: number, env: EntryEnv, ix: StateIndex = indexState(s), copy?: CopyLinkRows): SidebarEntry {
  const g = t.group ? ix.groups.get(t.group) : undefined;
  const parent = t.parentId && t.parentId !== t.id && ix.tabs.has(t.parentId) ? t.parentId : undefined;
  const e: SidebarEntry = {
    id: t.id,
    kind: "tab",
    // A private tab's address and title never leave the Browser: the host stores entries on disk.
    title: t.private ? "Private tab" : cut(pageTitle(t), 200),
    order: index,
    openedAt: t.openedAt ?? t.lastActive,
    lastActiveAt: t.lastActive,
    actions: tabActions(t, s, env.engines, !!env.inspect?.(t.id), env.mute?.[t.id], env.closedCount, env.siteMuted?.(t), env.tidyReady === true, true, copy, offersCloseGroup(t, env.closeGroups), reopenGroupRow(env.reopenGroup), env.media?.[t.id], offersCompare(t, env.compare), t.group ? env.shareGroups?.get(t.group) : undefined, env.openLinks === true),
  };
  const mute = env.mute?.[t.id];
  const owner = env.owners?.[t.id];
  const engine = engineByIdFrom(env.engines?.engines, owner?.engine ?? env.engines?.effective(t.id));
  // Named only when it is not the engine new tabs open in, so a person's own choice of engine marks nothing. Mini draws it as a dot,
  // and only while tabs in two engines are open.
  const usual = engineByIdFrom(env.engines?.engines, env.engines?.current);
  if (engine && (usual ? engine.id !== usual.id : !engine.builtIn)) e.badge = shortName(engine);
  if (owner) e.ownerInstance = owner.instance;
  if (t.private) e.subtitle = "Private";
  else {
    const trimmed = t.url.trim();
    if (/^(https?:\/\/|about:|file:\/\/|mini:)/i.test(trimmed) && !/[\s\u0000-\u001f\u007f]/.test(trimmed)) {
      e.url = cut(trimmed, 2000);
    }
    const host = hostOf(t.url);
    const real = t.sleeping || !validIcon(owner?.icon) ? (host ? env.icons?.[host] : undefined) : owner.icon;
    e.icon = validIcon(real) ? real : fallbackIcon(t.url, { title: t.title });
  }
  if (t.private) e.icon = fallbackIcon(t.url, { private: true });
  if (t.agent && !e.subtitle) e.subtitle = t.control === "person" ? "Agent · you took over" : "Agent";
  else if (t.sleeping && !e.subtitle) e.subtitle = "Sleeping";
  if (mute) e.subtitle = e.subtitle ? `${e.subtitle} · ${muteNote(mute)}` : muteNote(mute);
  if (isAway(t)) e.subtitle = e.subtitle ? `Away from ${placeName(t)} · ${e.subtitle}` : `Away from ${placeName(t)}`;
  else if (isMoved(t)) e.subtitle = e.subtitle ? `Your spot here moved · ${e.subtitle}` : "Your spot here moved";
  if (g && !t.private) e.group = { id: g.id, title: cut(g.name, 80), color: g.color };
  if (parent) e.parentId = parent;
  // Kin: a tab opened from another tab (a pop-up, a link to a new tab, an agent's new tab) says which one. Ids only, and
  // never for a private tab or towards one: the other side of a link must be a row anyone may see.
  const opener = parent ? ix.tabs.get(parent) : undefined;
  // An agent tab also names the chat whose run opened it (`found`, core/kinFound.ts), after its opener.
  const found = foundLinkOf(t);
  // A tab opened from a link in another app (`open.url`) names that app's row, as `opened` with its app (core/kinOpened.ts).
  const openedBy = openedByLinkOf(t);
  // A copy Passing paper's Copy opened names the tab it copied (`forked`), while that tab is open and neither is private.
  const original = t.forkedFrom && t.forkedFrom !== t.id ? ix.tabs.get(t.forkedFrom) : undefined;
  const from: KinLink[] = [
    ...(original && !t.private && !t.agent && !original.private ? [{ rel: "forked" as const, id: original.id }] : []),
    ...(opener && !t.private && !opener.private ? [{ rel: "opened" as const, id: opener.id }] : []),
    ...(openedBy ? [openedBy] : []),
    ...(found ? [found] : []),
  ];
  if (from.length) e.from = from;
  if (t.pinned) e.pinned = true;
  if (t.snoozedUntil) e.snoozedUntil = t.snoozedUntil;
  if (t.snoozeRepeat) e.snoozeRepeat = t.snoozeRepeat;
  if (t.snoozedUntil && t.snoozeChange) e.snoozeChange = { latest: t.snoozeChange.latest };
  const state: NonNullable<SidebarEntry["state"]> = {};
  if (env.activeId === t.id && !t.snoozedUntil) state.active = true;
  if (owner?.loading ?? env.loading?.has(t.id)) state.loading = true;
  // Hidden only once the mute is applied: a pending or failed mute still plays, and saying otherwise would mislead.
  if ((owner?.audible ?? env.audible?.has(t.id)) && !(t.muted && !mute)) state.audible = true;
  // Sharing is a safety signal: the mute does not hide it.
  if (owner?.sharing ?? env.sharing?.has(t.id)) state.sharing = true;
  if (t.agent) state.agent = true;
  // A permission card waits on this tab: the badge says so and the subtitle starts with who asks for what (CONTRACT § 3.4).
  const asking = owner ? owner.asking : env.asking?.[t.id];
  if (asking) {
    state.badge = ASKING_BADGE;
    e.subtitle = cut(e.subtitle ? `${asking} · ${e.subtitle}` : asking, 200);
  }
  if (Object.keys(state).length) e.state = state;
  return withChanged(e, !!env.changed?.has(t.id) && !t.private && !t.agent && !t.snoozedUntil);
}

/**
 * A tab's row with, or without, the mark that its page changed since the person looked. The row says only that: a tab's row is not a
 * private one, so what changed, which is the page's own words, is not on it. A waiting question keeps its place as the first words.
 */
function withChanged(e: SidebarEntry, on: boolean): SidebarEntry {
  if (!!e.state?.unread === on) return e;
  const { unread: _u, ...state } = e.state ?? {};
  const { subtitle, state: _s, ...rest } = e;
  if (on) return { ...rest, state: { ...state, unread: true }, subtitle: state.badge === ASKING_BADGE || !subtitle ? subtitle ?? CHANGED : cut(`${CHANGED} · ${subtitle}`, 200) };
  const said = subtitle === CHANGED ? "" : subtitle?.startsWith(`${CHANGED} · `) ? subtitle.slice(CHANGED.length + 3) : subtitle;
  return { ...rest, ...(said ? { subtitle: said } : {}), ...(Object.keys(state).length ? { state } : {}) };
}

/** Cache built entries and serialized bodies per Tab object when all entry inputs are unchanged. */
interface CachedTabEntry {
  index: number;
  active: boolean;
  isStateActive: boolean;
  loading: boolean;
  audible: boolean;
  sharing: boolean;
  asking: string | undefined;
  mute: TabMuteStatus | undefined;
  ownerInstance: string | undefined;
  ownerEngine: string | undefined;
  ownerIcon: string | undefined;
  group: Group | undefined;
  groupsRef: readonly Group[];
  groupsInUse: readonly Group[];
  parent: string | undefined;
  openerPrivate: boolean | undefined;
  originalId: string | undefined;
  originalPrivate: boolean | undefined;
  iconsRef: EntryEnv["icons"];
  icon: string | undefined;
  enginesList: EngineMenuCtx["engines"] | undefined;
  enginesCurrent: string | undefined;
  enginesRules: EngineMenuCtx["rules"] | undefined;
  effectiveEngine: string | undefined;
  inspect: boolean;
  reopenAll: boolean;
  tidyReady: boolean;
  closeGroup: boolean;
  shareGroup: string | undefined;
  compare: boolean;
  openLinks: boolean;
  /** The "Reopen group" row's id and label as one string ("" for none), so an equal offer keeps the entry. */
  reopenGroup: string;
  copyAll: boolean;
  copyGroup: boolean;
  siteMute: boolean | undefined;
  media: "playing" | "paused" | undefined;
  changed: boolean;
  entry: SidebarEntry;
  thumb: string | undefined;
  withThumb: SidebarEntry | undefined;
}
const tabEntryCache = new WeakMap<Tab, CachedTabEntry>();
const entryBodyJson = new WeakMap<SidebarEntry, string>();
const entrySentCache = new WeakMap<SidebarEntry, SentEntry>();

interface HoistedEnv {
  readonly env: EntryEnv;
  readonly activeId: string | null | undefined;
  readonly stateActiveId: string | null;
  readonly groupsRef: readonly Group[];
  readonly hasGroups: boolean;
  readonly groupsInUse: readonly Group[];
  readonly owners: EntryEnv["owners"];
  readonly mute: EntryEnv["mute"];
  readonly loading: ReadonlySet<string> | undefined;
  readonly audible: ReadonlySet<string> | undefined;
  readonly sharing: ReadonlySet<string> | undefined;
  readonly asking: EntryEnv["asking"];
  readonly inspect: EntryEnv["inspect"];
  readonly icons: EntryEnv["icons"];
  readonly eng: EngineMenuCtx | undefined;
  readonly enginesList: EngineMenuCtx["engines"] | undefined;
  readonly enginesCurrent: string | undefined;
  readonly enginesRules: EngineMenuCtx["rules"] | undefined;
  readonly closedCount: number;
  readonly tidyReady: boolean;
  readonly closeGroups: EntryEnv["closeGroups"];
  readonly shareGroups: EntryEnv["shareGroups"];
  readonly compare: boolean;
  readonly openLinks: boolean;
  readonly reopenGroup: string;
  readonly copy: CopyLinkFlags;
  readonly siteMuted: EntryEnv["siteMuted"];
  readonly changed: EntryEnv["changed"];
  readonly media: EntryEnv["media"];
}

const reopenGroupKey = (offer: EntryEnv["reopenGroup"]) => { const r = reopenGroupRow(offer); return r ? `${r.id}\n${r.label}` : ""; };

function hoistEnv(s: TabsState, env: EntryEnv): HoistedEnv {
  const eng = env.engines;
  return {
    env,
    activeId: env.activeId,
    stateActiveId: s.activeId,
    groupsRef: s.groups,
    hasGroups: s.groups.length > 0,
    groupsInUse: groupsInUse(s),
    owners: env.owners,
    mute: env.mute,
    loading: env.loading && env.loading.size > 0 ? env.loading : undefined,
    audible: env.audible && env.audible.size > 0 ? env.audible : undefined,
    sharing: env.sharing && env.sharing.size > 0 ? env.sharing : undefined,
    asking: env.asking,
    inspect: env.inspect,
    icons: env.icons,
    eng,
    enginesList: eng?.engines,
    enginesCurrent: eng?.current,
    enginesRules: eng?.rules,
    closedCount: env.closedCount ?? 0,
    tidyReady: env.tidyReady === true,
    closeGroups: env.closeGroups,
    shareGroups: env.shareGroups,
    compare: env.compare === true,
    openLinks: env.openLinks === true,
    reopenGroup: reopenGroupKey(env.reopenGroup),
    copy: copyLinkFlags(s),
    siteMuted: env.siteMuted,
    media: env.media,
    changed: env.changed,
  };
}

/** Build an entry for `t`, reusing the previous SidebarEntry (and cached body JSON) when nothing it reads changed. */
function cachedTabToEntry(t: Tab, s: TabsState, index: number, h: HoistedEnv, ix: StateIndex, tabsList?: readonly Tab[]): SidebarEntry {
  const prev = tabEntryCache.get(t);
  const tid = t.id;
  const g = h.hasGroups && t.group ? ix.groups.get(t.group) : undefined;
  const needTabMap = (t.parentId && t.parentId !== tid) || (t.forkedFrom && t.forkedFrom !== tid);
  if (needTabMap && !ix.tabs.size && tabsList) ix.tabs = tabMapOf(tabsList);
  const tabMap = ix.tabs;
  const opener = t.parentId && t.parentId !== tid ? tabMap.get(t.parentId) : undefined;
  const parent = opener ? (t.parentId ?? undefined) : undefined;
  const original = t.forkedFrom && t.forkedFrom !== tid ? tabMap.get(t.forkedFrom) : undefined;
  const owner = h.owners ? h.owners[tid] : undefined;
  const ownerInstance = owner?.instance;
  const ownerEngine = owner?.engine;
  const ownerIcon = owner?.icon;
  const mute = h.mute ? h.mute[tid] : undefined;
  const active = h.activeId === tid && !t.snoozedUntil;
  const isStateActive = tid === h.stateActiveId;
  const loading = Boolean(owner?.loading ?? (h.loading ? h.loading.has(tid) : false));
  const audible = Boolean((owner?.audible ?? (h.audible ? h.audible.has(tid) : false)) && !(t.muted && !mute));
  const sharing = Boolean(owner?.sharing ?? (h.sharing ? h.sharing.has(tid) : false));
  const asking = owner ? owner.asking : (h.asking ? h.asking[tid] : undefined);
  const inspect = h.inspect ? !!h.inspect(tid) : false;
  const effectiveEngine = h.eng ? h.eng.effective(tid) : undefined;
  const reopenAll = h.closedCount >= REOPEN_ALL_MIN && !t.private;
  const tidyReady = h.tidyReady && !t.private && !t.agent;
  const closeGroup = offersCloseGroup(t, h.closeGroups);
  const shareGroup = t.group ? h.shareGroups?.get(t.group) : undefined;
  const reopenGroup = t.private ? "" : h.reopenGroup;
  const copyAllowed = !t.private && !t.agent;
  const copyAll = copyAllowed && h.copy.all;
  const copyGroup = copyAllowed && !!t.group && h.copy.groups.has(t.group);
  const siteMute = h.siteMuted ? h.siteMuted(t) : undefined;
  const media = h.media ? h.media[tid] : undefined;
  const changed = h.changed ? h.changed.has(tid) : false;

  let icon: string | undefined;
  let sameIcon = false;
  if (prev && prev.iconsRef === h.icons) {
    icon = prev.icon;
    sameIcon = true;
  } else if (!h.icons) {
    icon = undefined;
    sameIcon = !!prev && prev.icon === undefined;
  } else {
    const host = t.private ? "" : hostOf(t.url);
    icon = host ? h.icons[host] : undefined;
    sameIcon = !!prev && prev.icon === icon;
  }

  if (
    prev &&
    sameIcon &&
    prev.active === active &&
    prev.isStateActive === isStateActive &&
    prev.loading === loading &&
    prev.audible === audible &&
    prev.sharing === sharing &&
    prev.asking === asking &&
    prev.mute === mute &&
    prev.ownerInstance === ownerInstance &&
    prev.ownerEngine === ownerEngine &&
    prev.ownerIcon === ownerIcon &&
    prev.group === g &&
    prev.groupsRef === h.groupsRef &&
    prev.groupsInUse === h.groupsInUse &&
    prev.parent === parent &&
    prev.openerPrivate === opener?.private &&
    prev.originalId === original?.id &&
    prev.originalPrivate === original?.private &&
    prev.enginesList === h.enginesList &&
    prev.enginesCurrent === h.enginesCurrent &&
    prev.enginesRules === h.enginesRules &&
    prev.effectiveEngine === effectiveEngine &&
    prev.inspect === inspect &&
    prev.reopenAll === reopenAll &&
    prev.tidyReady === tidyReady &&
    prev.closeGroup === closeGroup &&
    prev.shareGroup === shareGroup &&
    prev.compare === h.compare &&
    prev.openLinks === h.openLinks &&
    prev.reopenGroup === reopenGroup &&
    prev.copyAll === copyAll &&
    prev.copyGroup === copyGroup &&
    prev.siteMute === siteMute &&
    prev.media === media &&
    prev.changed === changed
  ) {
    prev.iconsRef = h.icons;
    // A tab opened, closed or moved above this one: only its place in the list is new, so the row is not made again.
    if (prev.index !== index) {
      const moved: SidebarEntry = { ...prev.entry, order: index };
      const body = entryBodyJson.get(prev.entry);
      if (body !== undefined) entryBodyJson.set(moved, body);
      prev.index = index;
      prev.entry = moved;
      prev.thumb = prev.withThumb = undefined;
    }
    return prev.entry;
  }

  const copyRows: CopyLinkRows = { all: copyAll, group: copyGroup };
  const entry = tabToEntry(t, s, index, h.env, needTabMap ? { tabs: tabMap, groups: ix.groups } : ix, copyRows);
  tabEntryCache.set(t, {
    index, active, isStateActive, loading, audible, sharing, asking, mute, ownerInstance, ownerEngine, ownerIcon,
    group: g, groupsRef: h.groupsRef, groupsInUse: h.groupsInUse, parent, openerPrivate: opener?.private,
    originalId: original?.id, originalPrivate: original?.private,
    iconsRef: h.icons, icon, enginesList: h.enginesList, enginesCurrent: h.enginesCurrent, enginesRules: h.enginesRules, effectiveEngine,
    inspect, reopenAll, tidyReady, closeGroup, shareGroup, compare: h.compare, openLinks: h.openLinks, reopenGroup, copyAll, copyGroup, siteMute, media, changed, entry, thumb: undefined, withThumb: undefined,
  });
  return entry;
}

const engineIndexCache = new WeakMap<readonly NonNullable<EntryEnv["engines"]>["engines"][number][], Map<string, NonNullable<EntryEnv["engines"]>["engines"][number]>>();
function engineByIdFrom(list: NonNullable<EntryEnv["engines"]>["engines"] | undefined, id: string | undefined) {
  if (!list || !id) return undefined;
  let m = engineIndexCache.get(list);
  if (!m) {
    m = new Map();
    for (let i = 0; i < list.length; i++) { const eng = at(list, i); m.set(eng.id, eng); }
    engineIndexCache.set(list, m);
  }
  return m.get(id);
}

/** Memoize the >MAX_ENTRIES selection when only non-ranking fields (e.g. title, url, loading, muted) changed. */
let lastCapSrc: readonly Tab[] | null = null;
let lastCapActive: string | null | undefined = null;
let lastCapNowBucket = -1;
let lastCapOut: Tab[] | null = null;
let lastCapPos: Int32Array | null = null; // maps src index -> out index (-1 if excluded)
let lastCapOutSrcIdx: Int32Array | null = null; // maps out index -> src index (length <= MAX_ENTRIES)
let lastCapHadSnoozedIncluded = false;
let scratchMask = new Uint8Array(0);
let scratchIdx = new Int32Array(0);
let scratchKeys = new Float64Array(0);

/** In-place Hoare Quickselect: partitions `indices[0..len)` so the `k` entries with highest `keys[i]` sit in `0..k`. O(N) average. */
function selectTopKDescending(indices: Int32Array, keys: Float64Array, len: number, k: number): void {
  let lo = 0;
  let hi = len - 1;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    const pivot = at(keys, at(indices, mid));
    let i = lo;
    let j = hi;
    while (i <= j) {
      while (at(keys, at(indices, i)) > pivot) i++;
      while (at(keys, at(indices, j)) < pivot) j--;
      if (i <= j) {
        const tmp = at(indices, i);
        indices[i] = at(indices, j);
        indices[j] = tmp;
        i++;
        j--;
      }
    }
    if (j < k - 1) lo = i;
    else if (i > k - 1) hi = j;
    else break;
  }
}

function selectTopTabs(tabs: readonly Tab[], activeId: string | null | undefined, now: number): readonly Tab[] {
  const nowBucket = Math.floor(now / 60_000);
  if (lastCapSrc && lastCapOut && lastCapPos && lastCapOutSrcIdx && lastCapNowBucket === nowBucket && lastCapSrc.length === tabs.length) {
    const delta = getSingleReplace(tabs);
    if (delta && delta.prev === lastCapSrc) {
      const a = delta.prevTab;
      const b = delta.nextTab;
      // 1. O(1) non-ranking single-tab update (~10 ns across 10,000+ tabs!)
      if (lastCapActive === activeId && a.id === b.id && a.pinned === b.pinned && a.snoozedUntil === b.snoozedUntil && a.lastActive === b.lastActive) {
        const pos = at(lastCapPos, delta.idx);
        lastCapSrc = tabs;
        if (pos >= 0) {
          const nextOut = lastCapOut.slice();
          nextOut[pos] = b;
          lastCapOut = nextOut;
        }
        return lastCapOut;
      }
      // 2. O(K=500) incremental tab-switch promotion (~2 µs regardless of whether 1,000, 10,000, or 100,000 tabs are open!)
      if (
        !lastCapHadSnoozedIncluded &&
        activeId === b.id &&
        a.id === b.id &&
        a.pinned === b.pinned &&
        !((b.snoozedUntil ?? 0) > now) &&
        b.lastActive >= a.lastActive &&
        lastCapOut.length === MAX_ENTRIES
      ) {
        // Find minimum regular tab in lastCapOut (excluding activeId) & check if old active stays above cutoff.
        let minOutIdx = -1;
        let minLa = Infinity;
        let oldActiveTab: Tab | null = null;
        for (let k = 0; k < MAX_ENTRIES; k++) {
          const t = at(lastCapOut, k);
          if (t.id === lastCapActive) oldActiveTab = t;
          if (!t.pinned && !((t.snoozedUntil ?? 0) > now) && t.id !== activeId) {
            if (t.lastActive < minLa) {
              minLa = t.lastActive;
              minOutIdx = k;
            }
          }
        }
        const oldActiveSafe = !oldActiveTab || oldActiveTab.pinned || oldActiveTab.id === activeId || oldActiveTab.lastActive > minLa;
        if (oldActiveSafe && minOutIdx >= 0) {
          const curPos = at(lastCapPos, delta.idx);
          if (curPos >= 0) {
            // Already inside the top 500: O(1) update!
            const nextOut = lastCapOut.slice();
            nextOut[curPos] = b;
            lastCapSrc = tabs;
            lastCapActive = activeId;
            lastCapOut = nextOut;
            return nextOut;
          }
          // Not yet in top 500: evict `minOutIdx` and insert `b` in tab order (O(500), never touches the other 9,500 tabs!).
          const victimSrcIdx = at(lastCapOutSrcIdx, minOutIdx);
          lastCapPos[victimSrcIdx] = -1;
          const nextOut = new Array<Tab>(MAX_ENTRIES);
          const nextSrcIdx = new Int32Array(MAX_ENTRIES);
          let w = 0;
          let inserted = false;
          for (let k = 0; k < MAX_ENTRIES; k++) {
            if (k === minOutIdx) continue;
            const sIdx = at(lastCapOutSrcIdx, k);
            if (!inserted && delta.idx < sIdx) {
              nextOut[w] = b;
              nextSrcIdx[w] = delta.idx;
              lastCapPos[delta.idx] = w;
              w++;
              inserted = true;
            }
            nextOut[w] = at(lastCapOut, k);
            nextSrcIdx[w] = sIdx;
            lastCapPos[sIdx] = w;
            w++;
          }
          if (!inserted) {
            nextOut[w] = b;
            nextSrcIdx[w] = delta.idx;
            lastCapPos[delta.idx] = w;
          }
          lastCapSrc = tabs;
          lastCapActive = activeId;
          lastCapOut = nextOut;
          lastCapOutSrcIdx = nextSrcIdx;
          return nextOut;
        }
      }
    } else if (lastCapActive === activeId) {
      let sameRank = true;
      let nextOut: Tab[] | null = null;
      for (let i = 0; i < tabs.length; i++) {
        const a = at(lastCapSrc, i);
        const b = at(tabs, i);
        if (a === b) continue;
        if (a.id !== b.id || a.pinned !== b.pinned || a.snoozedUntil !== b.snoozedUntil || a.lastActive !== b.lastActive) {
          sameRank = false;
          break;
        }
        const pos = at(lastCapPos, i);
        if (pos >= 0) {
          if (!nextOut) nextOut = lastCapOut.slice();
          nextOut[pos] = b;
        }
      }
      if (sameRank) {
        lastCapSrc = tabs;
        if (nextOut) lastCapOut = nextOut;
        return lastCapOut;
      }
    }
  }

  // O(N) bucket + Hoare Quickselect using reusable typed-array scratch buffers (zero 10,000-element GC churn).
  const n = tabs.length;
  if (scratchMask.length < n) scratchMask = new Uint8Array(n);
  else scratchMask.fill(0, 0, n);
  if (scratchKeys.length < n) scratchKeys = new Float64Array(n);
  const keepMask = scratchMask;
  const pinned: number[] = [];
  const regular: number[] = [];
  const snoozedPinned: number[] = [];
  const snoozedRegular: number[] = [];
  let remaining = MAX_ENTRIES;

  for (let i = 0; i < n; i++) {
    const t = at(tabs, i);
    if (t.id === activeId) {
      keepMask[i] = 1;
      remaining--;
    } else if ((t.snoozedUntil ?? 0) > now) {
      if (t.pinned) snoozedPinned.push(i);
      else snoozedRegular.push(i);
    } else if (t.pinned) {
      pinned.push(i);
    } else {
      regular.push(i);
    }
  }

  const pickBucket = (bucket: number[]) => {
    const blen = bucket.length;
    if (remaining <= 0 || blen === 0) return;
    if (blen <= remaining) {
      for (let i = 0; i < blen; i++) keepMask[at(bucket, i)] = 1;
      remaining -= blen;
      return;
    }
    if (scratchIdx.length < blen) scratchIdx = new Int32Array(blen);
    const indices = scratchIdx;
    const keys = scratchKeys;
    for (let i = 0; i < blen; i++) {
      const idx = at(bucket, i);
      indices[i] = idx;
      keys[idx] = at(tabs, idx).lastActive;
    }
    selectTopKDescending(indices, keys, blen, remaining);
    for (let i = 0; i < remaining; i++) keepMask[at(indices, i)] = 1;
    remaining = 0;
  };

  pickBucket(pinned);
  pickBucket(regular);
  const hadSnoozed = remaining > 0 && (snoozedPinned.length > 0 || snoozedRegular.length > 0);
  pickBucket(snoozedPinned);
  pickBucket(snoozedRegular);

  const outLen = MAX_ENTRIES - remaining;
  const out: Tab[] = new Array<Tab>(outLen);
  const outSrcIdx = new Int32Array(outLen);
  const pos = lastCapPos && lastCapPos.length === n ? lastCapPos : new Int32Array(n);
  let outIdx = 0;
  for (let i = 0; i < n; i++) {
    if (keepMask[i]) {
      pos[i] = outIdx;
      outSrcIdx[outIdx] = i;
      out[outIdx++] = at(tabs, i);
    } else {
      pos[i] = -1;
    }
  }
  lastCapSrc = tabs;
  lastCapActive = activeId;
  lastCapNowBucket = nowBucket;
  lastCapOut = out;
  lastCapPos = pos;
  lastCapOutSrcIdx = outSrcIdx;
  lastCapHadSnoozedIncluded = hadSnoozed;
  return out;
}

const EMPTY_TAB_MAP: ReadonlyMap<string, Tab> = new Map();

interface SmallEntryDelta {
  readonly next: readonly SidebarEntry[];
  readonly prev: readonly SidebarEntry[];
  readonly changed: readonly SidebarEntry[];
  readonly removedIds: readonly string[];
}
let lastBuiltEntries: SidebarEntry[] | null = null;
let lastSmallDelta: SmallEntryDelta | null = null;
const sentEntriesSource = new WeakMap<SentEntries, readonly SidebarEntry[]>();

const accentCache = new WeakMap<SidebarEntry, { hex: string; entry: SidebarEntry }>();

/**
 * The entry with the page's colour on it. The same entry and colour give the same object back, so `diffEntries` sees no change.
 * The cached JSON body of `e` is left behind on purpose: it was made without the colour.
 */
function withAccent(e: SidebarEntry, raw: string): SidebarEntry {
  const hex = accentHex(raw);
  if (hex === undefined) return e;
  const hit = accentCache.get(e);
  if (hit && hit.hex === hex) return hit.entry;
  const entry: SidebarEntry = { ...e, accent: hex };
  accentCache.set(e, { hex, entry });
  return entry;
}

const motionCache = new WeakMap<SidebarEntry, SidebarEntry>();
/** The row of the tab in front with its site's moving icon. A sleeping tab's page is closed, and a private one never says its site. */
function withMotion(e: SidebarEntry, t: Tab, moving: EntryEnv["moving"]): SidebarEntry {
  const iconMotion = t.private || t.sleeping ? undefined : moving?.[hostOf(t.url)];
  if (!iconMotion) return e;
  const hit = motionCache.get(e);
  if (hit?.iconMotion === iconMotion) return hit;
  const entry: SidebarEntry = { ...e, iconMotion };
  motionCache.set(e, entry);
  return entry;
}

/** All entries, in tab order. Thumbnails are attached within a size budget (the active tab never gets one: it is on screen). */
export function buildEntries(s: TabsState, env: EntryEnv): SidebarEntry[] {
  let tabs: readonly Tab[] = s.tabs;
  if (tabSummary(s.tabs).hasPeek) {
    for (let i = 0; i < s.tabs.length; i++) {
      const t = at(s.tabs, i);
      if (t.peek && t.id === env.activeId) {
        env = { ...env, activeId: t.parentId };
        break;
      }
    }
    tabs = s.tabs.filter((t) => !t.peek);
  }
  if (tabs.length > MAX_ENTRIES) {
    tabs = selectTopTabs(tabs, env.activeId, env.now);
  }
  // Build the id -> Tab map lazily only if a tab references parentId or forkedFrom.
  const ix: StateIndex = { tabs: EMPTY_TAB_MAP, groups: groupMapOf(s.groups) };
  const h = hoistEnv(s, env);
  const entries = new Array<SidebarEntry>(tabs.length);
  const thumbs = env.thumbs;
  const withThumb: number[] | undefined = thumbs ? [] : undefined;
  for (let index = 0; index < tabs.length; index++) {
    const tab = at(tabs, index);
    const entry = cachedTabToEntry(tab, s, index, h, ix, tabs);
    entries[index] = entry;
    if (withThumb && thumbs?.[entry.id]) withThumb.push(index);
  }
  let budget = MAX_THUMBS_BYTES;
  if (thumbs && withThumb) {
    if (withThumb.length > 1) {
      withThumb.sort((a, b) => (entries[b]?.lastActiveAt ?? 0) - (entries[a]?.lastActiveAt ?? 0));
    }
    for (const idx of withThumb) {
      const e = entries[idx];
      const tab = tabs[idx];
      if (!e || !tab) continue;
      const th = thumbs[e.id];
      if (!th || tab.private || e.state?.active || th.length > MAX_THUMB || !th.startsWith("data:image/") || th.length > budget) continue;
      budget -= th.length;
      const cached = tabEntryCache.get(tab);
      if (cached && cached.entry === e && cached.thumb === th && cached.withThumb) {
        entries[idx] = cached.withThumb;
      } else {
        const wrapped: SidebarEntry = { ...e, thumbnail: th };
        const body = entryBodyJson.get(e);
        if (body !== undefined) entryBodyJson.set(wrapped, body);
        if (cached && cached.entry === e) {
          cached.thumb = th;
          cached.withThumb = wrapped;
        }
        entries[idx] = wrapped;
      }
    }
  }
  const accents = env.accents;
  if (accents) {
    for (let index = 0; index < tabs.length; index++) {
      const tab = at(tabs, index);
      if (!tab.pinned || tab.private || tab.agent) continue;
      const hex = accents[tab.id];
      if (hex !== undefined) entries[index] = withAccent(at(entries, index), hex);
    }
  }
  const front = env.moving ? entries.findIndex((e) => e.state?.active) : -1;
  if (front >= 0) entries[front] = withMotion(at(entries, front), at(tabs, front), env.moving);
  // Record exact <=4-entry delta against the previous build (1-slot, never retained in a chain)
  // so diffEntries skips ~496–499 unchanged entries.
  const prev = lastBuiltEntries;
  lastSmallDelta = null;
  if (prev && prev.length === entries.length) {
    let changed: SidebarEntry[] | null = null;
    let removedIds: string[] | null = null;
    let tooMany = false;
    for (let i = 0; i < entries.length; i++) {
      const ne = at(entries, i);
      const pe = at(prev, i);
      if (ne !== pe) {
        if (!changed) changed = [];
        changed.push(ne);
        if (ne.id !== pe.id) {
          if (!removedIds) removedIds = [];
          removedIds.push(pe.id);
        }
        if (changed.length > 4) {
          tooMany = true;
          break;
        }
      }
    }
    if (!tooMany) {
      let clean = true;
      if (removedIds && changed) {
        for (let r = 0; r < removedIds.length; r++) {
          const rid = at(removedIds, r);
          for (let c = 0; c < changed.length; c++) {
            if (at(changed, c).id === rid) { clean = false; break; }
          }
          if (!clean) break;
        }
      }
      if (clean) {
        lastSmallDelta = { next: entries, prev, changed: changed ?? [], removedIds: removedIds ?? [] };
      }
    }
  }
  lastBuiltEntries = entries;
  return entries;
}

// ---------------------------------------------------------------- today's closed tabs (flows TAB-33, TAB-11)

/** The words a closed tab's entry carries; also what an older shell, which does not know `closed:` entries, shows under it. */
export const CLOSED_SUBTITLE = "Closed";
/** The one action on a closed tab's entry: open it again, the way Shift+Cmd+T does. */
export const REOPEN_ACTION = "reopen";
export const groupColor = (c: string) => (/^#[0-9a-f]{3}([0-9a-f]{3}([0-9a-f]{2})?)?$/i.test(c) || /^[a-z]{3,7}$/i.test(c) ? c : undefined);

/**
 * Today's closed tabs as sidebar entries (`closed:` ids), newest first, so the shell can list them in its Earlier fold and
 * say what was open at an hour of the day. Built from the closed ring only, which never holds a private tab, an agent tab or
 * a blank page; at most `room` of them, so live tabs and closed ones together stay within the host's limit.
 */
export function closedEntries(list: readonly ClosedTab[], env: { now: number; icons?: Readonly<Record<string, string>>; room?: number }): SidebarEntry[] {
  const room = Math.max(0, env.room ?? MAX_ENTRIES);
  return closedToday(list, env.now).slice(0, room).map(({ id, tab }) => {
    const host = hostOf(tab.url);
    const real = host ? env.icons?.[host] : undefined;
    // A pinned record is never put back into a group, so it carries none: the shell's rows match what reopening restores.
    const grouped = tab.pinned ? undefined : tab.group;
    const color = grouped ? groupColor(grouped.color) : undefined;
    const e: SidebarEntry = {
      id,
      kind: "tab",
      title: cut(pageTitle(tab), 200),
      subtitle: CLOSED_SUBTITLE,
      url: cut(tab.url, 2000),
      icon: validIcon(real) ? real : fallbackIcon(tab.url, { title: tab.title }),
      openedAt: tab.openedAt ?? tab.closedAt,
      lastActiveAt: tab.closedAt,
      actions: [{ id: REOPEN_ACTION, label: "Reopen tab" }],
    };
    if (grouped) e.group = { id: grouped.id, title: cut(grouped.name, 80), ...(color ? { color } : {}) };
    return e;
  });
}

/** The sidebar id of a watched page's row is `update:<watch id>`. */
const UPDATE_PREFIX = "update:";
/** The row that stands for the updates past the ones shown: it opens "Page updates", which lists them all. */
export const MORE_UPDATES_ID = "updates:more";
/** "Mark as seen" in the menu of a watched page's row. */
export const UPDATE_SEEN_ACTION = "updateSeen";
/** "Mark all as seen" there, while there is more than one: every page that changed, also those with an open tab. */
export const UPDATES_ALL_SEEN_ACTION = "updatesAllSeen";
/** What Mini lists the rows under, in the layouts that have a heading for them. */
const UPDATES_GROUP = { id: "updates", title: "Page updates" };
/** At most this many rows. */
export const UPDATE_ROWS_MAX = 3;

/** The watch a sidebar id stands for: its id, `null` for the row of all of them, undefined for any other row. */
export function updateOfRow(id: unknown): string | null | undefined {
  if (id === MORE_UPDATES_ID) return null;
  if (typeof id !== "string" || !id.startsWith(UPDATE_PREFIX)) return undefined;
  const own = id.slice(UPDATE_PREFIX.length);
  return isUpdateId(own) ? own : undefined;
}

/**
 * The rows of watched pages that changed and that no open tab shows (`placeUpdates().others`, newest first): the page's name and what
 * is new. At most `UPDATE_ROWS_MAX` rows; past that the last one counts the others. Nothing new, no row. Each is private, and says
 * no address, so all that a locked or shared screen shows is that there is something.
 */
export function updateEntries(others: readonly PageUpdate[], env: { icons?: Readonly<Record<string, string>>; room?: number } = {}): SidebarEntry[] {
  const max = Math.min(UPDATE_ROWS_MAX, Math.max(0, env.room ?? UPDATE_ROWS_MAX));
  const rows = others.length > max ? others.slice(0, Math.max(0, max - 1)) : others;
  const out = rows.map((u, order): SidebarEntry => {
    const host = hostOf(u.url);
    const real = host ? env.icons?.[host] : undefined;
    return {
      id: `${UPDATE_PREFIX}${u.id}`, kind: "item", private: true, title: updateTitle(u), subtitle: updateWhat(u),
      icon: validIcon(real) ? real : fallbackIcon(u.url, { title: u.title }),
      group: UPDATES_GROUP, openedAt: u.at, lastActiveAt: u.at, order, state: { unread: true },
      actions: [{ id: UPDATE_SEEN_ACTION, label: "Mark as seen" }, ...(others.length > 1 ? [{ id: UPDATES_ALL_SEEN_ACTION, label: "Mark all as seen" }] : [])],
    };
  });
  const left = others.length - rows.length;
  if (left > 0 && max > 0) {
    const at = others[rows.length]?.at;
    out.push({
      id: MORE_UPDATES_ID, kind: "item", private: true, title: `${left} more ${left === 1 ? "update" : "updates"}`, group: UPDATES_GROUP, order: rows.length,
      ...(at === undefined ? {} : { openedAt: at, lastActiveAt: at }), state: { unread: true },
      actions: [{ id: UPDATE_SEEN_ACTION, label: "Mark all as seen" }],
    });
  }
  return out;
}

/**
 * What to send so that the rows the host holds say what changed, for when no Browser view is open to publish them (the page watcher
 * runs in the worker). Only the marks and the rows of watched pages are touched; everything else stays as the view last sent it.
 */
export function updatePublish(held: readonly SidebarEntry[], placed: PlacedUpdates, icons?: Readonly<Record<string, string>>): { upsert: SidebarEntry[]; remove: string[] } {
  const tabs = held.filter((e) => e.kind === "tab" && !isClosedId(e.id));
  const old = new Map(held.filter((e) => updateOfRow(e.id) !== undefined).map((e) => [e.id, e]));
  const rows = updateEntries(placed.others, { icons, room: MAX_ENTRIES - (held.length - old.size) });
  const now = new Set(rows.map((e) => e.id));
  return {
    upsert: [
      ...tabs.flatMap((e) => { const next = withChanged(e, placed.tabs.has(e.id) && !e.state?.agent && !e.snoozedUntil); return next === e ? [] : [next]; }),
      ...rows,
    ],
    remove: [...old.keys()].filter((id) => !now.has(id)),
  };
}

/**
 * Compare image strings separately so each refresh avoids copying them into every row's JSON. The place is apart too: one tab opened
 * or closed near the top gives every row under it a new one, and nothing else about those rows is new.
 */
export interface SentEntry { body: string; order?: number; thumb?: string; icon?: string; motion?: string; badge?: string }
export type SentEntries = ReadonlyMap<string, SentEntry>;
/** A row whose place in the list is all that changed. The host keeps the rest of the row it holds (CONTRACT § 3.4). */
export interface EntryPlace { id: string; order: number }

function sentEntryOf(e: SidebarEntry): SentEntry {
  let sent = entrySentCache.get(e);
  if (sent === undefined || sent.thumb !== e.thumbnail || sent.icon !== e.icon || sent.motion !== e.iconMotion) {
    let body = entryBodyJson.get(e);
    if (body === undefined) {
      const { thumbnail: _t, icon: _i, iconMotion: _m, order: _o, ...rest } = e;
      body = JSON.stringify(rest);
      entryBodyJson.set(e, body);
    }
    sent = { body, order: e.order, thumb: e.thumbnail, icon: e.icon, motion: e.iconMotion, badge: e.badge };
    entrySentCache.set(e, sent);
  }
  return sent;
}

/** The host keeps a row's `badge` when an update leaves it out, so a tab back in the usual engine says an empty one. */
const withoutOldBadge = (e: SidebarEntry, was: SentEntry | undefined): SidebarEntry => (was?.badge && !e.badge ? { ...e, badge: "" } : e);

/** Adds to `out` what the host must be told of a row it was last sent as `was`; nothing when it holds the row as it is. */
function noteChange(e: SidebarEntry, was: SentEntry | undefined, sent: SentEntry, out: Pick<EntryChanges, "upsert" | "places">): void {
  if (was === sent) return;
  if (!was || was.body !== sent.body || was.thumb !== sent.thumb || was.icon !== sent.icon || was.motion !== sent.motion) out.upsert.push(withoutOldBadge(e, was));
  else if (was.order === sent.order) return;
  else if (sent.order === undefined) out.upsert.push(e);
  else out.places.push({ id: e.id, order: sent.order });
}

/** `upsert`: rows that are new or say something new. `places`: rows that only moved. `remove`: the ids that went. */
export interface EntryChanges { upsert: SidebarEntry[]; places: EntryPlace[]; remove: string[]; json: Map<string, SentEntry> }

/** What to send to move the host's copy of our entries from `prev` (what we sent, by id) to `next`. */
export function diffEntries(prev: SentEntries, next: SidebarEntry[]): EntryChanges {
  const upsert: SidebarEntry[] = [], places: EntryPlace[] = [], out = { upsert, places };
  // Fast-path for <=4-entry updates/switches on 500-entry capped lists (skips ~496–499 WeakMap/Map lookups and key scans).
  const delta = lastSmallDelta && lastSmallDelta.next === next ? lastSmallDelta : null;
  if (delta && sentEntriesSource.get(prev) === delta.prev && prev.size === next.length) {
    const json = new Map<string, SentEntry>(prev);
    const remove: string[] = [];
    for (let i = 0; i < delta.removedIds.length; i++) {
      const rid = at(delta.removedIds, i);
      if (json.delete(rid)) remove.push(rid);
    }
    for (let i = 0; i < delta.changed.length; i++) {
      const e = at(delta.changed, i);
      const sent = sentEntryOf(e);
      json.set(e.id, sent);
      noteChange(e, prev.get(e.id), sent, out);
    }
    sentEntriesSource.set(json, next);
    return { upsert, places, remove, json };
  }
  const json = new Map<string, SentEntry>();
  for (let i = 0; i < next.length; i++) {
    const e = at(next, i);
    const sent = sentEntryOf(e);
    json.set(e.id, sent);
    noteChange(e, prev.get(e.id), sent, out);
  }
  const remove: string[] = [];
  if (prev.size > json.size || upsert.length > 0 || prev.size !== json.size) {
    for (const id of prev.keys()) if (!json.has(id)) remove.push(id);
  }
  sentEntriesSource.set(json, next);
  return { upsert, places, remove, json };
}

// ---------------------------------------------------------------- commands

export class CommandError extends Error {
  constructor(public code: "invalid_input" | "not_found" | "conflict", message: string) { super(message); }
}

export type Effect =
  | { kind: "activate"; id: string }
  | { kind: "close"; id: string }
  | { kind: "duplicate"; id: string }
  | { kind: "mute"; id: string; muted: boolean }
  /** Keep (`on`) or forget the mute rule for the tab's site, and mute or unmute the site's ordinary tabs (siteMute.ts). */
  | { kind: "muteSite"; id: string; on: boolean }
  /** Send the tab's current mute state again: routed to the view that runs the page (`muteAsk`), whichever view asks. */
  | { kind: "retryMute"; id: string }
  /** Pause the tab's playing media (`play: false`) or start the media Mini paused (media.ts). */
  | { kind: "media"; id: string; play: boolean }
  | { kind: "splitTab" | "windowTab"; id: string }
  | { kind: "copyLink"; id: string; markdown?: boolean }
  /** Copy the addresses of several tabs (core/tabLinks.ts): `text` is built when the action is planned, `count` is how many lines it has. */
  | { kind: "copyLinks"; id: string; text: string; count: number }
  /** Bring back every tab this Browser view closed today (`reopenClosed`); the view reads the ring when it performs. */
  | { kind: "reopenClosedAll"; id: string }
  /** Close the inactive tabs in one step (`tidyTabs`); the view works out which when it performs, so a stale menu can't close the wrong ones. */
  | { kind: "tidyInactive"; id: string }
  /** Close every tab of a group in one step (`closeGroupTabs`); the view works out which when it performs, so a stale menu can't close the wrong ones. */
  | { kind: "bookmarkTabs"; id: string; groupId?: string }
  /** Put a group's pages on a board in Canvas; the view reads them again from its live tabs when it runs. */
  | { kind: "boardGroup"; id: string; groupId: string }
  /** Save this tab's page to Read later (../readLater.ts). */
  | { kind: "readLater"; id: string }
  /** Save every page of this tab's group to Read later. */
  | { kind: "readGroupLater"; id: string; groupId: string }
  | { kind: "closeGroup"; id: string; groupId: string }
  /** Ask what of a group the team should see (../teamGroups.ts). */
  | { kind: "shareGroup"; id: string; groupId: string }
  /** Ask when the pages of a group should open by themselves (../pageSets.ts). */
  | { kind: "pageSet"; id: string; groupId: string }
  /** A group was taken apart (`ungroup`): its tabs stay open. Only the words for the toast. */
  | { kind: "ungrouped"; id: string; name: string; count: number }
  /** Bring back the tabs of one closed group (`reopenSessionGroup`); the view reads the ring when it performs. */
  | { kind: "reopenGroup"; id: string; groupId: string }
  | { kind: "sleep"; id: string }
  | { kind: "snoozed"; id: string; until: number; quiet?: true }
  /** Open the Browser's own snooze picker for the tab (`SNOOZE_PICK`). */
  | { kind: "askSnooze"; id: string }
  /** The tab stopped repeating. Only the words for the toast. */
  | { kind: "stoppedRepeat"; id: string }
  | { kind: "takeover"; id: string }
  | { kind: "pause"; id: string }
  | { kind: "inspect"; id: string }
  | { kind: "resume"; id: string }
  /** Open the tab's address again in `engine` (CONTRACT § 3.6). */
  | { kind: "reopen"; id: string; engine: string }
  /** Pins as places: load the pinned tab's place (`url`) in it again, then bring the page back to its kept `spot`. */
  | { kind: "home"; id: string; url: string; spot?: Spot; placeId?: string }
  /** Pins as places: bring the page the tab is on (its place) back to the kept `spot` (one of the more places with `placeId`). */
  | { kind: "place"; id: string; spot: Spot; placeId?: string }
  /** Pins as places: read where the person is on the place's page and keep it; `quiet` when it rides on a pin; `add` keeps it as another place. */
  | { kind: "spot"; id: string; quiet?: boolean; add?: boolean }
  /** Save (or with null remove) the site rule for the tab's address. */
  | { kind: "siteRule"; id: string; engine: string | null };

export interface Plan {
  actions: TabAction[];
  effects: Effect[];
  /**
   * What the command answers besides `ok`: a stack from kin answers its new group's id and the tabs it holds; unpinning a place
   * or "Pin this page instead" answers `undo`, the action that brings the place back for a minute (`undoPlace`).
   */
  result?: { groupId?: string; ids?: string[]; undo?: string };
}

const str = (v: unknown, what: string, max = 200): string => {
  if (typeof v !== "string" || !v || v.length > max) throw new CommandError("invalid_input", `${what} must be a text of 1 to ${max} characters.`);
  return v;
};
const findTab = (s: TabsState, id: string) => {
  const t = s.tabs.find((x) => x.id === id);
  if (!t) throw new CommandError("not_found", "That tab is no longer open.");
  return t;
};

export interface PlanEnv { now: number; uid(prefix: string): string }

/** Turn a sidebar command (`sidebar.activate` …) into tab actions plus effects the UI performs. Throws `CommandError`. */
export function planCommand(s: TabsState, name: string, args: unknown, env: PlanEnv): Plan {
  const a = (args && typeof args === "object" ? args : {}) as Record<string, unknown>;
  switch (name) {
    case "sidebar.activate": {
      const t = findTab(s, str(a.id, "id"));
      return { actions: [{ type: "activate", id: t.id, now: env.now }], effects: [{ kind: "activate", id: t.id }] };
    }
    case "sidebar.close": {
      const t = findTab(s, str(a.id, "id"));
      return { actions: [], effects: [{ kind: "close", id: t.id }] };
    }
    case "sidebar.snooze": {
      const t = findTab(s, str(a.id, "id"));
      const change = a.change === true;
      // Until the page changes, with no latest day: a year on, so that no page is away for good.
      const until = change && a.until == null ? env.now + OPEN_ENDED_MS : validSnoozeUntil(a.until, env.now);
      if (until == null) throw new CommandError("invalid_input", "until must be a time in the future (milliseconds), within a year.");
      const repeat = a.repeat === undefined || a.repeat === null ? a.repeat : readRepeat(a.repeat);
      if (repeat === null && a.repeat !== null) throw new CommandError("invalid_input", "repeat must be a time and the days it comes back on.");
      if (repeat && (t.private || t.agent)) throw new CommandError("conflict", "Only your own tabs that are not private can come back again and again.");
      if (change && repeat) throw new CommandError("invalid_input", "A page comes back when it changes or on a repeat, not both.");
      return snoozePlan(t, until, env, a.quiet === true, repeat, change ? { latest: a.until != null } : undefined);
    }
    case "sidebar.move": {
      const t = findTab(s, str(a.id, "id"));
      const act: Extract<TabAction, { type: "moveTo" }> = { type: "moveTo", id: t.id, now: env.now };
      if ("groupId" in a) {
        if (a.groupId === null || a.groupId === "") act.groupId = null;
        else {
          act.groupId = str(a.groupId, "groupId", 120);
          if (t.private) throw new CommandError("conflict", "Private tabs stay out of groups.");
          if (!s.groups.some((g) => g.id === act.groupId)) { act.name = suggestGroupName(t, groupsInUse(s).map((g) => g.name)); act.autoNamed = true; }
        }
      }
      if (a.order !== undefined) {
        if (typeof a.order !== "number" || !Number.isFinite(a.order) || a.order < 0) throw new CommandError("invalid_input", "order must be a position, 0 or more.");
        act.order = a.order;
      }
      if (act.groupId === undefined && act.order === undefined) throw new CommandError("invalid_input", "Give a groupId, an order, or both.");
      return { actions: [act], effects: [] };
    }
    case "sidebar.action":
      return planAction(s, findTab(s, str(a.id, "id")), str(a.action, "action", 120), env, a);
    default:
      throw new CommandError("not_found", `Unknown command ${name}.`);
  }
}

// ---------------------------------------------------------------- Kin: a stack from a pulled thread (labs.kin, ROOMS-SPEC 3.8)

/** `sidebar.action {id, action: "kin:stack", with: [tab ids]}`: put the tab and those tabs in a new group, on the person's press. */
export const KIN_STACK_ACTION = "kin:stack";
/** `sidebar.action {id, action: "kin:unstack:<groupId>", expect: [tab ids]}`: Undo of the above, only while it still holds exactly those tabs. */
export const KIN_UNSTACK_ACTION = "kin:unstack:";
/**
 * `sidebar.action {id: <closed tab id>, action: "kin:reopen"}`: bring back a closed relative of a pulled thread, on the
 * person's press, with the same id (tabActions.ts `reopenKinTab`; handled before `planCommand`, since the tab is not open).
 */
export const KIN_REOPEN_ACTION = "kin:reopen";
/** Projects (Labs): open closed pages as they were, `{ workspace, pages: [{ id, url, title }], front? }` (core/projectTabs.ts `PagesAsk`). */
export const OPEN_PAGES_ACTION = "pages:open";

/**
 * `sidebar.action {id, action: "kin:kept", ids: [closed tab ids]}`: which of these closed tabs "Reopen" could still bring back,
 * answered `{ok: true, kept: [ids]}` (core/closed.ts `keptClosedIds`, tabActions.ts `keptKinTabs`). The shell asks when a thread
 * is pulled and again when the Browser publishes, so Reopen shows only on a tab the Browser still keeps. Ids in, ids out; it
 * reads the recently closed tabs and changes nothing (no tab opens, nothing is taken out, nothing is published). Handled before
 * `planCommand`, as `kin:reopen` is. An older Browser answers `not_found`, and the shell then offers Reopen as before.
 */
export const KIN_KEPT_ACTION = "kin:kept";
/** `sidebar.action {id, action: "kin:reclose:<openedAt>"}`: Undo of the above, only while it is the tab that press opened. */
export const KIN_RECLOSE_ACTION = "kin:reclose:";
/** The tab the press was on and at most this many more (spec 3.8: up to 3 back and 12 on). */
export const MAX_KIN_STACK = 15;

/**
 * A tab a stack from kin may take: open, not private, not pinned (a group would unpin it), in no group (the person's own
 * grouping is never undone) and not driven by an agent.
 */
const stackable = (t: Tab) => !t.private && !t.pinned && !t.group && !(t.agent && t.control !== "person");

function idList(v: unknown, what: string): string[] {
  if (!Array.isArray(v) || v.length > MAX_KIN_STACK) throw new CommandError("invalid_input", `${what} must be a list of at most ${MAX_KIN_STACK} tab ids.`);
  return [...new Set(v.map((x) => str(x, what)))];
}

/**
 * The new group is named after the tab the stack starts from ("Ring buffers thread"); the shell sends ids only. A tab that
 * closed, went private, was pinned or grouped since the shell looked is left out; fewer than two left is refused.
 */
function kinStackPlan(s: TabsState, t: Tab, withIds: unknown, env: PlanEnv): Plan {
  return groupPlan(s, t, withIds, `${cut(pageTitle(t), 40)} thread`, 2, env);
}

/** The tab and those tabs, in one new group of that name: the tabs a group may take, the press's tab first. */
function groupPlan(s: TabsState, t: Tab, withIds: unknown, name: string, least: number, env: PlanEnv): Plan {
  const rest = idList(withIds, "with").filter((id) => id !== t.id);
  const tabs = [t, ...rest.flatMap((id) => s.tabs.filter((x) => x.id === id))].filter(stackable);
  if (!tabs.some((x) => x.id === t.id) || tabs.length < least) {
    throw new CommandError("conflict", least > 1 ? "There are not two tabs left to group: pinned, private and grouped tabs stay where they are." : "This tab can't go in a group: pinned, private and grouped tabs stay where they are.");
  }
  const groupId = env.uid("g");
  const actions: TabAction[] = [{ type: "createGroup", id: groupId, name, tabId: t.id }];
  for (const x of tabs.slice(1)) actions.push({ type: "setGroup", id: x.id, group: groupId });
  return { actions, effects: [], result: { groupId, ids: tabs.map((x) => x.id) } };
}

/**
 * `sidebar.action {id, action: "stack:make", with: [tab ids], name}` (flow TAB-05, "Make a stack…"): the person named a stack
 * and picked its tabs. The tab and those tabs go in one new group under that name; the answer is the group's id and the tabs
 * it holds, and Undo is `kin:unstack:<groupId>` (taken back only while it holds exactly those tabs). The same tabs a stack from
 * kin may take: a pinned, private, grouped or agent-driven tab is left where it is.
 */
export const MAKE_STACK_ACTION = "stack:make";
/** A stack's name, at most this long (longer is cut). */
export const MAX_STACK_NAME = 60;

function makeStackPlan(s: TabsState, t: Tab, withIds: unknown, name: unknown, env: PlanEnv): Plan {
  const n = typeof name === "string" ? name.replace(/\s+/g, " ").trim() : "";
  if (!n || n.length > 200) throw new CommandError("invalid_input", "Give the group a name.");
  return groupPlan(s, t, withIds ?? [], cut(n, MAX_STACK_NAME), 1, env);
}

/** Take the tab's group apart: the group goes by id, its tabs stay open and loose. Refused while an agent controls one of them. */
function ungroupPlan(s: TabsState, t: Tab): Plan {
  const g = t.group ? s.groups.find((x) => x.id === t.group) : undefined;
  if (!g) throw new CommandError("conflict", "That group is gone.");
  const members = s.tabs.filter((x) => x.group === g.id);
  if (members.some((x) => x.agent)) throw new CommandError("conflict", "An agent is working in this group. Ungroup it when it is done.");
  return { actions: [{ type: "removeGroup", id: g.id }], effects: [{ kind: "ungrouped", id: t.id, name: g.name.trim(), count: members.length }] };
}

/** Undo a stack from kin: the group goes and its tabs are loose again, only while it holds exactly the tabs it was made with. */
function kinUnstackPlan(s: TabsState, groupId: string, expect: unknown): Plan {
  const want = new Set(idList(expect, "expect"));
  const held = s.tabs.filter((x) => x.group === groupId).map((x) => x.id);
  if (!s.groups.some((g) => g.id === groupId) || held.length !== want.size || held.some((id) => !want.has(id))) {
    throw new CommandError("conflict", "The group changed since, so it was left as it is.");
  }
  return { actions: [{ type: "removeGroup", id: groupId }], effects: [] };
}

/**
 * Undo a "Reopen" from kin: close the tab again (it goes back to recently closed, as a close does), only while it is the tab
 * that press opened (same `openedAt`) and no agent drives it.
 */
function kinReclosePlan(t: Tab, at: string): Plan {
  if (!/^\d{1,16}$/.test(at) || t.openedAt !== Number(at)) throw new CommandError("conflict", "The tab changed since, so it was left open.");
  if (t.agent && t.control !== "person") throw new CommandError("conflict", "The agent is using this tab, so it was left open.");
  return { actions: [], effects: [{ kind: "close", id: t.id }] };
}

/** Going back to, forgetting, or bringing back one of the more places on a pinned page (core/place.ts). */
function morePlacePlan(t: Tab, action: string, env: PlanEnv): Plan {
  const colon = action.indexOf(":");
  const verb = action.slice(0, colon + 1);
  const id = str(action.slice(colon + 1), "place", 40);
  if (verb === MORE_PLACE_RESTORE) {
    if (!canRestorePlace(t, id, env.now)) throw new CommandError("conflict", "That place can't be brought back now.");
    return { actions: [{ type: "placeRestore", id: t.id, placeId: id, now: env.now }], effects: [] };
  }
  const p = morePlaces(t).find((x) => x.id === id);
  if (!p || !t.home) throw new CommandError("not_found", "That place is no longer kept on this tab.");
  if (verb !== MORE_PLACE_OPEN) return { actions: [{ type: "placeForget", id: t.id, placeId: id, now: env.now }], effects: [] };
  const activate: TabAction = { type: "activate", id: t.id, now: env.now };
  return isAway(t)
    ? { actions: [activate], effects: [{ kind: "home", id: t.id, url: t.home.url, spot: p.spot, placeId: id }, { kind: "activate", id: t.id }] }
    : { actions: [activate], effects: [{ kind: "place", id: t.id, spot: p.spot, placeId: id }, { kind: "activate", id: t.id }] };
}

const PRIVATE_NO_SNOOZE = "Private tabs can’t be snoozed: they are gone when Mini closes.";
/** `quiet`: the shell snoozes several picked tabs at once and says so itself, so this one raises no notice of its own. */
function snoozePlan(t: Tab, until: number, env: PlanEnv, quiet = false, repeat?: SnoozeRepeat | null, change?: { latest: boolean }): Plan {
  if (t.private) throw new CommandError("conflict", PRIVATE_NO_SNOOZE);
  if (t.agent && t.control !== "person") throw new CommandError("conflict", "The agent is using this tab. Take over first, or snooze it later.");
  if (change && !mayWait(t)) throw new CommandError("conflict", "Only a page on the web can come back when it changes. Snooze this tab to a time instead.");
  return { actions: [{ type: "snooze", id: t.id, until, now: env.now, ...(repeat !== undefined ? { repeat } : {}), ...(change ? { change } : {}) }], effects: [{ kind: "snoozed", id: t.id, until, ...(quiet ? { quiet: true as const } : {}) }] };
}

/**
 * The person's name for a tab (`sidebar.action rename`): cleaned and cut as `tabName` says, an empty one takes the name away.
 * Nothing is planned when it changes nothing, so a dialog handed back unchanged leaves an unnamed tab on its page title.
 */
function renamePlan(t: Tab, raw: unknown): Plan {
  if (t.private) throw new CommandError("conflict", "Private tabs can't be renamed.");
  if (t.agent) throw new CommandError("conflict", "Agent tabs can't be renamed.");
  if (typeof raw !== "string") throw new CommandError("invalid_input", "Give the tab a name, or leave it empty to use the page title again.");
  if (raw.length > 200) throw new CommandError("invalid_input", `That name is too long. Use up to ${MAX_TAB_NAME} characters.`);
  const name = tabName(raw);
  if (name === (t.name ?? "") || (!t.name && name === tabName(pageTitle(t)))) return { actions: [], effects: [] };
  return { actions: [{ type: "rename", id: t.id, name }], effects: [] };
}

/**
 * A new name for the tab's group (`sidebar.action renameGroup`): cleaned as `tabName` does, then cut at `MAX_GROUP_NAME`. A group
 * always has a name, so an empty one is refused; an unchanged one plans nothing (unless the group follows its tabs: see below).
 */
function renameGroupPlan(s: TabsState, t: Tab, raw: unknown): Plan {
  if (t.private) throw new CommandError("conflict", "Private tabs stay out of groups.");
  const g = t.group ? s.groups.find((x) => x.id === t.group) : undefined;
  if (!g) throw new CommandError("not_found", "That tab is no longer in a group.");
  if (typeof raw !== "string" || raw.length > 200) throw new CommandError("invalid_input", `Give the group a name of up to ${MAX_GROUP_NAME} characters.`);
  const name = Array.from(tabName(raw)).slice(0, MAX_GROUP_NAME).join("").trim();
  if (!name) throw new CommandError("invalid_input", "Give the group a name.");
  // The same text on a group that follows its tabs still plans: confirming a name makes it the person's own.
  if (name === g.name && !g.autoNamed) return { actions: [], effects: [] };
  return { actions: [{ type: "renameGroup", id: g.id, name }], effects: [] };
}

export const PIN_GROUP_NOTICE = "Take it out of its group first.";

export function planAction(s: TabsState, t: Tab, action: string, env: PlanEnv, args: Record<string, unknown> = {}): Plan {
  const one = (x: TabAction): Plan => ({ actions: [x], effects: [] });
  if (action === RENAME_ACTION) return renamePlan(t, args.name);
  if (action === RENAME_RESET_ACTION) return renamePlan(t, "");
  if (action === RENAME_GROUP_ACTION) return renameGroupPlan(s, t, args.name);
  if (action === UNGROUP_ACTION) return ungroupPlan(s, t);
  if (action === KIN_STACK_ACTION) return kinStackPlan(s, t, args.with, env);
  if (action === MAKE_STACK_ACTION) return makeStackPlan(s, t, args.with, args.name, env);
  if (action.startsWith(KIN_UNSTACK_ACTION)) return kinUnstackPlan(s, action.slice(KIN_UNSTACK_ACTION.length), args.expect);
  if (action.startsWith(KIN_RECLOSE_ACTION)) return kinReclosePlan(t, action.slice(KIN_RECLOSE_ACTION.length));
  if (action === SNOOZE_PICK && t.private) throw new CommandError("conflict", PRIVATE_NO_SNOOZE);
  if (action === SNOOZE_PICK) return { actions: [], effects: [{ kind: "askSnooze", id: t.id }] };
  if (action === SNOOZE_STOP) return t.snoozeRepeat ? { actions: [{ type: "stopRepeat", id: t.id }], effects: [{ kind: "stoppedRepeat", id: t.id }] } : { actions: [], effects: [] };
  if (action === SNOOZE_CHANGE) return snoozePlan(t, defaultLatest(env.now), env, false, undefined, { latest: true });
  if (action.startsWith("snooze:")) {
    const p = action.slice(7);
    if (!isPreset(p)) throw new CommandError("invalid_input", `Unknown snooze time ${p}.`);
    return snoozePlan(t, snoozeTime(p as SnoozePreset, env.now), env);
  }
  if (action.startsWith("group:")) {
    if (t.private) throw new CommandError("conflict", "Private tabs stay out of groups.");
    const g = action.slice(6);
    if (g === "new") { const id = env.uid("g"); return one({ type: "createGroup", id, name: suggestGroupName(t, groupsInUse(s).map((g) => g.name)), tabId: t.id, autoNamed: true }); }
    if (g === "none") return one({ type: "moveTo", id: t.id, groupId: null });
    if (!s.groups.some((x) => x.id === g)) throw new CommandError("not_found", "That group no longer exists.");
    return one({ type: "setGroup", id: t.id, group: g });
  }
  if (action.startsWith(REOPEN_GROUP_PREFIX)) {
    if (t.private) throw new CommandError("conflict", "Private tabs can't reopen closed tabs.");
    const groupId = action.slice(REOPEN_GROUP_PREFIX.length);
    if (!isTabId(groupId)) throw new CommandError("invalid_input", "That group can't be reopened.");
    return { actions: [], effects: [{ kind: "reopenGroup", id: t.id, groupId }] };
  }
  if (action.startsWith("reopen:")) {
    if (t.agent) throw new CommandError("conflict", "The agent is using this tab. Take over first, or reopen it later.");
    return { actions: [], effects: [{ kind: "reopen", id: t.id, engine: str(action.slice(7), "engine") }] };
  }
  if (action.startsWith(MORE_PLACE_OPEN) || action.startsWith(MORE_PLACE_MOVED) || action.startsWith(MORE_PLACE_FORGET) || action.startsWith(MORE_PLACE_RESTORE)) {
    return morePlacePlan(t, action, env);
  }
  if (action.startsWith("site:")) {
    if (t.private) throw new CommandError("conflict", "Private tabs don't save site rules.");
    const e = action.slice(5);
    return { actions: [], effects: [{ kind: "siteRule", id: t.id, engine: e === "none" ? null : str(e, "engine") }] };
  }
  switch (action) {
    // Pinning keeps where the person is on the page as the place's spot (quietly: a sleeping page has none to read).
    case "pin": {
      if (t.agent) throw new CommandError("conflict", "Agent tabs can't be pinned.");
      const requireUngrouped = args.requireUngrouped === true;
      if (requireUngrouped && t.group) throw new CommandError("conflict", PIN_GROUP_NOTICE);
      return { actions: [{ type: "pin", id: t.id, pinned: true, ...(requireUngrouped ? { requireUngrouped } : {}) }],
        effects: t.private ? [] : [{ kind: "spot", id: t.id, quiet: true }] };
    }
    // Unpinning ends the place; it is kept a minute, and the answer names the way to bring it back (Mini offers Undo).
    case "unpin": {
      const place = t.pinned && !t.private && !t.agent && !!t.home;
      return { actions: [{ type: "pin", id: t.id, pinned: false, now: env.now }], effects: [], ...(place ? { result: { undo: UNDO_PLACE } } : {}) };
    }
    case UNDO_PLACE:
      if (!canTakeBackPlace(t, env.now)) throw new CommandError("conflict", "That place can't be brought back now.");
      return { actions: [{ type: "placeBack", id: t.id, now: env.now }], effects: [] };
    case "home": {
      if (!t.home || !isAway(t)) throw new CommandError("conflict", "This tab is already at the page it was pinned on.");
      const spot = t.home.spot;
      return { actions: [{ type: "activate", id: t.id, now: env.now }], effects: [{ kind: "home", id: t.id, url: t.home.url, ...(spot ? { spot } : {}) }, { kind: "activate", id: t.id }] };
    }
    case "rehome":
      if (!t.pinned || t.private) throw new CommandError("conflict", "Only a pinned tab keeps a page.");
      return { actions: [{ type: "rehome", id: t.id, now: env.now }], effects: [{ kind: "spot", id: t.id, quiet: true }], ...(isAway(t) ? { result: { undo: UNDO_PLACE } } : {}) };
    case "place": {
      if (!t.home?.spot || !atPlace(t)) throw new CommandError("conflict", "This tab keeps no spot on the page it shows.");
      return { actions: [{ type: "activate", id: t.id, now: env.now }], effects: [{ kind: "place", id: t.id, spot: t.home.spot }, { kind: "activate", id: t.id }] };
    }
    case "spot":
      if (!atPlace(t)) throw new CommandError("conflict", "Only a pinned tab on the page it was pinned on keeps a spot.");
      return { actions: [], effects: [{ kind: "spot", id: t.id }] };
    case "forgetSpot": return one({ type: "placeSpot", id: t.id, spot: null });
    case ADD_PLACE:
      if (!canAddPlace(t)) {
        throw new CommandError("conflict", atPlace(t) && hasSpot(t) ? "This page already keeps four places. Forget one to keep another." : "Keep a spot on the page it was pinned on first.");
      }
      return { actions: [], effects: [{ kind: "spot", id: t.id, add: true }] };
    case "unsnooze": return one({ type: "unsnooze", id: t.id, now: env.now });
    case "close": return { actions: [], effects: [{ kind: "close", id: t.id }] };
    case "splitTab": case "windowTab": return { actions: [], effects: [{ kind: action, id: t.id }] };
    case "mute": case "unmute": return { actions: [], effects: [{ kind: "mute", id: t.id, muted: action === "mute" }] };
    case "muteSite": case "unmuteSite":
      if (t.private) throw new CommandError("conflict", "Private tabs can't mute a site.");
      if (t.agent) throw new CommandError("conflict", "The agent's tabs can't mute a site.");
      if (!isWebUrl(t.url)) throw new CommandError("conflict", "This page isn't on a site that can be muted.");
      return { actions: [], effects: [{ kind: "muteSite", id: t.id, on: action === "muteSite" }] };
    // Ask again for the state the tab already holds (the request was refused or never confirmed).
    case "retryMute": return { actions: [], effects: [{ kind: "retryMute", id: t.id }] };
    case "pauseMedia": case "playMedia":
      if (t.sleeping) throw new CommandError("conflict", "This tab is asleep. Wake it first.");
      return { actions: [], effects: [{ kind: "media", id: t.id, play: action === "playMedia" }] };
    case "duplicate": return { actions: [], effects: [{ kind: "duplicate", id: t.id }] };
    case "copyLink": return { actions: [], effects: [{ kind: "copyLink", id: t.id }] };
    case "copyMarkdownLink":
      if (t.private) throw new CommandError("conflict", "Private tabs can't be copied as a link.");
      if (!canMarkdownLink(t.url)) throw new CommandError("conflict", "This page can't be copied as a Markdown link.");
      return { actions: [], effects: [{ kind: "copyLink", id: t.id, markdown: true }] };
    case READ_LATER_ACTION:
      if (t.private) throw new CommandError("conflict", "Pages in private tabs are not saved to Read later.");
      if (!isWebUrl(t.url)) throw new CommandError("conflict", "Only web pages can be saved to Read later.");
      return { actions: [], effects: [{ kind: "readLater", id: t.id }] };
    case READ_GROUP_LATER_ACTION:
      if (t.private) throw new CommandError("conflict", "Pages in private tabs are not saved to Read later.");
      if (t.agent) throw new CommandError("conflict", "The agent's tabs are not in a group of yours.");
      if (!t.group) throw new CommandError("conflict", "Put this tab in a group first.");
      return { actions: [], effects: [{ kind: "readGroupLater", id: t.id, groupId: t.group }] };
    case PAGE_SET_ACTION:
      if (t.private) throw new CommandError("conflict", "Private tabs can't open by themselves: Mini keeps nothing of them.");
      if (t.agent) throw new CommandError("conflict", "The agent's tabs are not in a group of yours.");
      if (!t.group) throw new CommandError("conflict", "Put this tab in a group first.");
      return { actions: [], effects: [{ kind: "activate", id: t.id }, { kind: "pageSet", id: t.id, groupId: t.group }] };
    case COPY_LINKS_GROUP: case COPY_LINKS_WINDOW: {
      if (t.private) throw new CommandError("conflict", "Private tabs can't copy other tabs' links.");
      if (t.agent) throw new CommandError("conflict", "Agent tabs can't copy other tabs' links.");
      const inGroup = action === COPY_LINKS_GROUP;
      if (inGroup && !t.group) throw new CommandError("conflict", "This tab isn't in a group.");
      // Built here, once per press, from the tabs as they are now.
      const links = linksOf(s, inGroup && t.group ? { group: t.group } : "window");
      if (links.length < 2) throw new CommandError("conflict", inGroup ? "There are no other links to copy in this group." : "There are no other links to copy.");
      return { actions: [], effects: [{ kind: "copyLinks", id: t.id, text: linksText(links), count: links.length }] };
    }
    case BOOKMARK_TABS_GROUP: case BOOKMARK_TABS_WINDOW: {
      if (t.private) throw new CommandError("conflict", "Private tabs can't bookmark other tabs.");
      if (t.agent) throw new CommandError("conflict", "Agent tabs can't bookmark other tabs.");
      const inGroup = action === BOOKMARK_TABS_GROUP;
      if (inGroup && !t.group) throw new CommandError("conflict", "This tab isn't in a group.");
      // Only the tab and the group travel: the Browser works the pages out again from its live tabs when it runs.
      if (shareableTabs(s, inGroup && t.group ? { group: t.group } : "window").length < 2) {
        throw new CommandError("conflict", inGroup ? "There are no other pages to bookmark in this group." : "There are no other pages to bookmark.");
      }
      return { actions: [], effects: [inGroup && t.group ? { kind: "bookmarkTabs", id: t.id, groupId: t.group } : { kind: "bookmarkTabs", id: t.id }] };
    }
    case BOARD_GROUP_ACTION:
      if (t.private) throw new CommandError("conflict", "Private tabs can't be put on a board.");
      if (t.agent) throw new CommandError("conflict", "Agent tabs can't put other tabs on a board.");
      if (!t.group) throw new CommandError("conflict", "This tab isn't in a group.");
      if (!shareableTabs(s, { group: t.group }).length) throw new CommandError("conflict", "There are no pages in this group to put on a board.");
      return { actions: [], effects: [{ kind: "boardGroup", id: t.id, groupId: t.group }] };
    case REOPEN_ALL_ACTION:
      if (t.private) throw new CommandError("conflict", "Private tabs can't reopen closed tabs.");
      return { actions: [], effects: [{ kind: "reopenClosedAll", id: t.id }] };
    case TIDY_ACTION:
      if (t.private) throw new CommandError("conflict", "Private tabs can't tidy other tabs.");
      if (t.agent) throw new CommandError("conflict", "Agent tabs can't tidy other tabs.");
      return { actions: [], effects: [{ kind: "tidyInactive", id: t.id }] };
    case CLOSE_GROUP_ACTION:
      if (t.private) throw new CommandError("conflict", "Private tabs can't be closed as a group.");
      if (t.agent) throw new CommandError("conflict", "Agent tabs can't be closed as a group.");
      if (!t.group) throw new CommandError("conflict", "This tab isn't in a group.");
      return { actions: [], effects: [{ kind: "closeGroup", id: t.id, groupId: t.group }] };
    case SHARE_GROUP_ACTION:
      if (t.private || t.agent) throw new CommandError("conflict", "Private and agent tabs are not shared.");
      if (!t.group) throw new CommandError("conflict", "This tab isn't in a group.");
      return { actions: [], effects: [{ kind: "activate", id: t.id }, { kind: "shareGroup", id: t.id, groupId: t.group }] };
    case "sleep": return { actions: [], effects: [{ kind: "sleep", id: t.id }] };
    case "takeover": return { actions: [], effects: [{ kind: "takeover", id: t.id }] };
    case "pause": if (!t.agent) throw new CommandError("conflict", "Only the agent's tabs can be paused."); return { actions: [], effects: [{ kind: "pause", id: t.id }] };
    case "inspect": if (!/^https?:/i.test(t.url)) throw new CommandError("conflict", "Only web pages can be inspected."); return { actions: [], effects: [{ kind: "inspect", id: t.id }] };
    case "resume": return { actions: [], effects: [{ kind: "resume", id: t.id }] };
    default: throw new CommandError("not_found", `Unknown action ${action}.`);
  }
}

// ---------------------------------------------------------------- the headless wake-up

/**
 * Entries to upsert after snoozed tabs came back. The worker has no real icons or thumbnails of its own, so it keeps
 * the ones the host already holds for the tab.
 */
export function wakeEntries(s: TabsState, existing: SidebarEntry[], wokenIds: string[], now: number): SidebarEntry[] {
  const held = new Map(existing.map((e) => [e.id, e]));
  const out: SidebarEntry[] = [];
  const waking = new Set(wokenIds);
  const ix = indexState(s);
  // The host limits the merged list. Existing rows can still wake when all slots are occupied.
  let free = MAX_ENTRIES - held.size;
  s.tabs.forEach((t, i) => {
    if (!waking.has(t.id)) return;
    const old = held.get(t.id);
    if (!old) {
      if (free <= 0) return;
      free--;
    }
    const e = tabToEntry(t, s, i, { now }, ix);
    if (old?.icon && !t.private) e.icon = old.icon;
    if (old?.thumbnail) e.thumbnail = old.thumbnail;
    out.push(e);
  });
  return out;
}
