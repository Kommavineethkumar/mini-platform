// Rooms (docs/design/mini-vision/ROOMS-SPEC.md): a room is a saved arrangement of panes, what each pane held and which
// tabs belong to it. The sidebar draws every room as a tiny copy of the screen; one click puts the whole arrangement back.
//
// This file is the pure part: types, building a room from the arrangement on screen, the layout a room makes, the autosave
// merge, the geometry the miniature draws, list edits, membership, the "you keep using this split" detector, and parsing.
// No signals and no storage here (state/roomsStore.ts owns those). The saved-layout helpers it reuses are the pure exports
// of state/savedLayouts.ts; nothing here changes them.
import { CORE, DETENTS, MIN_PANE, columnSlots, columns, dockOf, sidePanelOf, type Mode, type ShellLayout, type ViewItem } from "./layout";
import { bundleLayout, captureLayout, cleanName, matchesSaved, parseSavedLayout, type BundleEnv, type BundleResult, type SavedLayout } from "./savedLayouts";
import { checkEntryKin } from "@mini/types";
import { keyOf, pilesOf, timeOf, type Pile, type SbEntry } from "./sidebarModel";
import { parseLanes, type RoomLanes } from "./lanes";
import { mergeList, mergeParts } from "./twoWindows";
import { parseFork, type ForkInfo } from "./forkMoment";
import { AGENT_APP, TERMINAL_APP } from "./labs";

// ---------------------------------------------------------------- types

/** Where a view sits: the three columns, the dock, the sidebar panel. */
export type PaneKey = "c0" | "c1" | "c2" | "dock" | "side";
export const PANE_KEYS: readonly PaneKey[] = ["c0", "c1", "c2", "dock", "side"];

/** How a thing is related to the thing it came from (Kin, spec 3.8). */
export type KinRel = "opened" | "cites" | "found" | "made" | "forked";
export const KIN_RELS: readonly KinRel[] = ["opened", "cites", "found", "made", "forked"];
/** One inbound link: this entry came from `from`. Ids only, never the other side's title or address. */
export interface KinLink { rel: KinRel; from: { appId: string; id: string }; at: number }

/** A tab (SbEntry) remembered by identity. Never stored for a private or redacted entry. */
export interface EntryRef {
  appId: string;
  id: string;
  /** Display cache so a room draws before its app has published, trimmed to 120 characters. */
  title?: string;
  /** Origin and path only: query and fragment are dropped before storing. */
  url?: string;
  /** Where it came from (Kin), newest first, at most 3. */
  from?: KinLink[];
}

/** What one pane held. */
export interface PaneTabs {
  active: EntryRef | null;
  /** Most recent first, at most 6, never the active one. */
  recent: EntryRef[];
}

export type RoomOrigin = "split" | "save" | "tidy" | "stack" | "layout" | "team";

export interface Room {
  /** "rm_" and 8 base36 characters. */
  id: string;
  name: string;
  color?: string;
  /** Always kind "bundle": made with `captureLayout`, applied with `bundleLayout`. Not stored in the saved layouts list. */
  layout: SavedLayout;
  tabs: Partial<Record<PaneKey, PaneTabs>>;
  /** A pile id (`g:<appId>:<groupId>`): that group's tabs are members without being listed one by one. */
  stack?: string;
  /** Members a pile cannot express (notes, files, runs, a loose tab moved in). At most 40. */
  members: EntryRef[];
  /** The pane that had focus when the room was last left. */
  focus: PaneKey;
  /** One pane shown alone, or null. */
  zoom: PaneKey | null;
  origin: RoomOrigin;
  /** The person placed it in the list: shown above the recency-sorted rooms, by `order`. */
  pinned: boolean;
  order?: number;
  visitedAt: number;
  /** Epoch ms of the last 30 visits. */
  visits: number[];
  createdAt: number;
  updatedAt: number;
  /** Lanes (labs.lanes, state/lanes.ts): the room's items sorted into named lanes. Kept with the lab off, never drawn then. */
  lanes?: RoomLanes;
  /** Fork the moment (labs.fork, state/forkMoment.ts): made from a moment on the desk tape; kept with the lab off, drawn only with it on. */
  fork?: ForkInfo;
}

export interface ArrangementSeen { n: number; firstAt: number; lastAt: number; ms: number; days: number[] }

export interface RoomsState {
  v: 1;
  rooms: Room[];
  /** Arrangement signature -> sightings, at most 30, the oldest evicted. */
  seen: Record<string, ArrangementSeen>;
  /** Signatures the person answered "Not now" for, at most 30. */
  dismissed: string[];
  /** When the last suggestion was shown (one a day at most). */
  suggestedAt?: number;
}

export const ROOMS_VERSION = 1 as const;
export const MAX_ROOMS = 24;
export const MAX_MEMBERS = 40;
export const MAX_RECENT = 6;
/** Rows of rooms before the list folds into "All rooms (N)". */
export const LIST_ROWS = 8;
export const MAX_SEEN = 30;
export const MAX_DISMISSED = 30;
export const MAX_VISITS = 30;
export const MAX_TITLE = 120;
/** Hard cap on the stored JSON, in characters. */
export const MAX_STORED = 200_000;
/** A split is worth suggesting after this long on screen in total… */
export const SUGGEST_MS = 10 * 60_000;
/** …or when seen on this many different days. */
export const SUGGEST_DAYS = 2;
/** At most one suggestion in this long. */
export const SUGGEST_GAP = 24 * 3_600_000;

export const emptyRooms = (): RoomsState => ({ v: ROOMS_VERSION, rooms: [], seen: {}, dismissed: [] });
export const newRoomId = (rand: () => number = Math.random) => `rm_${Array.from({ length: 8 }, () => Math.floor(rand() * 36).toString(36)).join("")}`;

// ---------------------------------------------------------------- arrangement

/** The pane key of a view on screen, or null when it is not in a column, the dock or the panel. */
export function paneKeyOf(l: ShellLayout, id: string, maxCols: Mode = l.mode): PaneKey | null {
  const k = columnSlots(l, Math.min(l.mode, maxCols) as Mode).findIndex((c) => c?.id === id);
  if (k >= 0) return `c${k}` as PaneKey;
  if (dockOf(l)?.id === id) return "dock";
  if (sidePanelOf(l)?.id === id) return "side";
  return null;
}
/** The view in a pane, or undefined. */
export function viewAt(l: ShellLayout, key: PaneKey, maxCols: Mode = l.mode): ViewItem | undefined {
  if (key === "dock") return dockOf(l);
  if (key === "side") return sidePanelOf(l);
  return columnSlots(l, Math.min(l.mode, maxCols) as Mode)[Number(key.slice(1))] ?? undefined;
}

/**
 * A stable signature of an arrangement: how many columns, and which app and view sits in each column and the dock. No
 * titles, params, sizes or addresses, so the same split with other pages open is the same arrangement.
 */
export function arrangementSig(l: ShellLayout, maxCols: Mode = l.mode): string {
  const n = Math.min(l.mode, maxCols) as Mode;
  const cols = columnSlots(l, n).map((c) => (c ? `${c.appId}:${c.viewId}` : "-"));
  const d = dockOf(l);
  return `${n}|${cols.join(",")}|${d ? `${d.appId}:${d.viewId}` : ""}`;
}
/** Two or more panes, or one pane and a dock: an arrangement worth remembering. */
export const isSplit = (l: ShellLayout) => columns(l).length + Number(!!dockOf(l)) >= 2;

// ---------------------------------------------------------------- entries

const clip = (s: string | undefined, n: number) => (s ? s.slice(0, n) : undefined);
/** Origin and path only; anything that is not a web address is not kept. */
export function cleanUrl(u: string | undefined): string | undefined {
  if (!u) return undefined;
  try {
    const x = new URL(u);
    if (x.protocol !== "http:" && x.protocol !== "https:") return undefined;
    return `${x.origin}${x.pathname}`.slice(0, 2048);
  } catch { return undefined; }
}
/** An entry that must never be written into a room. */
export const isPrivate = (e: Pick<SbEntry, "private" | "redacted">) => !!(e.private || e.redacted);

