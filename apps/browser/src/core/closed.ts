// Recently closed tabs (B1b): a small ring buffer kept in storage.kv so Shift+Cmd+T can bring the last one back with its
// address, title, group and scroll position. Pure. Private tabs, agent tabs and the blank start page are never recorded.
//
// Kin (labs.kin, ROOMS-SPEC 3.8): the record also keeps the tab's own id and the ids of the tab or row it was opened from, so a
// pulled thread in the sidebar can bring back a relative that was closed (`takeClosed`, "Reopen") with the same id: the tabs
// opened from it, and the room that remembers it, find it on the thread again. Ids only.
import { isOpenedBy, type OpenedBy } from "./kinOpened";

export const CLOSED_CAP = 20;

export interface ClosedTab {
  url: string; title: string;
  group?: { id: string; name: string; color: string } | null;
  pinned?: boolean;
  scroll?: { x: number; y: number };
  /** The project profile the tab was in (`project-<key>`): it comes back there, never in another profile. */
  profile?: string;
  closedAt: number;
  /** Kin: the closed tab's own id, so "Reopen" on a pulled thread brings back this one tab, with the same id. */
  tabId?: string;
  /** Kin: the tab it was opened from, and the row in another app it was opened from (`Tab.openedBy`). */
  parentId?: string;
  openedBy?: OpenedBy;
}

interface Closing {
  url: string; title: string; private: boolean; agent: boolean; pinned: boolean; group?: string | null; profile?: string;
  id?: string; parentId?: string | null; openedBy?: OpenedBy;
}

/** A tab id as the Browser makes them, read back from storage or from the shell. */
export const isTabId = (v: unknown): v is string => typeof v === "string" && /^[A-Za-z0-9_-]{1,120}$/.test(v);

/** The record for a tab being closed, or null when it must not be remembered. */
export function closedEntry(t: Closing, groups: readonly { id: string; name: string; color: string }[], scroll: { x: number; y: number } | undefined, now: number): ClosedTab | null {
  if (t.private || t.agent) return null;
  if (!t.url || t.url === "about:blank" || t.url === "mini://newtab") return null;
  const g = t.group ? groups.find((x) => x.id === t.group) : undefined;
  return {
    url: t.url, title: t.title.slice(0, 200), closedAt: now,
    ...(g ? { group: { id: g.id, name: g.name, color: g.color } } : {}),
    ...(t.pinned ? { pinned: true } : {}),
    ...(t.profile ? { profile: t.profile } : {}),
    ...(scroll && (scroll.x || scroll.y) ? { scroll: { x: Math.round(scroll.x), y: Math.round(scroll.y) } } : {}),
    ...(isTabId(t.id) ? { tabId: t.id } : {}),
    ...(isTabId(t.parentId) && t.parentId !== t.id ? { parentId: t.parentId } : {}),
    ...(t.openedBy && isOpenedBy(t.openedBy) ? { openedBy: { appId: t.openedBy.appId, id: t.openedBy.id } } : {}),
  };
}

/** Newest first; the oldest fall off past `CLOSED_CAP`. Closing the same address twice in a row keeps one entry. */
export function pushClosed(list: readonly ClosedTab[], e: ClosedTab): ClosedTab[] {
  const rest = list[0]?.url === e.url ? list.slice(1) : list;
  return [e, ...rest].slice(0, CLOSED_CAP);
}

export function popClosed(list: readonly ClosedTab[]): { entry: ClosedTab | null; rest: ClosedTab[] } {
  return { entry: list[0] ?? null, rest: list.slice(1) };
}

/**
 * Kin's "Reopen": take the one closed tab with this id out of the list (the newest record of it), or null when it is no longer
 * kept (it fell off the end, was reopened already, or was closed before closed tabs kept their id).
 */
export function takeClosed(list: readonly ClosedTab[], tabId: string): { entry: ClosedTab | null; rest: ClosedTab[] } {
  const at = list.findIndex((x) => x.tabId === tabId);
  const entry = at < 0 ? undefined : list[at];
  return entry === undefined ? { entry: null, rest: [...list] } : { entry, rest: [...list.slice(0, at), ...list.slice(at + 1)] };
}

/** Whatever storage holds, as a safe list (a bad entry is dropped, not thrown on). */
export function readClosed(raw: unknown): ClosedTab[] {
  if (!Array.isArray(raw)) return [];
  const out: ClosedTab[] = [];
  for (const r of raw as Record<string, any>[]) {
    if (!r || typeof r.url !== "string" || !/^(https?:|mini:)/i.test(r.url)) continue;
    const g = r.group && typeof r.group.id === "string" && typeof r.group.name === "string" ? { id: r.group.id, name: r.group.name.slice(0, 60), color: typeof r.group.color === "string" ? r.group.color : "#2f6fe4" } : undefined;
    const sc = r.scroll && Number.isFinite(r.scroll.x) && Number.isFinite(r.scroll.y) ? { x: r.scroll.x, y: r.scroll.y } : undefined;
    out.push({ url: r.url, title: typeof r.title === "string" ? r.title : "", closedAt: Number(r.closedAt) || 0, ...(g ? { group: g } : {}), ...(r.pinned ? { pinned: true } : {}), ...(sc ? { scroll: sc } : {}), ...(typeof r.profile === "string" && /^project-[a-z0-9-]{1,32}$/.test(r.profile) ? { profile: r.profile } : {}),
      ...(isTabId(r.tabId) ? { tabId: r.tabId } : {}), ...(isTabId(r.parentId) && r.parentId !== r.tabId ? { parentId: r.parentId } : {}),
      ...(isOpenedBy(r.openedBy) ? { openedBy: { appId: r.openedBy.appId, id: r.openedBy.id } } : {}) });
  }
  return out.slice(0, CLOSED_CAP);
}

/**
 * Kin (labs.kin, ROOMS-SPEC 3.8; hub trade-off "Old tabs have no history to pull"): what Shift+Cmd+T keeps of the closed
 * tab's own identity. With Kin on, a record that kept its id comes back with that id and where it was opened from, so the
 * tabs opened from it, the row it was opened from and the room that remembers it find it on its thread again, as Kin's
 * "Reopen" does. With Kin off, for an older record with no id, or while a tab with that id is open, a new id and no opener,
 * exactly as before (`id` null: make a new one). Ids only. Pure.
 */
export function reopenIdentity(e: ClosedTab, kinOn: boolean, isOpen: (id: string) => boolean): { id: string | null; parentId?: string; openedBy?: OpenedBy } {
  if (!kinOn || !isTabId(e.tabId) || isOpen(e.tabId)) return { id: null };
  const tabId = e.tabId;
  return {
    id: tabId,
    ...(isTabId(e.parentId) && e.parentId !== tabId ? { parentId: e.parentId } : {}),
    ...(e.openedBy && isOpenedBy(e.openedBy) ? { openedBy: { appId: e.openedBy.appId, id: e.openedBy.id } } : {}),
  };
}
