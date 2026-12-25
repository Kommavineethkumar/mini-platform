// Recently closed tabs (B1b): a small ring buffer kept in storage.kv so Shift+Cmd+T can bring the last one back with its
// address, title, group and scroll position. Pure. Private tabs, agent tabs and the blank start page are never recorded.
// The same ring is what the core sidebar lists as today's closed tabs (flows TAB-33 and TAB-11): each is published as a
// `closed:` entry, and reopening one from there takes it out of the ring the way Shift+Cmd+T does (`takeClosed`).
//
// Kin (labs.kin, ROOMS-SPEC 3.8): the record also keeps the tab's own id and the ids of the tab or row it was opened from, so a
// pulled thread in the sidebar can bring back a relative that was closed (`takeClosed`, "Reopen") with the same id: the tabs
// opened from it, and the room that remembers it, find it on the thread again. Ids only.
import { isTabHome, tabName } from "./tabName";
import type { Tab } from "./types";
import { isOpenedBy, type OpenedBy } from "./kinOpened";
import { readGroupFrom, type GroupFrom } from "./groupFrom";

export const CLOSED_CAP = 20;

export interface ClosedTab {
  url: string; title: string;
  /** The optional custom tab label, separate from the actual page title. */
  name?: string;
  /** `from`: where the group's links came from (core/groupFrom.ts), so a group made again on reopening still knows the way back. */
  group?: { id: string; name: string; color: string; autoNamed?: true; from?: GroupFrom } | null;
  pinned?: boolean;
  /** Explicit local mute choice, not an engine confirmation. Unmuted and older records omit it. */
  muted?: true;
  /** Explicit per-tab choice only; the registry still resolves availability and defaults. */
  engine?: string;
  home?: Tab["home"];
  scroll?: { x: number; y: number };
  /** The project profile the tab was in (`project-<key>`): it comes back there, never in another profile. */
  profile?: string;
  /** When the tab was opened (ms), so the sidebar's time ribbon can say it was open at an hour. Absent in older records. */
  openedAt?: number;
  closedAt: number;
  /** Kin: the closed tab's own id, so "Reopen" on a pulled thread brings back this one tab, with the same id. */
  tabId?: string;
  /** Kin: the tab it was opened from, and the row in another app it was opened from (`Tab.openedBy`). */
  parentId?: string;
  openedBy?: OpenedBy;
  /** Its place: the ids of the tabs that stood before it, nearest first (`tabsBefore`). An empty list is the first tab. Older records have none and come back last. */
  before?: string[];
}

interface Closing {
  url: string; title: string; name?: string; private: boolean; agent: boolean; pinned: boolean; group?: string | null; profile?: string; openedAt?: number;
  muted?: boolean; engine?: Tab["engine"]; home?: Tab["home"]; id?: string; parentId?: string | null; openedBy?: OpenedBy;
}

const isEngineChoice = (v: unknown): v is string => typeof v === "string" && /^[A-Za-z0-9_.-]{1,128}$/.test(v);

const validOpened = (t: unknown, closedAt: number): t is number => typeof t === "number" && Number.isFinite(t) && t > 0 && t <= closedAt;

/** A tab id as the Browser makes them, read back from storage or from the shell. */
export const isTabId = (v: unknown): v is string => typeof v === "string" && /^[A-Za-z0-9_-]{1,120}$/.test(v);

/**
 * The place a closing tab leaves: the ids of the tabs before it, nearest first, so reopening puts it after the nearest one that is
 * still there. `closed` is the ring: the closed tabs that stood before it are woven in, so tabs closed side by side come back in
 * their order whichever of them returns first. As many as the ring can hold at once. Private and Peek tabs are left out, since the
 * ring is stored. Undefined when the tab is not in the list.
 */