/** A reference to an entry, or null for a private one. */
export function refOf(e: SbEntry): EntryRef | null {
  if (isPrivate(e)) return null;
  const r: EntryRef = { appId: e.appId, id: e.id };
  const t = clip(e.title, MAX_TITLE);
  if (t) r.title = t;
  const u = cleanUrl(e.url);
  if (u) r.url = u;
  // Kin the app published (only present while the Kin lab is on, see `kinEntries`), oldest added first so the newest leads.
  return kinLinksOf(e).reduceRight((ref, k) => addKin(ref, k), r);
}
export const refKey = (r: Pick<EntryRef, "appId" | "id">) => keyOf(r);

/**
 * Which entries a pane holds: the rows its view owns (`ownerInstance`), or, for an app shown in exactly one pane, that
 * app's rows with no owner. The active one first.
 */
export function paneEntries(l: ShellLayout, key: PaneKey, entries: readonly SbEntry[], maxCols: Mode = l.mode): SbEntry[] {
  const v = viewAt(l, key, maxCols);
  if (!v) return [];
  const sameApp = l.items.filter((i) => i.appId === v.appId).length;
  const mine = entries.filter((e) => e.appId === v.appId && (e.ownerInstance ? e.ownerInstance === v.id : sameApp === 1));
  return [...mine].sort((a, b) => Number(!!b.state?.active) - Number(!!a.state?.active) || (timeOf(b) ?? 0) - (timeOf(a) ?? 0));
}

/**
 * The tab a view itself says it shows: an id, null for "none, or a private one", undefined when it does not say. Two panes of
 * one app can each publish the whole list, so a row's own active mark may be the other pane's; the view's word is better.
 */
export type ActiveTabOf = (viewId: string) => string | null | undefined;

/** What each pane holds, as references (private entries leave a pane with no refs). */
export function tabsOf(l: ShellLayout, entries: readonly SbEntry[], maxCols: Mode = l.mode, activeTab?: ActiveTabOf): Partial<Record<PaneKey, PaneTabs>> {
  const out: Partial<Record<PaneKey, PaneTabs>> = {};
  for (const key of PANE_KEYS) {
    const view = viewAt(l, key, maxCols);
    if (!view) continue;
    const list = paneEntries(l, key, entries, maxCols);
    const said = activeTab?.(view.id);
    const act = said === undefined ? list.find((e) => e.state?.active) : list.find((e) => e.id === said);
    const active = act ? refOf(act) : null;
    const recent = list.filter((e) => e !== act).flatMap((e) => { const r = refOf(e); return r ? [r] : []; }).slice(0, MAX_RECENT);
    out[key] = { active, recent };
  }
  return out;
}

// ---------------------------------------------------------------- building and applying

export interface RoomEnv {
  maxCols: Mode;
  now: number;
  activeTab?: ActiveTabOf;
  /** Panes still being put back to the tab they had: what the room remembers for them is kept, not what they show meanwhile. */
  restoring?: ReadonlySet<PaneKey>;
}

/** A new room from the arrangement on screen. */
export function roomFromArrangement(l: ShellLayout, entries: readonly SbEntry[], env: RoomEnv, o: { id: string; name: string; origin: RoomOrigin; focusedId?: string | null; stack?: string }): Room {
  const layout = captureLayout(l, env.maxCols, { id: o.id, name: o.name, kind: "bundle", pinned: false, now: env.now });
  const focus = (o.focusedId && paneKeyOf(l, o.focusedId, env.maxCols)) || "c0";
  const room: Room = {
    id: o.id, name: cleanName(o.name) || "Room", layout, tabs: tabsOf(l, entries, env.maxCols, env.activeTab), members: [], focus, zoom: null,
    origin: o.origin, pinned: false, visitedAt: env.now, visits: [env.now], createdAt: env.now, updatedAt: env.now,
  };
  if (o.stack) room.stack = o.stack;
  return room;
}

/** The single-pane layout a zoomed room shows: the zoomed view alone in one column. */
function zoomed(s: SavedLayout, key: PaneKey): SavedLayout {
  const pick = key === "dock" ? (s.dock?.appId && s.dock.viewId ? { appId: s.dock.appId, viewId: s.dock.viewId, params: s.dock.params } : null)
    : key === "side" ? s.sidePanel ?? null
    : (s.panes ?? []).find((p) => `c${p.col}` === key) ?? null;
  if (!pick) return s;
  const { dock: _d, ...rest } = s;
  return { ...rest, mode: 1, weights: [1], panes: [{ col: 0, appId: pick.appId, viewId: pick.viewId, ...(pick.params !== undefined ? { params: pick.params } : {}) }] };
}

/**
 * The layout a room makes from what is on screen: its views in its columns at its ratios (moved, not reopened, when already
 * open), fitted to the window's columns. A zoomed room shows its zoomed pane alone. The views it drops are returned in
 * `closed`, but entering a room parks them rather than closing them (see roomsStore `enterRoom`).
 */
export function roomLayout(room: Room, l: ShellLayout, env: BundleEnv): BundleResult & { focusKey: PaneKey } {
  const s = room.zoom ? zoomed(room.layout, room.zoom) : room.layout;
  const r = bundleLayout(l, s, env);
  const want = room.zoom ? "c0" : room.focus;
  const v = viewAt(r.layout, want, env.maxCols);
  return { ...r, focus: v?.id ?? r.focus, focusKey: v ? want : "c0" };
}

/** Is the screen showing this room's arrangement (same shape, same views in the same columns). */
export const isRoomOnScreen = (room: Room, l: ShellLayout, maxCols: Mode) => matchesSaved(l, room.zoom ? zoomed(room.layout, room.zoom) : room.layout, maxCols);

/**
 * Autosave: take the arrangement, tabs and focus on screen back into the room. When the window is too narrow to show all
 * the room's columns, or the room is zoomed, its layout is kept as it was (only tabs and focus follow), so columns hidden
 * by a narrow window are never lost. A pane that the screen no longer shows keeps the tabs it had.
 */
export function syncRoom(room: Room, l: ShellLayout, entries: readonly SbEntry[], env: RoomEnv, focusedId?: string | null): Room {
  const narrow = room.layout.mode > env.maxCols;
  const keepLayout = narrow || !!room.zoom || (!columns(l).length && !dockOf(l));
  const layout = keepLayout ? room.layout : captureLayout(l, env.maxCols, { id: room.layout.id, name: room.name, kind: "bundle", pinned: false, now: env.now, createdAt: room.layout.createdAt });
  const live = tabsOf(l, entries, env.maxCols, env.activeTab);
  const tabs: Partial<Record<PaneKey, PaneTabs>> = keepLayout ? { ...room.tabs } : {};
  for (const [shown, t] of Object.entries(live) as [PaneKey, PaneTabs][]) {
    // A pane shown alone sits in the first column, but its tabs are its own pane's.
    const k = roomKeyOf(room, shown);
    const before = room.tabs[k];
    // An app that published nothing yet keeps what the room remembered for that pane, and so does a pane still being restored.
    const waiting = env.restoring?.has(k) || (!t.active && !t.recent.length);
    tabs[k] = waiting && before && viewAt(l, shown, env.maxCols)?.appId === paneAppOf(room, k) ? before : t;
  }
  keepKin(tabs, room);
  const focusKey = focusedId ? paneKeyOf(l, focusedId, env.maxCols) : null;
  return { ...room, layout, tabs, focus: room.zoom ? room.focus : focusKey ?? room.focus, updatedAt: env.now };
}

/** The room's own pane behind a pane on screen: a pane shown alone is drawn in the first column. */
const roomKeyOf = (room: Room, shown: PaneKey): PaneKey => (room.zoom && shown === "c0" ? room.zoom : shown);

/** One pane to put back to the tab it had when the room was left. */
export interface TabToRestore {
  /** The room's pane. */
  key: PaneKey;
  /** The view on screen showing it. */
  viewId: string;
  ref: EntryRef;
}

/**
 * The tabs to bring back after a room's arrangement is on screen: for each pane that still shows the app the room keeps
 * there, the tab it was on. A pane with no tab remembered is left as it is.
 */
