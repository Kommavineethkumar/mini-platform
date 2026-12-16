// Reopen closed window (pure part). A pop-out Browser window remembers, in its own small record, which tabs it showed and
// which one was in front: ids only, never an address or a title. The tab list is shared by every window, so nothing else
// needs saving; reopening opens a new window on the front tab and the rest are already in the tab list.
// The record is read and written by windowMemory.ts; this file only decides.
import { ownerOf, type Owners } from "./ownership";
import type { Tab } from "./types";

/** One key per window: `browser.window.<instance>`, so two windows never write the same key. */
export const WINDOW_PREFIX = "browser.window.";
/** A window is offered for a day after it closed, no longer. */
export const WINDOW_MAX_AGE = 24 * 60 * 60 * 1000;
/** A window that has not refreshed its record for this long is taken as closed (a quit or a crash leaves no `ended`). */
export const WINDOW_STALE_AFTER = 15_000;
/** The record is refreshed this often while the window is open (well inside WINDOW_STALE_AFTER). */
export const WINDOW_REFRESH_MS = 5000;
/** How many closed windows are kept. */
export const WINDOWS_KEPT = 5;
/** How many tabs one record names. */
export const HELD_MAX = 40;

/** `held`: the non-private, non-agent tabs this window showed a page for, front first. `ended`: when the window went away. */
export interface WindowRecord { v: 1; at: number; ended?: number; front: string; held: string[] }
/** A stored record: the window it belongs to, the record read from it (null when unreadable) and the stored value itself. */
export interface WindowEntry { instance: string; record: WindowRecord | null; raw: unknown }

/** Tabs a window record may name: they exist, are not private and are not an agent's. */
const recordable = (t: Tab | undefined): t is Tab => !!t && !t.private && !t.agent;

/**
 * What a window with these held pages remembers. `activeId` is the tab in front in this window's own view; when this view
 * holds no page for it, the first held tab stands in. Null when no tab qualifies (nothing is written then).
 */
export function windowRecordOf(o: { now: number; held: readonly string[]; activeId: string | null; tabs: readonly Tab[]; ended?: number }): WindowRecord | null {
  const byId = new Map(o.tabs.map((t) => [t.id, t] as const));
  const ids = [...new Set(o.held)].filter((id) => recordable(byId.get(id)));
  if (!ids.length) return null;
  const front = o.activeId && ids.includes(o.activeId) ? o.activeId : (ids[0] as string);
  const held = [front, ...ids.filter((id) => id !== front)].slice(0, HELD_MAX);
  return { v: 1, at: o.now, ...(o.ended !== undefined ? { ended: o.ended } : {}), front, held };
}

/** Read a stored value as a record. Anything else (garbage, another version) is not one. */
export function parseWindowRecord(raw: unknown): WindowRecord | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const r = raw as Record<string, unknown>;
  if (r.v !== 1 || typeof r.at !== "number" || !Number.isFinite(r.at) || typeof r.front !== "string" || !r.front || !Array.isArray(r.held)) return null;
  const held = r.held.filter((x): x is string => typeof x === "string" && !!x).slice(0, HELD_MAX);
  if (!held.length) return null;
  const ended = typeof r.ended === "number" && Number.isFinite(r.ended) ? r.ended : undefined;
  return { v: 1, at: r.at, ...(ended !== undefined ? { ended } : {}), front: r.front, held };
}

interface Ctx { now: number; self: string; tabs: readonly Tab[]; owners: Owners }

/** When the window went away: its own mark, or the last time it refreshed. */
const closedAt = (r: WindowRecord) => r.ended ?? r.at;
const isClosed = (r: WindowRecord, now: number) => r.ended !== undefined || now - r.at > WINDOW_STALE_AFTER;
/** Newest first. */
const newestFirst = (a: WindowEntry & { record: WindowRecord }, b: WindowEntry & { record: WindowRecord }) => closedAt(b.record) - closedAt(a.record);

/**
 * The tab to bring back, or why there is none. A tab is takeable when it exists, is not private or an agent's, and no other
 * window shows it now (the closed window's own claim, still running out, does not count). The front tab is tried first,
 * then the rest in order.
 */
function takeable(record: WindowRecord, instance: string, c: Ctx): { tabId: string | null; count: number; elsewhere: boolean } {
  const byId = new Map(c.tabs.map((t) => [t.id, t] as const));
  const ids = [record.front, ...record.held.filter((id) => id !== record.front)].filter((id) => recordable(byId.get(id)));
  const free = ids.filter((id) => { const who = ownerOf(c.owners, id, c.now); return who === null || who === instance; });
  return { tabId: free[0] ?? null, count: free.length, elsewhere: ids.length > 0 && free.length === 0 };
}

export type PickResult =
  | { found: true; instance: string; tabId: string; count: number; record: WindowRecord; raw: unknown; drop: string[] }
  | { found: false; reason: "none" | "elsewhere"; drop: string[] };

/**
 * The window that closed last. Not this view's own, not one still running, not older than a day, and with a tab to take.
 * `drop`: the closed windows looked at that have nothing left to take, to delete. `skip`: windows to leave out (another view
 * took them first).
 */
export function pickClosedWindow(entries: readonly WindowEntry[], c: Ctx & { skip?: ReadonlySet<string> }): PickResult {
  const drop: string[] = [];
  let elsewhere = false;
  const candidates = entries
    .filter((e): e is WindowEntry & { record: WindowRecord } => !!e.record && e.instance !== c.self && !c.skip?.has(e.instance))
    .filter((e) => isClosed(e.record, c.now) && c.now - closedAt(e.record) < WINDOW_MAX_AGE)
    .sort(newestFirst);
  for (const e of candidates) {
    const t = takeable(e.record, e.instance, c);
    if (t.tabId) return { found: true, instance: e.instance, tabId: t.tabId, count: t.count, record: e.record, raw: e.raw, drop };
    elsewhere ||= t.elsewhere;
    drop.push(e.instance);
  }
  return { found: false, reason: elsewhere ? "elsewhere" : "none", drop };
}

/**
 * Records to delete: closed windows older than a day, closed windows with nothing left to take, and all closed windows
 * beyond the newest five. Running windows and this view's own record are never in the list.
 */
export function pruneWindowRecords(entries: readonly WindowEntry[], c: Ctx): string[] {
  const gone: string[] = [];
  const keep: Array<WindowEntry & { record: WindowRecord }> = [];
  for (const e of entries) {
    if (!e.record || e.instance === c.self || !isClosed(e.record, c.now)) continue;
    if (c.now - closedAt(e.record) >= WINDOW_MAX_AGE || !takeable(e.record, e.instance, c).tabId) gone.push(e.instance);
    else keep.push(e as WindowEntry & { record: WindowRecord });
  }
  keep.sort(newestFirst);
  return [...gone, ...keep.slice(WINDOWS_KEPT).map((e) => e.instance)];
}