export function tabsBefore(tabs: readonly Pick<Tab, "id" | "private" | "peek">[], id: string, closed: readonly ClosedTab[] = []): string[] | undefined {
  const at = tabs.findIndex((t) => t.id === id);
  if (at < 0) return undefined;
  const out: string[] = [];
  for (let i = at - 1; i >= 0; i--) {
    const t = tabs[i];
    if (t && !t.private && !t.peek && isTabId(t.id)) out.push(t.id);
  }
  const open = new Set(tabs.map((t) => t.id));
  for (const g of closed) {
    // A closed tab whose own place names this one stood after it; one that kept no place says nothing.
    if (!g.tabId || !g.before || open.has(g.tabId) || out.includes(g.tabId) || g.before.includes(id)) continue;
    const near = g.before.find((b) => out.includes(b));
    if (near !== undefined) out.splice(out.indexOf(near), 0, g.tabId);
    else if (g.before.length < CLOSED_CAP) out.push(g.tabId);
  }
  return out.slice(0, CLOSED_CAP);
}

const isBefore = (v: unknown): v is string[] => Array.isArray(v) && v.length <= CLOSED_CAP && v.every(isTabId);

/** The record for a tab being closed, or null when it must not be remembered. `before` is its place (`tabsBefore`). */
export function closedEntry(t: Closing, groups: readonly { id: string; name: string; color: string; autoNamed?: true; from?: GroupFrom }[], scroll: { x: number; y: number } | undefined, now: number, before?: string[]): ClosedTab | null {
  if (t.private || t.agent) return null;
  if (!t.url || t.url === "about:blank" || t.url === "mini://newtab") return null;
  const g = t.group ? groups.find((x) => x.id === t.group) : undefined;
  const name = tabName(t.name);
  return {
    url: t.url, title: t.title.slice(0, 200), closedAt: now,
    ...(name ? { name } : {}),
    ...(g ? { group: { id: g.id, name: g.name, color: g.color, ...(g.autoNamed ? { autoNamed: true as const } : {}), ...(g.from ? { from: g.from } : {}) } } : {}),
    ...(t.pinned ? { pinned: true, ...(isTabHome(t.home) ? { home: t.home } : {}) } : {}),
    ...(t.muted === true ? { muted: true } : {}),
    ...(isEngineChoice(t.engine) ? { engine: t.engine } : {}),
    ...(t.profile ? { profile: t.profile } : {}),
    ...(validOpened(t.openedAt, now) ? { openedAt: t.openedAt } : {}),
    ...(scroll && (scroll.x || scroll.y) ? { scroll: { x: Math.round(scroll.x), y: Math.round(scroll.y) } } : {}),
    ...(isTabId(t.id) ? { tabId: t.id } : {}),
    ...(isTabId(t.parentId) && t.parentId !== t.id ? { parentId: t.parentId } : {}),
    ...(t.openedBy && isOpenedBy(t.openedBy) ? { openedBy: { appId: t.openedBy.appId, id: t.openedBy.id } } : {}),
    ...(before ? { before } : {}),
  };
}

/** Newest first; the oldest fall off past `CLOSED_CAP`. Deduplicate consecutive closes only for the same tab (including legacy unidentified tabs), address and profile. */
export function pushClosed(list: readonly ClosedTab[], e: ClosedTab): ClosedTab[] {
  const previous = list[0];
  const rest = previous?.url === e.url && previous.profile === e.profile && previous.tabId === e.tabId ? list.slice(1) : list;
  return [e, ...rest].slice(0, CLOSED_CAP);
}

/**
 * Several closes in one step, `entries` oldest first, so the last one is the newest record and comes back in front. Each goes
 * through `pushClosed`, so the cap and the same-tab rule are the same ones. A batch is no new record shape: it is plain records
 * plus `ids`, the sidebar ids that name exactly the ones that stayed, so `takeClosedById(list, ids)` is one Undo for all of them.
 * `kept` are the entries now in the ring (newest first), `dropped` the ones that did not stay, and `evicted` the older records
 * of `list` that this pushed out. Close only the tabs whose entries are in `kept`, and say so when `evicted` is not empty.
 */