export function tabsToRestore(room: Room, l: ShellLayout, maxCols: Mode = l.mode): TabToRestore[] {
  return PANE_KEYS.flatMap((shown) => {
    const v = viewAt(l, shown, maxCols);
    if (!v) return [];
    const key = roomKeyOf(room, shown);
    const ref = room.tabs[key]?.active;
    return ref && ref.appId === v.appId && paneAppOf(room, key) === v.appId ? [{ key, viewId: v.id, ref }] : [];
  });
}

/**
 * What to do now about one tab to restore. "wait": its app has not published its rows yet. "done": the pane shows it
 * already. "gone": it was closed since, or may not be opened now (private, hidden from view). "show": ask its pane for it.
 */
export function restoreStep(t: TabToRestore, entries: readonly SbEntry[], onScreen: ReadonlySet<string>, activeTab?: ActiveTabOf): "wait" | "done" | "gone" | "show" {
  const rows = entries.filter((e) => e.appId === t.ref.appId);
  if (!rows.length) return "wait";
  const row = rows.find((e) => e.id === t.ref.id);
  if (!row || isPrivate(row)) return "gone";
  // Another pane on screen shows it now: taking it from there would change a pane that is already right.
  if (row.ownerInstance && row.ownerInstance !== t.viewId && onScreen.has(row.ownerInstance)) return "gone";
  const said = activeTab?.(t.viewId);
  const active = said === undefined ? !!row.state?.active && (!row.ownerInstance || row.ownerInstance === t.viewId) : said === row.id;
  return active ? "done" : "show";
}

/** The app a room keeps in a pane, or undefined. */
export function paneAppOf(room: Room, key: PaneKey): string | undefined {
  const s = room.layout;
  if (key === "dock") return s.dock?.appId;
  if (key === "side") return s.sidePanel?.appId;
  return (s.panes ?? []).find((p) => `c${p.col}` === key)?.appId;
}

// ---------------------------------------------------------------- the miniature

export interface Cell {
  key: PaneKey;
  appId: string;
  viewId: string;
  /** Left edge and width as fractions of the miniature (columns only). */
  x: number;
  w: number;
  /** Has the focus when the room was last left. */
  focus: boolean;
  /** The title of the pane's active tab when the room remembers one. */
  title?: string;
  /** Column index for a column; -1 for the dock. */
  col: number;
}
export interface Cells {
  cols: Cell[];
  dock: (Cell & { span: "first" | "all" }) | null;
  /** The sidebar panel, drawn as a notch. */
  side: Cell | null;
  /** Number of column slots the room has (its mode). */
  mode: Mode;
}

/** The geometry a miniature draws: a cell per column at its ratio, the dock as a band, the side panel as a notch. */
export function cellsOf(room: Room): Cells {
  const s = room.zoom ? zoomed(room.layout, room.zoom) : room.layout;
  const mode = s.mode;
  const ws = s.weights.length === mode ? s.weights : Array.from({ length: mode }, () => 1);
  const total = ws.reduce((a, b) => a + b, 0) || 1;
  let x = 0;
  const starts = ws.map((w) => { const at = x; x += w / total; return at; });
  const title = (k: PaneKey) => (room.zoom && k === "c0" ? room.tabs[room.zoom] : room.tabs[k])?.active?.title;
  const cols: Cell[] = (s.panes ?? []).filter((p) => p.col < mode).sort((a, b) => a.col - b.col).map((p) => {
    const key = `c${p.col}` as PaneKey;
    return { key, appId: p.appId, viewId: p.viewId, x: starts[p.col] ?? 0, w: (ws[p.col] ?? 1) / total, focus: room.zoom ? key === "c0" : room.focus === key, title: title(key), col: p.col };
  });
  const d = s.dock?.appId && s.dock.viewId ? s.dock : null;
  const dock = d ? { key: "dock" as const, appId: d.appId!, viewId: d.viewId!, x: 0, w: d.span === "all" ? 1 : (ws[0] ?? 1) / total, focus: room.focus === "dock", title: title("dock"), col: -1, span: d.span } : null;
  const side = s.sidePanel ? { key: "side" as const, appId: s.sidePanel.appId, viewId: s.sidePanel.viewId, x: 0, w: 0, focus: room.focus === "side", title: title("side"), col: -1 } : null;
  return { cols, dock, side, mode };
}

/** Snap a fraction to the nearest detent within `catchF`; otherwise leave it. */
export function snapWeight(f: number, catchF = 0.03, detents: readonly number[] = DETENTS): number {
  let best = f;
  let gap = catchF;
  for (const d of detents) { const g = Math.abs(d - f); if (g <= gap) { gap = g; best = d; } }
  return best;
}

/**
 * Move the seam between column `i` and `i + 1` of a room by `df` (a fraction of the stage). Each side keeps at least
 * `MIN_PANE` of a `stageW` wide stage; the seam snaps to the detents (1/4, 1/3, 1/2, 2/3, 3/4) unless `free`.
 */
export function resizeRoom(room: Room, i: number, df: number, o: { stageW: number; free?: boolean; now: number }): Room {
  const s = room.layout;
  const ws = s.weights.length === s.mode ? [...s.weights] : Array.from({ length: s.mode }, () => 1);
  if (i < 0 || i + 1 >= ws.length) return room;
  const total = ws.reduce((a, b) => a + b, 0) || 1;
  const f = ws.map((w) => w / total);
  const pair = f[i] + f[i + 1];
  const minF = Math.min(pair / 2, MIN_PANE / Math.max(1, o.stageW));
  const before = f.slice(0, i).reduce((a, b) => a + b, 0);
  let seam = before + f[i] + df;
  if (!o.free) seam = snapWeight(seam);
  seam = Math.max(before + minF, Math.min(before + pair - minF, seam));
  f[i] = seam - before;
  f[i + 1] = pair - f[i];
  const weights = f.map((x) => Math.round(x * s.mode * 1000) / 1000);
  const panes = (s.panes ?? []).map((p) => ({ ...p, size: weights[p.col] }));
  return { ...room, layout: { ...s, weights, panes, updatedAt: o.now }, updatedAt: o.now };
}

// ---------------------------------------------------------------- the list

/** The rooms in list order: the ones the person placed (by `order`), then the rest, most recently visited first. */
export function orderedRooms(rooms: readonly Room[]): Room[] {
  const pinned = rooms.filter((r) => r.pinned).sort((a, b) => (a.order ?? 0) - (b.order ?? 0) || b.visitedAt - a.visitedAt);
  const rest = rooms.filter((r) => !r.pinned).sort((a, b) => b.visitedAt - a.visitedAt || a.createdAt - b.createdAt);
  return [...pinned, ...rest];
}

const editRoom = (s: RoomsState, id: string, f: (r: Room) => Room): RoomsState =>
  s.rooms.some((r) => r.id === id) ? { ...s, rooms: s.rooms.map((r) => (r.id === id ? f(r) : r)) } : s;

/** Add a room (newest first). Refused (state returned as is) when the list is full or the id is taken. */
export function addRoom(s: RoomsState, room: Room): RoomsState {
  if (s.rooms.length >= MAX_ROOMS || s.rooms.some((r) => r.id === room.id)) return s;
  // A room now covers this arrangement: forget the sightings so it is not suggested again.
  const seen = { ...s.seen };
  delete seen[sigOfSaved(room.layout)];
  return { ...s, rooms: [room, ...s.rooms.map(removeRefs(room))], seen };
}
/** The signature of a saved layout's arrangement (the same as `arrangementSig` of the layout it makes). */
export function sigOfSaved(sv: SavedLayout): string {
  const cols = Array.from({ length: sv.mode }, (_, k) => { const p = (sv.panes ?? []).find((x) => x.col === k); return p ? `${p.appId}:${p.viewId}` : "-"; });
  return `${sv.mode}|${cols.join(",")}|${sv.dock?.appId && sv.dock.viewId ? `${sv.dock.appId}:${sv.dock.viewId}` : ""}`;
}

/** Rename. An empty name keeps the old one. */
export const renameRoom = (s: RoomsState, id: string, name: string, now: number): RoomsState => {
  const n = cleanName(name);
  return n ? editRoom(s, id, (r) => ({ ...r, name: n, layout: { ...r.layout, name: n }, updatedAt: now })) : s;
};

/** Place a room at position `to` of the list as drawn (`orderedRooms`); every placed room is then pinned in that order. */
export function moveRoom(s: RoomsState, id: string, to: number, now: number): RoomsState {
  const list = orderedRooms(s.rooms);
  const from = list.findIndex((r) => r.id === id);
  if (from < 0) return s;
  const next = [...list];
  const [r] = next.splice(from, 1);
  const at = Math.max(0, Math.min(next.length, to));
  next.splice(at, 0, r);
  // Everything above and including the moved room becomes placed, so the order the person made holds.
  const placed = new Set(next.slice(0, at + 1).map((x) => x.id));
  return { ...s, rooms: s.rooms.map((x) => (placed.has(x.id) ? { ...x, pinned: true, order: next.findIndex((y) => y.id === x.id), ...(x.id === id ? { updatedAt: now } : {}) } : x)) };
}
/** Back to recency order. */
export const unpinRoom = (s: RoomsState, id: string, now: number): RoomsState => editRoom(s, id, (r) => { const { order: _o, ...rest } = r; return { ...rest, pinned: false, updatedAt: now }; });
/** Seasons: exactly these rooms placed at the top of the list, in this order; every other room goes back to recency order. Unknown ids are skipped. */
export function placeExactly(rs: RoomsState, ids: readonly string[], now: number): RoomsState {
  const want = ids.filter((id, i) => ids.indexOf(id) === i && rs.rooms.some((r) => r.id === id));
  let s = rs;
  for (const r of rs.rooms) if (r.pinned && !want.includes(r.id)) s = unpinRoom(s, r.id, now);
  want.forEach((id, i) => { s = moveRoom(s, id, i, now); });
  return s;
}

/** Delete a room. Returns the new state, the room and its index, for an Undo. Its tabs stay open: rooms never own tabs. */
export function deleteRoom(s: RoomsState, id: string): { state: RoomsState; removed: Room | null; index: number } {
  const index = s.rooms.findIndex((r) => r.id === id);
  if (index < 0) return { state: s, removed: null, index: -1 };
  return { state: { ...s, rooms: s.rooms.filter((r) => r.id !== id) }, removed: s.rooms[index], index };
}
/** Undo a delete: the room comes back with its id, at its place. Refused when the list is full or the id is in use again. */
export function restoreRoom(s: RoomsState, room: Room, index: number): RoomsState {
  if (s.rooms.length >= MAX_ROOMS || s.rooms.some((r) => r.id === room.id)) return s;
  const rooms = [...s.rooms];
  rooms.splice(Math.max(0, Math.min(rooms.length, index)), 0, room);
  return { ...s, rooms };
}

/** Record a visit. */
export const visitRoom = (s: RoomsState, id: string, now: number): RoomsState =>
  editRoom(s, id, (r) => ({ ...r, visitedAt: now, visits: [...r.visits, now].slice(-MAX_VISITS) }));

/** Replace a room (autosave, resize). Dropped when it is older than what is stored (last write wins by `updatedAt`). */
export const putRoom = (s: RoomsState, room: Room): RoomsState => editRoom(s, room.id, (r) => (room.updatedAt < r.updatedAt ? r : room));

/** Zoom one pane alone, or back to the whole arrangement. */
export const zoomRoom = (s: RoomsState, id: string, key: PaneKey | null, now: number): RoomsState => editRoom(s, id, (r) => ({ ...r, zoom: key, updatedAt: now }));

// ---------------------------------------------------------------- membership (one room per entry)

const removeRefs = (keep: Room) => (r: Room): Room => {
  const ks = new Set(roomRefs(keep).map(refKey));
  const members = r.members.filter((m) => !ks.has(refKey(m)));
  return members.length === r.members.length ? r : { ...r, members };
};
/** Every reference a room holds: its panes' tabs, then its explicit members. */
export function roomRefs(room: Room): EntryRef[] {
  const out: EntryRef[] = [];
  const seen = new Set<string>();
  const add = (r: EntryRef | null | undefined) => { if (r && !seen.has(refKey(r))) { seen.add(refKey(r)); out.push(r); } };
  const order: PaneKey[] = [room.focus, ...PANE_KEYS.filter((k) => k !== room.focus)];
  for (const k of order) { const t = room.tabs[k]; if (t) { add(t.active); t.recent.forEach(add); } }
  room.members.forEach(add);
  return out;
}
/** The room an entry belongs to: by its pile (a room made from a stack), its panes' tabs or its members. Null in the hallway. */
export function roomOfEntry(rooms: readonly Room[], e: SbEntry): Room | null {
  const k = keyOf(e);
  const pile = e.group ? `g:${e.appId}:${e.group.id}` : null;
  return rooms.find((r) => (pile && r.stack === pile) || roomRefs(r).some((x) => refKey(x) === k)) ?? null;
}
/** Put an entry in a room (taking it out of any other). Private entries are refused. */
export function addMember(s: RoomsState, roomId: string, e: SbEntry, now: number): RoomsState {
  const ref = refOf(e);
  const room = s.rooms.find((r) => r.id === roomId);
  if (!ref || !room) return s;
  const k = refKey(ref);
  const rooms = s.rooms.map((r) => {
    if (r.id === roomId) return roomRefs(r).some((x) => refKey(x) === k) ? r : { ...r, members: [ref, ...r.members].slice(0, MAX_MEMBERS), updatedAt: now };
    return dropRef(r, k, now);
  });
  return { ...s, rooms };
}
function dropRef(r: Room, k: string, now: number): Room {
  let changed = false;
  const members = r.members.filter((m) => { if (refKey(m) !== k) return true; changed = true; return false; });
  const tabs: Partial<Record<PaneKey, PaneTabs>> = {};
  for (const [key, t] of Object.entries(r.tabs) as [PaneKey, PaneTabs][]) {
    const drop = !!t.active && refKey(t.active) === k;
    if (drop) changed = true;
    const active = drop ? null : t.active;
    const recent = t.recent.filter((x) => { if (refKey(x) !== k) return true; changed = true; return false; });
    tabs[key] = { active, recent };
  }
  return changed ? { ...r, members, tabs, updatedAt: now } : r;
}
/** Take an entry out of every room: it goes to the hallway. */
export const removeMember = (s: RoomsState, e: Pick<SbEntry, "appId" | "id">, now: number): RoomsState => ({ ...s, rooms: s.rooms.map((r) => dropRef(r, keyOf(e), now)) });

export interface RoomRow { entry: SbEntry; pane: PaneKey | null }
/**
 * A room's live rows, in order: the focused pane's tabs, the other panes', then the stack's, then explicit members, each
 * group newest first. References whose entry is gone are left out.
 */
export function roomRows(room: Room, entries: readonly SbEntry[], piles: readonly Pile[] = []): RoomRow[] {
  const byKey = new Map(entries.map((e) => [keyOf(e), e] as const));
  const out: RoomRow[] = [];
  const seen = new Set<string>();
  const push = (e: SbEntry | undefined, pane: PaneKey | null) => { if (e && !seen.has(keyOf(e))) { seen.add(keyOf(e)); out.push({ entry: e, pane }); } };
  const newest = (xs: SbEntry[]) => xs.sort((a, b) => (timeOf(b) ?? 0) - (timeOf(a) ?? 0));
  const order: PaneKey[] = [room.focus, ...PANE_KEYS.filter((k) => k !== room.focus)];
  for (const k of order) {
    const t = room.tabs[k];
    if (!t) continue;
    const act = t.active ? byKey.get(refKey(t.active)) : undefined;
    push(act, k);
    newest(t.recent.flatMap((r) => { const e = byKey.get(refKey(r)); return e ? [e] : []; })).forEach((e) => { push(e, k); });
  }
  const pile = room.stack ? piles.find((p) => p.id === room.stack) : undefined;
  if (pile) newest([...pile.entries]).forEach((e) => { push(e, null); });
  newest(room.members.flatMap((r) => { const e = byKey.get(refKey(r)); return e ? [e] : []; })).forEach((e) => { push(e, null); });
  return out;
}