export function pushClosedBatch(list: readonly ClosedTab[], entries: readonly ClosedTab[]): { list: ClosedTab[]; ids: string[]; kept: ClosedTab[]; dropped: ClosedTab[]; evicted: ClosedTab[] } {
  let next: ClosedTab[] = list.slice();
  for (const e of entries) next = pushClosed(next, e);
  const batch = new Set(entries), stays = new Set(next);
  const all = closedIds(next);
  const kept: ClosedTab[] = [], ids: string[] = [];
  next.forEach((e, i) => { if (batch.has(e)) { kept.push(e); ids.push(all[i] ?? ""); } });
  return { list: next, ids, kept, dropped: entries.filter((e) => !stays.has(e)), evicted: list.filter((e) => !stays.has(e)) };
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

/** How many closed tab ids one `kin:kept` question may name (spec 3.8 threads are short; the ring keeps `CLOSED_CAP`). */
export const KIN_KEPT_MAX = 40;

/**
 * Kin's `kin:kept` question (core/sidebar.ts `KIN_KEPT_ACTION`): of the closed tab ids the shell asked about, the ones "Reopen"
 * could still bring back, so a pulled thread offers Reopen only on those. `asked` is whatever the shell sent: anything that is
 * not a tab id is dropped, repeats count once, and at most `KIN_KEPT_MAX` are looked at. An id is kept when a record in the ring
 * has it as its own tab id (a record closed before records kept ids never matches; the ring never holds a private or agent tab)
 * and no tab with that id is open now. Ids only; nothing is read out of the records.
 */
export function keptClosedIds(list: readonly ClosedTab[], asked: unknown, open: ReadonlySet<string>): string[] {
  if (!Array.isArray(asked)) return [];
  const want = [...new Set(asked.filter(isTabId))].slice(0, KIN_KEPT_MAX);
  const ring = new Set<string>();
  for (const e of list) if (isTabId(e.tabId)) ring.add(e.tabId);
  return want.filter((id) => ring.has(id) && !open.has(id));
}

/** Whatever storage holds, as a safe list (a bad entry is dropped, not thrown on). */
export function readClosed(raw: unknown): ClosedTab[] {
  if (!Array.isArray(raw)) return [];
  const out: ClosedTab[] = [];
  for (const r of raw as Record<string, any>[]) {
    if (!r || typeof r.url !== "string" || !/^(https?:|mini:)/i.test(r.url)) continue;
    const from = r.group?.from === undefined ? undefined : readGroupFrom(r.group.from);
    const g = r.group && typeof r.group.id === "string" && typeof r.group.name === "string" ? { id: r.group.id, name: r.group.name.slice(0, 60), color: typeof r.group.color === "string" ? r.group.color : "#2f6fe4", ...(r.group.autoNamed === true ? { autoNamed: true as const } : {}), ...(from ? { from } : {}) } : undefined;
    const sc = r.scroll && Number.isFinite(r.scroll.x) && Number.isFinite(r.scroll.y) ? { x: r.scroll.x, y: r.scroll.y } : undefined;
    const name = tabName(r.name);
    out.push({ url: r.url, ...(name ? { name } : {}), title: typeof r.title === "string" ? r.title : "", closedAt: Number(r.closedAt) || 0, ...(g ? { group: g } : {}), ...(r.pinned ? { pinned: true, ...(isTabHome(r.home) ? { home: r.home } : {}) } : {}), ...(sc ? { scroll: sc } : {}), ...(typeof r.profile === "string" && /^project-[a-z0-9-]{1,32}$/.test(r.profile) ? { profile: r.profile } : {}), ...(validOpened(r.openedAt, Number(r.closedAt) || 0) ? { openedAt: r.openedAt } : {}),
      ...(r.muted === true ? { muted: true } : {}),
      ...(isEngineChoice(r.engine) ? { engine: r.engine } : {}),
      ...(isTabId(r.tabId) ? { tabId: r.tabId } : {}), ...(isTabId(r.parentId) && r.parentId !== r.tabId ? { parentId: r.parentId } : {}),
      ...(isOpenedBy(r.openedBy) ? { openedBy: { appId: r.openedBy.appId, id: r.openedBy.id } } : {}),
      ...(isBefore(r.before) ? { before: [...r.before] } : {}) });
  }
  return out.slice(0, CLOSED_CAP);
}

// ---------------------------------------------------------------- in the core sidebar (TAB-33, TAB-11)

/** The id prefix of a closed tab's sidebar entry. Never the id of a live tab (those come from `uid("t")`). */
export const CLOSED_ID = "closed:";
export const isClosedId = (id: unknown): id is string => typeof id === "string" && id.startsWith(CLOSED_ID);

/** A short stable hash of an address, so an entry's id stays the same publish after publish. */
function hash(s: string): string {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619) >>> 0;
  return h.toString(36);
}