/** Entries in no room and no pile: the hallway, newest first. Private entries stay listed (they are only never stored). */
export function hallway(rooms: readonly Room[], entries: readonly SbEntry[], appName: (appId: string) => string = (a) => a): { loose: SbEntry[]; piles: Pile[] } {
  // Pinned tabs stand in the strip above the rooms (ROOMS-SPEC.md, E13), as they do in the other layouts.
  const { piles, loose } = pilesOf(entries.filter((e) => !(e.pinned && e.kind === "tab")), appName);
  const inRoom = (e: SbEntry) => !!roomOfEntry(rooms, e);
  return {
    loose: loose.filter((e) => !inRoom(e)).sort((a, b) => (timeOf(b) ?? 0) - (timeOf(a) ?? 0)),
    piles: piles.filter((p) => !rooms.some((r) => r.stack === p.id)),
  };
}

// ---------------------------------------------------------------- "you keep opening this split"

const dayOf = (t: number) => { const d = new Date(t); return d.getFullYear() * 10000 + (d.getMonth() + 1) * 100 + d.getDate(); };

/**
 * Note that an arrangement settled on screen at `now`, and was on screen for `ms` since the last note. Only splits count
 * (two panes, or a pane and a dock), and only ones no room already makes.
 */
export function noteArrangement(s: RoomsState, l: ShellLayout, maxCols: Mode, now: number, ms = 0): RoomsState {
  if (!isSplit(l) || s.rooms.some((r) => matchesSaved(l, r.layout, maxCols))) return s;
  const sig = arrangementSig(l, maxCols);
  const was = s.seen[sig];
  const day = dayOf(now);
  const next: ArrangementSeen = was
    ? { n: was.n + 1, firstAt: was.firstAt, lastAt: now, ms: was.ms + Math.max(0, ms), days: was.days.includes(day) ? was.days : [...was.days, day].slice(-7) }
    : { n: 1, firstAt: now, lastAt: now, ms: Math.max(0, ms), days: [day] };
  const seen = { ...s.seen, [sig]: next };
  const keys = Object.keys(seen);
  if (keys.length > MAX_SEEN) keys.sort((a, b) => seen[a].lastAt - seen[b].lastAt).slice(0, keys.length - MAX_SEEN).forEach((k) => { delete seen[k]; });
  return { ...s, seen };
}
/** Add time on screen to an arrangement already seen (the timer ticks while the window shows it). */
export function creditArrangement(s: RoomsState, sig: string, ms: number): RoomsState {
  const was = s.seen[sig];
  return was && ms > 0 ? { ...s, seen: { ...s.seen, [sig]: { ...was, ms: was.ms + ms } } } : s;
}
/** Offer "Save as a room?" for what is on screen: seen on two days or ten minutes in all, not dismissed, not a room yet, none in the last day. */
export function shouldSuggest(s: RoomsState, l: ShellLayout, maxCols: Mode, now: number): boolean {
  if (!isSplit(l) || s.rooms.length >= MAX_ROOMS) return false;
  if (s.suggestedAt && now - s.suggestedAt < SUGGEST_GAP) return false;
  const sig = arrangementSig(l, maxCols);
  if (s.dismissed.includes(sig)) return false;
  if (s.rooms.some((r) => matchesSaved(l, r.layout, maxCols))) return false;
  const seen = s.seen[sig];
  return !!seen && (seen.days.length >= SUGGEST_DAYS || seen.ms >= SUGGEST_MS);
}
/** "Not now": never suggest this arrangement again. */
export const dismissSuggestion = (s: RoomsState, l: ShellLayout, maxCols: Mode, now: number): RoomsState =>
  ({ ...s, dismissed: [...s.dismissed.filter((d) => d !== arrangementSig(l, maxCols)), arrangementSig(l, maxCols)].slice(-MAX_DISMISSED), suggestedAt: now });

/** The suggestion's words: "You keep opening Browser beside Editor." */
export function suggestionText(l: ShellLayout, appName: (appId: string) => string, maxCols: Mode = l.mode): string {
  const cols = columnSlots(l, Math.min(l.mode, maxCols) as Mode).flatMap((c) => (c ? [c.appId === CORE ? "Settings" : appName(c.appId)] : []));
  const d = dockOf(l);
  const main = cols.length > 1 ? `${cols.slice(0, -1).join(", ")} beside ${cols[cols.length - 1]}` : cols[0] ?? "";
  return `You keep opening ${main}${d ? `${main ? " with " : ""}${d.appId === CORE ? "Settings" : appName(d.appId)} in the dock` : ""}.`;
}

// ---------------------------------------------------------------- Kin (spec 3.8)

/** Add an inbound link to a room's copy of an entry. At most 3, newest first; unknown relations are refused. */
export function addKin(ref: EntryRef, link: KinLink): EntryRef {
  if (!KIN_RELS.includes(link.rel)) return ref;
  if (link.from.appId === ref.appId && link.from.id === ref.id) return ref;
  const rest = (ref.from ?? []).filter((x) => !(x.from.appId === link.from.appId && x.from.id === link.from.id && x.rel === link.rel));
  return { ...ref, from: [link, ...rest].slice(0, 3) };
}

/**
 * The links an entry published (`SbEntry.from`), in the model's shape: the other side's app defaults to the entry's own,
 * and `at` is when the entry was opened. A private or redacted entry has none, whatever it published.
 */
export function kinLinksOf(e: SbEntry): KinLink[] {
  if (isPrivate(e) || !e.from) return [];
  const c = checkEntryKin(e);
  if (!c.ok || !c.from) return [];
  const at = e.openedAt ?? e.lastActiveAt ?? 0;
  return c.from.map((k) => ({ rel: k.rel, from: { appId: k.appId ?? e.appId, id: k.id }, at }));
}

/**
 * The rows Rooms works from. With the Kin lab off every published `from` is taken away, so nothing draws it and nothing
 * stores it. With it on, a link that points at a private or redacted row is taken away (a private entry is never the
 * target of one). The same array comes back when nothing changes.
 */
export function kinEntries(entries: readonly SbEntry[], on: boolean): readonly SbEntry[] {
  if (!entries.some((e) => e.from)) return entries;
  const hidden = on ? new Set(entries.filter(isPrivate).map(keyOf)) : null;
  let changed = false;
  const out = entries.map((e) => {
    if (!e.from) return e;
    const { from, ...rest } = e;
    let next: SbEntry = rest;
    if (hidden && !isPrivate(e)) {
      const kept = from.filter((k) => !hidden.has(keyOf({ appId: k.appId ?? e.appId, id: k.id })));
      next = kept.length === from.length ? e : kept.length ? { ...rest, from: kept } : rest;
    }
    if (next !== e) changed = true;
    return next;
  });
  return changed ? out : entries;
}

/** Autosave rebuilds a pane's refs from the live rows: keep the kin the room already remembered for the same entries. */
function keepKin(tabs: Partial<Record<PaneKey, PaneTabs>>, before: Room): void {
  const old = new Map<string, KinLink[]>();
  for (const r of roomRefs(before)) if (r.from?.length) old.set(refKey(r), r.from);
  if (!old.size) return;
  const same = (a: KinLink, b: KinLink) => a.rel === b.rel && a.from.appId === b.from.appId && a.from.id === b.from.id;
  const merge = (r: EntryRef): EntryRef => {
    const was = old.get(refKey(r));
    // The links the row publishes now lead; the remembered ones follow, at most 3 in all.
    if (!was) return r;
    const from = [...(r.from ?? [])];
    for (const k of was) if (from.length < 3 && !from.some((x) => same(x, k))) from.push(k);
    return from.length === (r.from?.length ?? 0) ? r : { ...r, from };
  };
  for (const [k, t] of Object.entries(tabs) as [PaneKey, PaneTabs][]) tabs[k] = { active: t.active ? merge(t.active) : null, recent: t.recent.map(merge) };
}

/** Which way a relative is: the entry came from it, or it came from the entry. */
export type KinDir = "from" | "to";
export interface KinRelative {
  /** `refKey` of the relative. */
  key: string;
  rel: KinRel;
  dir: KinDir;
  /** The live row, or null when it is closed (or not published here). */
  entry: SbEntry | null;
  /** What to call it: its title, the title a room remembered, the title it had when last seen (`kinGraph`'s `names`), or null. */
  title: string | null;
  /** A private or redacted row: drawn as "A private tab", never with its title. */
  private: boolean;
  /** Kin across apps: the relative is another app's row than the one at the other end of its link (a tab opened from a session). */
  acrossApps?: boolean;
  /** The room it belongs to, or null in the hallway (or closed with no room). */
  room: Room | null;
  /** Steps from the entry whose kin is shown: 1 for a direct relative, more further along the thread (`thread` only). */
  depth?: number;
  /** For a relative more than one step away: what the relative next to it on the way to the entry is called. */
  viaName?: string;
}

/**
 * The short label under a relative's title: how it is related to the entry whose kin is shown ("opened it"), or, for a
 * relative further along the thread, to the one next to it (`via`: "opened Durable queues"). Round two hundred and
 * seventy-three: a copy and its original read "copied from it" and "copied into it", as the row's own mark says "Copied
 * from"; the relation's own name, `forked`, is a word for builders and stays in the data.
 */
export function kinLabel(rel: KinRel, dir: KinDir, via?: string): string {
  const it = via ?? "it";
  const from: Record<KinRel, string> = { opened: `opened ${it}`, found: `found ${it}`, cites: `cited by ${it}`, made: `made ${it}`, forked: `copied into ${it}` };
  const to: Record<KinRel, string> = { opened: `opened from ${it}`, found: `found by ${it}`, cites: `cites ${it}`, made: `made by ${it}`, forked: `copied from ${it}` };
  return (dir === "from" ? from : to)[rel];
}
/**
 * What a relative is called on a thread, in the palette and in what is said: its title, "A private tab" for a private row
 * (round two hundred and seventy-six: "A private chat", "A private note" and so on by the app it belongs to, `privateName`), "A
 * closed tab" (or "A Terminal session that ended", or for another app's row "Something now closed") when nothing is known.
 * (Rooms.tsx re-exports it; round two hundred and seventy-three moved it here so the palette can name a relative too.)
 */
export function kinName(r: Pick<KinRelative, "private" | "title" | "key" | "acrossApps">): string {
  if (r.private) { const p = privateName(r); return p.charAt(0).toUpperCase() + p.slice(1); }
  if (r.title) return r.title;
  const closed = closedName(r);
  return closed.charAt(0).toUpperCase() + closed.slice(1);
}
/** A relative's label, wherever it sits in the thread. */
export const kinRelLabel = (r: Pick<KinRelative, "rel" | "dir" | "depth" | "viaName">): string => kinLabel(r.rel, r.dir, (r.depth ?? 1) > 1 ? r.viaName : undefined);

/** How far a pulled thread reaches: steps back towards where it started, and relatives in all. */
export const KIN_THREAD_DEPTH = 8;
export const KIN_THREAD_MAX = 24;
/** How many relatives "Show all" lists at most (`KinGraph.threadAll`); a thread longer still says how many more it leaves out. */
export const KIN_THREAD_ALL_MAX = 200;

export interface KinGraph {
  /** The relatives of one entry: where it came from first (newest link first), then what came from it (newest first). */
  of(key: string): KinRelative[];
  /**
   * How many direct relatives one entry has: what `of(key)` lists, counted by the same rules but with no cap on what came
   * from it (`of` lists at most 12 of those). 0 for a private row.
   */
  ofCount(key: string): number;
  /**
   * The thread one entry sits on: the chain it came from, walked back to where it started (the start first), then what came
   * from it and from those, nearest first. Siblings are not on it. At most `KIN_THREAD_DEPTH` steps each way and
   * `KIN_THREAD_MAX` relatives (12 children per entry); a private row ends the walk and is never walked through. `threadMore`
   * counts what these caps leave out.
   */
  thread(key: string): KinRelative[];
  /**
   * How many relatives on the same thread `thread(key)` leaves out: the whole thread, walked by the same rules (a private
   * row ends the walk, siblings are not on it) but with no cap on steps, children per step or relatives, less those listed.
   * 0 for a private row.
   */
  threadMore(key: string): number;
  /**
   * The whole thread one entry sits on, as "Show all" lists it: walked by the same rules as `thread` (a private row ends the
   * walk and is never walked through, siblings are not on it, each relative once) but with no cap on steps or children per
   * step, and at most `max` relatives (`KIN_THREAD_ALL_MAX`). Empty for a private row.
   */
  threadAll(key: string, max?: number): KinRelative[];
}

/** The app part of a `keyOf` key. */
const appOfKey = (key: string): string => key.slice(0, Math.max(0, key.indexOf("\u001f")));

/**
 * Every kin link the sidebar knows: the `from` of live rows (`kinEntries` already applied) and the copies rooms keep on
 * their refs, so a link outlives the row it sits on. Children are capped at 12 per entry, opener chains are not walked.
 * `names` (round one hundred and eighty-six, state/kinSeen.ts): the last titles of rows seen while Kin was on, by key. A relative
 * with no row and no title a room kept is called by its name there, so a tab closed in the hallway still says which it was.
 */
export function kinGraph(entries: readonly SbEntry[], rooms: readonly Room[], hidden?: ReadonlySet<string>, names?: ReadonlyMap<string, string>): KinGraph {
  const byKey = new Map(entries.map((e) => [keyOf(e), e] as const));
  const refs = new Map<string, EntryRef>();
  for (const r of rooms) {
    for (const x of roomRefs(r)) {
      const had = refs.get(refKey(x));
      if (!had || (x.from?.length && !had.from?.length)) refs.set(refKey(x), x);
    }
  }
  type Edge = { child: string; parent: string; rel: KinRel; at: number };
  const edges = new Map<string, Edge>();
  const add = (child: string, links: readonly KinLink[]) => {
    if (hidden?.has(child)) return;
    for (const k of links) {
      const parent = keyOf(k.from);
      if (hidden?.has(parent)) continue;
      const id = `${child}|${parent}|${k.rel}`;
      if (parent !== child && !edges.has(id)) edges.set(id, { child, parent, rel: k.rel, at: k.at });
    }
  };
  for (const e of entries) add(keyOf(e), kinLinksOf(e));
  const privateKey = (k: string) => { const e = byKey.get(k); return !!e && isPrivate(e); };
  for (const [k, r] of refs) if (!privateKey(k)) add(k, r.from ?? []);
  const up = new Map<string, Edge[]>(), down = new Map<string, Edge[]>();
  for (const e of edges.values()) {
    up.set(e.child, [...(up.get(e.child) ?? []), e]);
    down.set(e.parent, [...(down.get(e.parent) ?? []), e]);
  }
  const roomOfKey = (k: string, e: SbEntry | undefined) => (e ? roomOfEntry(rooms, e) : rooms.find((r) => roomRefs(r).some((x) => refKey(x) === k)) ?? null);
  const rel = (k: string, edge: Edge, dir: KinDir): KinRelative => {
    const e = byKey.get(k);
    const priv = !!e && isPrivate(e);
    const other = dir === "from" ? edge.child : edge.parent;
    const across = appOfKey(k) !== appOfKey(other);
    return { key: k, rel: edge.rel, dir, entry: e ?? null, title: priv ? null : e?.title || refs.get(k)?.title || (e ? null : names?.get(k)) || null, private: priv, room: roomOfKey(k, e), ...(across ? { acrossApps: true } : {}) };
  };
  const childrenOf = (key: string, perStep = 12) => (down.get(key) ?? []).filter((x) => !privateKey(x.child)).sort((a, b) => b.at - a.at).slice(0, perStep);
  /**
   * The thread `key` sits on, walked at most `depthMax` steps each way and `perStep` children per entry (uncut): the chain it
   * came from (the start first), then what came from it, nearest first. Empty for a private row.
   */
  const walk = (key: string, depthMax: number, perStep: number): KinRelative[] => {
    if (privateKey(key)) return [];
    const seen = new Set([key]);
    const named = new Map<string, string>();
    const step = (r: KinRelative, depth: number, via: string): KinRelative => {
      named.set(r.key, r.private ? privateName(r) : r.title ?? closedName(r));
      return depth > 1 ? { ...r, depth, viaName: named.get(via) } : { ...r, depth };
    };
    // Back: what it came from, and what that came from, layer by layer; drawn from where the thread started.
    const back: KinRelative[][] = [];
    let frontier = [key];
    for (let depth = 1; frontier.length && depth <= depthMax; depth++) {
      const layer: KinRelative[] = [];
      for (const k of frontier) {
        if (k !== key && privateKey(k)) continue;
        for (const x of up.get(k) ?? []) {
          if (seen.has(x.parent)) continue;
          seen.add(x.parent);
          layer.push(step(rel(x.parent, x, "from"), depth, k));
        }
      }
      if (layer.length) back.unshift(layer);
      frontier = layer.filter((r) => !r.private).map((r) => r.key);
    }
    // On: what came from it, and from those, nearest first (newest first within a step).
    const on: KinRelative[] = [];
    frontier = [key];
    for (let depth = 1; frontier.length && depth <= depthMax; depth++) {
      const next: string[] = [];
      for (const k of frontier) {
        for (const x of childrenOf(k, perStep)) {
          if (seen.has(x.child)) continue;
          seen.add(x.child);
          on.push(step(rel(x.child, x, "to"), depth, k));
          next.push(x.child);
        }
      }
      frontier = next;
    }
    return [...back.flat(), ...on];
  };
  const thread = (key: string) => walk(key, KIN_THREAD_DEPTH, 12).slice(0, KIN_THREAD_MAX);
  return {
    of(key) {
      if (privateKey(key)) return [];
      const ups = (up.get(key) ?? []).map((x) => rel(x.parent, x, "from"));
      const downs = childrenOf(key).map((x) => rel(x.child, x, "to"));
      return [...ups, ...downs];
    },
    ofCount: (key) => (privateKey(key) ? 0 : (up.get(key) ?? []).length + childrenOf(key, Infinity).length),
    thread,
    threadMore: (key) => (privateKey(key) ? 0 : Math.max(0, walk(key, Infinity, Infinity).length - thread(key).length)),
    threadAll: (key, max = KIN_THREAD_ALL_MAX) => walk(key, Infinity, Infinity).slice(0, Math.max(0, max)),
  };
}