/** One sidebar ID per record, stable even when another profile closes the same URL in the same instant. */
export function closedIds(list: readonly ClosedTab[]): string[] {
  const seen = new Set<string>();
  return list.map((e) => {
    const identity = e.tabId || e.profile ? JSON.stringify([e.url, e.profile ?? "", e.tabId ?? ""]) : e.url;
    const base = `${CLOSED_ID}${Math.max(0, Math.round(e.closedAt)).toString(36)}:${hash(identity)}`;
    let id = base;
    for (let n = 2; seen.has(id); n++) id = `${base}:${n}`;
    seen.add(id);
    return id;
  });
}

/** Start of the local day `t` falls on. */
export const dayStart = (t: number) => { const d = new Date(t); d.setHours(0, 0, 0, 0); return d.getTime(); };

/** The records closed today (local time), newest first, each with its sidebar id. */
export function closedToday(list: readonly ClosedTab[], now: number): { id: string; tab: ClosedTab }[] {
  const ids = closedIds(list);
  const from = dayStart(now);
  return list.map((tab, i) => ({ id: ids[i] ?? "", tab })).filter((x) => x.id && x.tab.closedAt >= from && x.tab.closedAt <= now);
}

/** A group whose tabs were closed: its saved id, name and colour (from the newest closed tab) and the sidebar ids of those tabs. */
export interface ClosedGroup { id: string; name: string; color: string; ids: string[] }

/**
 * The groups with two or more closed tabs among these rows (as `closedToday` gives them, newest first), the group whose tab
 * closed last first, each with its tabs' ids in ring order. A pinned record is left out (reopening never puts a pinned tab back in
 * a group), and so is a group whose id is not a plain tab id, so `reopenGroup:<id>` always fits an action id.
 */
export function closedGroups(rows: readonly { id: string; tab: ClosedTab }[]): ClosedGroup[] {
  const found = new Map<string, ClosedGroup>();
  for (const { id, tab } of rows) {
    const g = tab.group;
    if (!id || !g || tab.pinned || !isTabId(g.id)) continue;
    const have = found.get(g.id);
    if (have) have.ids.push(id);
    else found.set(g.id, { id: g.id, name: g.name, color: g.color, ids: [id] });
  }
  return [...found.values()].filter((g) => g.ids.length >= 2);
}

/** One closed group as a list row: its saved id, name and colour, how many tabs would come back, and when the newest one closed. */
export interface ClosedGroupRow { id: string; name: string; color: string; count: number; closedAt: number }

/** `closedGroups` as rows for a list (History): the same groups, newest first, with a count and a time instead of ids. */
export function closedGroupRows(rows: readonly { id: string; tab: ClosedTab }[]): ClosedGroupRow[] {
  const closedAt = new Map(rows.map((r) => [r.id, r.tab.closedAt]));
  return closedGroups(rows).map(({ id, name, color, ids }) => ({ id, name, color, count: ids.length, closedAt: closedAt.get(ids[0] ?? "") ?? 0 }));
}

/**
 * Take the records with these sidebar ids out of the ring (one reopen each, like Shift+Cmd+T's pop). `taken` keeps the
 * ring's order (newest first); an id that is not in the ring any more is skipped, so a second press reopens nothing twice.
 */
export function takeClosedById(list: readonly ClosedTab[], ids: readonly string[]): { taken: ClosedTab[]; rest: ClosedTab[] } {
  const want = new Set(ids);
  const all = closedIds(list);
  const taken: ClosedTab[] = [], rest: ClosedTab[] = [];
  list.forEach((e, i) => { (want.has(all[i] ?? "") ? taken : rest).push(e); });
  return { taken, rest };
}