/** What a pulled thread lists (`list`), how many on it that leaves out (`more`), and whether there is a rest to show at all. */
export interface KinListed {
  list: KinRelative[];
  more: number;
  /** "Show all" lists the whole thread now (and only when there is more than `thread` lists). */
  all: boolean;
  /** The capped thread (`thread`) leaves some out, so "Show all" (or "Show fewer") is offered. */
  longer: boolean;
  /** How many are on the whole thread: what "Show all N" names. */
  whole: number;
}
/**
 * The thread a row's kin lists: `thread(key)` with what it leaves out (`threadMore`), or, after "Show all" (`all`), the whole
 * thread (`threadAll`) with what even that leaves out past `KIN_THREAD_ALL_MAX`. Everything that acts on a pulled thread (the
 * list, the head, what is announced, the rows lit, Stack N tabs) goes by this one list.
 */
export function kinThreadListed(graph: KinGraph, key: string, all = false, max = KIN_THREAD_ALL_MAX): KinListed {
  const capped = graph.thread(key);
  const cappedMore = graph.threadMore(key);
  const whole = capped.length + cappedMore;
  if (!all || cappedMore === 0) return { list: capped, more: cappedMore, all: false, longer: cappedMore > 0, whole };
  const list = graph.threadAll(key, max);
  return { list, more: Math.max(0, whole - list.length), all: true, longer: true, whole };
}

/** The relatives of one entry (spec 3.8 `kinOf`). */
export const kinOf = (entries: readonly SbEntry[], rooms: readonly Room[], key: string): KinRelative[] => kinGraph(entries, rooms).of(key);

/**
 * What is announced when kin is shown: "Showing 3 related: 1 opened it, 2 opened from it". Relatives further along a thread
 * are counted as "further back" (towards where it started) and "further on". When the list leaves `more` relatives of the
 * thread out (`KinGraph.threadMore`), it says so: "Showing 12 of 15 related: 12 opened from it"; the counts are of those listed.
 */
export function kinAnnouncement(list: readonly KinRelative[], more = 0): string {
  if (!list.length) return "No related tabs";
  const counts = new Map<string, number>();
  const label = (r: KinRelative) => ((r.depth ?? 1) > 1 ? (r.dir === "from" ? "further back" : "further on") : kinLabel(r.rel, r.dir));
  for (const r of list) counts.set(label(r), (counts.get(label(r)) ?? 0) + 1);
  const shown = more > 0 ? `${list.length} of ${list.length + more}` : `${list.length}`;
  return `Showing ${shown} related: ${[...counts].map(([l, n]) => `${n} ${l}`).join(", ")}`;
}

/** The row a pane is showing now (its active entry), or null when the pane shows none or is not on screen. */
export function frontEntryOf(l: ShellLayout, viewItemId: string | null | undefined, entries: readonly SbEntry[], maxCols: Mode = l.mode): SbEntry | null {
  const key = viewItemId ? paneKeyOf(l, viewItemId, maxCols) : null;
  const first = key ? paneEntries(l, key, entries, maxCols)[0] : undefined;
  return first?.state?.active ? first : null;
}

/**
 * The panes on screen whose front row is one of `keys` (Kin: while a thread is shown, the cells of the big miniature that
 * show a relative get a ring). A private row never counts.
 */
export function panesShowing(l: ShellLayout, entries: readonly SbEntry[], keys: ReadonlySet<string>, maxCols: Mode = l.mode): Set<PaneKey> {
  const out = new Set<PaneKey>();
  if (!keys.size) return out;
  for (const key of PANE_KEYS) {
    const v = viewAt(l, key, maxCols);
    const front = v ? frontEntryOf(l, v.id, entries, maxCols) : null;
    if (front && !isPrivate(front) && keys.has(keyOf(front))) out.add(key);
  }
  return out;
}

/** Opening a relative beside a row: the one further back on the thread goes on the left, the one further on on the right. */
export function besideOrder<T>(row: T, rel: { entry: T | null; dir: KinDir }): [T, T] | null {
  if (!rel.entry) return null;
  return rel.dir === "from" ? [rel.entry, row] : [row, rel.entry];
}

/** Kin, round two hundred and seventy-six: what a private row of each app is, by its app id alone (never by anything in it). */
const PRIVATE_KINDS: Readonly<Record<string, string>> = {
  [AGENT_APP]: "chat", "dev.mini.notes": "note", [TERMINAL_APP]: "Terminal session", "dev.mini.editor": "file", "dev.mini.reader": "PDF",
};
/**
 * What a private relative is called: "a private tab" for a Browser tab, "a private chat" for an Agent chat, "a private note",
 * "a private Terminal session", "a private file", "a private PDF", and "a private item" for another app's row. Read from the
 * app id in its key only: a private row's title, address and links are never looked at.
 */
export const privateName = (r: Pick<KinRelative, "key">): string => {
  const app = appOfKey(r.key);
  return `a private ${app.startsWith("dev.mini.browser") ? "tab" : PRIVATE_KINDS[app] ?? "item"}`;
};

/**
 * What a relative is called when nothing names it (closed, never kept by a room): a Browser tab is "a closed tab", a
 * Terminal session "a Terminal session that ended" (its process is gone, so nothing offers to reopen it), and a row of
 * another app (a file or PDF no longer pinned) "something now closed", since it was no tab.
 */
export const closedName = (r: Pick<KinRelative, "key" | "acrossApps">): string =>
  !r.acrossApps || r.key.startsWith(`dev.mini.browser\u001f`)
    ? "a closed tab"
    : appOfKey(r.key) === TERMINAL_APP ? "a Terminal session that ended" : "something now closed";

/**
 * The kin mark's words: "Opened from Ring buffers" when the opener is known; else, for a copy Passing paper's Copy made,
 * "Copied from Queue notes"; for a row an Agent run made or found or a note that cites another, "Made by Ring buffers chat",
 * "Found by Ring buffers" or "Cites Durable queues" when that one is named here; for a row a note cites (a page saved to
 * Notes), "Cited in Queue notes"; else "3 related". `total` is how many relatives it has in all (`KinGraph.ofCount`), when
 * `list` (`KinGraph.of`) lists only some of them.
 */
export function kinMarkLabel(list: readonly KinRelative[], total = list.length): string {
  const more = total > 1 ? `, ${total} related` : "";
  const direct = (rel: KinRel) => list.find((r) => r.dir === "from" && r.rel === rel && (r.depth ?? 1) === 1);
  const opener = direct("opened");
  if (opener) return `Opened from ${opener.private ? privateName(opener) : opener.title ?? closedName(opener)}${more}`;
  const original = direct("forked");
  if (original && !original.private && original.title) return `Copied from ${original.title}${more}`;
  const maker = direct("made");
  if (maker && !maker.private && maker.title) return `Made by ${maker.title}${more}`;
  const finder = direct("found");
  if (finder && !finder.private && finder.title) return `Found by ${finder.title}${more}`;
  const cited = direct("cites");
  if (cited && !cited.private && cited.title) return `Cites ${cited.title}${more}`;
  // Cited by a note (a page saved to Notes, or a note linked with [[…]]): the note that cites it, by name.
  const citer = list.find((r) => r.dir === "to" && r.rel === "cites" && (r.depth ?? 1) === 1 && !r.private && r.title);
  if (citer) return `Cited in ${citer.title}${more}`;
  return `${total} related`;
}

// ---------------------------------------------------------------- storage

const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);
const str = (v: unknown, n: number) => (typeof v === "string" && v.trim() ? v.slice(0, n) : undefined);
const num = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? v : undefined);

function parseRef(v: unknown): EntryRef | null {
  if (!isObj(v)) return null;
  const appId = str(v.appId, 128);
  const id = str(v.id, 256);
  if (!appId || !id) return null;
  const r: EntryRef = { appId, id };
  const title = str(v.title, MAX_TITLE);
  if (title) r.title = title;
  const url = cleanUrl(typeof v.url === "string" ? v.url : undefined);
  if (url) r.url = url;
  if (Array.isArray(v.from)) {
    const from = v.from.flatMap((k): KinLink[] => {
      if (!isObj(k) || !KIN_RELS.includes(k.rel as KinRel) || !isObj(k.from)) return [];
      const fa = str(k.from.appId, 128);
      const fi = str(k.from.id, 256);
      return fa && fi ? [{ rel: k.rel as KinRel, from: { appId: fa, id: fi }, at: num(k.at) ?? 0 }] : [];
    }).slice(0, 3);
    if (from.length) r.from = from;
  }
  return r;
}
const isKey = (v: unknown): v is PaneKey => PANE_KEYS.includes(v as PaneKey);
const ORIGINS: readonly RoomOrigin[] = ["split", "save", "tidy", "stack", "layout", "team"];

/** One room, or null when it cannot be used (its layout fails the saved-layout check, or it has no id). */
export function parseRoom(v: unknown): Room | null {
  if (!isObj(v)) return null;
  const id = typeof v.id === "string" && /^rm_[a-z0-9]{4,16}$/.test(v.id) ? v.id : null;
  const layout = parseSavedLayout(v.layout);
  if (!id || !layout || layout.kind !== "bundle") return null;
  const tabs: Partial<Record<PaneKey, PaneTabs>> = {};
  if (isObj(v.tabs)) {
    for (const [k, t] of Object.entries(v.tabs)) {
      if (!isKey(k) || !isObj(t)) continue;
      tabs[k] = { active: parseRef(t.active), recent: (Array.isArray(t.recent) ? t.recent : []).flatMap((x) => { const r = parseRef(x); return r ? [r] : []; }).slice(0, MAX_RECENT) };
    }
  }
  const now = num(v.updatedAt) ?? 0;
  const room: Room = {
    id, name: cleanName(typeof v.name === "string" ? v.name : "") || layout.name || "Room", layout: { ...layout, pinned: false }, tabs,
    members: (Array.isArray(v.members) ? v.members : []).flatMap((x) => { const r = parseRef(x); return r ? [r] : []; }).slice(0, MAX_MEMBERS),
    focus: isKey(v.focus) ? v.focus : "c0", zoom: isKey(v.zoom) ? v.zoom : null,
    origin: ORIGINS.includes(v.origin as RoomOrigin) ? (v.origin as RoomOrigin) : "save",
    pinned: v.pinned === true, visitedAt: num(v.visitedAt) ?? now,
    visits: (Array.isArray(v.visits) ? v.visits : []).filter((x): x is number => typeof x === "number" && Number.isFinite(x)).slice(-MAX_VISITS),
    createdAt: num(v.createdAt) ?? now, updatedAt: now,
  };
  const color = str(v.color, 32);
  if (color) room.color = color;
  const stack = str(v.stack, 300);
  if (stack?.startsWith("g:")) room.stack = stack;
  if (room.pinned && num(v.order) !== undefined) room.order = num(v.order);
  const lanes = parseLanes(v.lanes);
  if (lanes) room.lanes = lanes;
  const fork = parseFork(v.fork);
  if (fork) room.fork = fork;
  return room;
}

/** Is this parsed value rooms this Mini understands whole? */
export const roomsRead = (v: unknown): boolean => isObj(v) && v.v === ROOMS_VERSION && Array.isArray(v.rooms) && v.rooms.every((r) => parseRoom(r) !== null);
/** Validate what was stored: an unreadable store or an unknown version is empty; otherwise bad rooms are dropped and the rest kept. */
export function parseRooms(raw: unknown): RoomsState {
  let v = raw;
  if (typeof raw === "string") { try { v = JSON.parse(raw); } catch { return emptyRooms(); } }
  if (!isObj(v) || v.v !== ROOMS_VERSION) return emptyRooms();
  const seenIds = new Set<string>();
  const rooms = (Array.isArray(v.rooms) ? v.rooms : []).flatMap((x) => {
    const r = parseRoom(x);
    if (!r || seenIds.has(r.id)) return [];
    seenIds.add(r.id);
    return [r];
  }).slice(0, MAX_ROOMS);
  const seen: Record<string, ArrangementSeen> = {};
  if (isObj(v.seen)) {
    for (const [k, x] of Object.entries(v.seen).slice(-MAX_SEEN)) {
      if (!isObj(x) || typeof k !== "string" || k.length > 600) continue;
      const n = num(x.n);
      if (n === undefined) continue;
      seen[k] = { n, firstAt: num(x.firstAt) ?? 0, lastAt: num(x.lastAt) ?? 0, ms: num(x.ms) ?? 0, days: (Array.isArray(x.days) ? x.days : []).filter((d): d is number => typeof d === "number").slice(-7) };
    }
  }
  const dismissed = (Array.isArray(v.dismissed) ? v.dismissed : []).filter((d): d is string => typeof d === "string" && d.length <= 600).slice(-MAX_DISMISSED);
  const out: RoomsState = { v: ROOMS_VERSION, rooms, seen, dismissed };
  const sa = num(v.suggestedAt);
  if (sa !== undefined) out.suggestedAt = sa;
  return out;
}

/** The rooms as two windows have them: `was` is what was stored before either change, `mine` this window's, `theirs` stored now. */
export function mergeRooms(was: RoomsState, mine: RoomsState, theirs: RoomsState): RoomsState {
  const undone = new Set(was.dismissed.filter((d) => !mine.dismissed.includes(d)));
  const suggestedAt = Math.max(mine.suggestedAt ?? 0, theirs.suggestedAt ?? 0);
  return {
    v: ROOMS_VERSION, rooms: mergeList(was.rooms, mine.rooms, theirs.rooms, (r) => r.id), seen: mergeParts(was.seen, mine.seen, theirs.seen),
    dismissed: [...new Set([...theirs.dismissed.filter((d) => !undone.has(d)), ...mine.dismissed.filter((d) => !was.dismissed.includes(d))])].slice(-MAX_DISMISSED),
    ...(suggestedAt ? { suggestedAt } : {}),
  };
}

/** JSON for storage, trimmed under the cap: recents go first, then visits, then sightings. */
export function serializeRooms(s: RoomsState, max = MAX_STORED): string {
  let cur = s;
  let json = JSON.stringify(cur);
  const steps: ((x: RoomsState) => RoomsState)[] = [
    (x) => ({ ...x, rooms: x.rooms.map((r) => ({ ...r, tabs: Object.fromEntries(Object.entries(r.tabs).map(([k, t]) => [k, { active: t.active, recent: [] }])) })) }),
    (x) => ({ ...x, rooms: x.rooms.map((r) => ({ ...r, visits: r.visits.slice(-1) })) }),
    (x) => ({ ...x, seen: {} }),
  ];
  for (const step of steps) {
    if (json.length <= max) break;
    cur = step(cur);
    json = JSON.stringify(cur);
  }
  return json;
}
