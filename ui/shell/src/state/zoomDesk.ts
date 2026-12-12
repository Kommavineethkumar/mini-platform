// Zoom out to the desk (design hub shell.html#zoom-desk; Labs `labs.zoomout`), the pure part. One key zooms the window out
// to a desk on which every room of the workspace (state/rooms.ts) lies as a card with its panes; you can drag a pane from
// one room to another and zoom back into any room. No signals, no storage and no DOM here (state/zoomDeskStore.ts owns
// those, frame/ZoomDesk.tsx draws it).
//
// A pane's picture is never live: native pages cannot be drawn inside the shell's page. The room on screen gets the
// pictures the desktop already takes of its pages when a full-window overlay comes up (state/occlusion.ts); a room you
// are not in shows the picture from when the desk last saw it on screen, or a labelled card (app, tab title, site).
import { normalizeWeights, type SavedDock, type SavedLayout, type SavedPane } from "./savedLayouts";
import { cellsOf, type PaneKey, type PaneTabs, type Room } from "./rooms";
import type { Mode } from "./layout";

/** The card for what is on screen while no room is current (Loose). It is not stored; it stands for the screen. */
export const SCREEN_ID = "screen";
/** The panes a desk move can take: the columns and the dock (the sidebar panel stays with its room). */
export type DeskKey = "c0" | "c1" | "c2" | "dock";
export const DESK_KEYS: readonly DeskKey[] = ["c0", "c1", "c2", "dock"];
export const isDeskKey = (k: unknown): k is DeskKey => typeof k === "string" && (DESK_KEYS as readonly string[]).includes(k);
/** A room holds at most this many columns. */
export const MAX_DESK_COLS = 3;
/** Pictures older than this read as "earlier" rather than with their minutes. */
export const PICTURE_STALE_MS = 60 * 60_000;

// ---------------------------------------------------------------- the cards

export interface DeskPane {
  key: DeskKey;
  appId: string;
  viewId: string;
  /** Left edge and width as fractions of the card (columns); the dock spans its own row. */
  x: number;
  w: number;
  /** The active tab's title and address the room remembers, when it remembers one. */
  title?: string;
  url?: string;
  focus: boolean;
}
export interface DeskCard {
  id: string;
  name: string;
  /** The room's own colour, when it has one. */
  color?: string;
  /** This window shows it now (the current room, or the screen card). */
  onScreen: boolean;
  /** The screen while no room is current. */
  screen: boolean;
  cols: DeskPane[];
  dock: (DeskPane & { span: "first" | "all" }) | null;
  mode: Mode;
}

const active = (t: PaneTabs | undefined) => t?.active ?? null;

/** A card from a room: its whole arrangement (a zoomed room shows every pane on the desk, not just the zoomed one). */
export function cardOf(room: Room, o: { onScreen: boolean; screen?: boolean }): DeskCard {
  const c = cellsOf({ ...room, zoom: null });
  const pane = (key: DeskKey, cell: { appId: string; viewId: string; x: number; w: number; focus: boolean }): DeskPane => {
    const a = active(room.tabs[key]);
    return { key, appId: cell.appId, viewId: cell.viewId, x: cell.x, w: cell.w, focus: cell.focus, ...(a?.title ? { title: a.title } : {}), ...(a?.url ? { url: a.url } : {}) };
  };
  return {
    id: room.id, name: room.name, ...(room.color ? { color: room.color } : {}), onScreen: o.onScreen, screen: !!o.screen, mode: c.mode,
    cols: c.cols.map((x) => pane(x.key as DeskKey, x)),
    dock: c.dock ? { ...pane("dock", c.dock), span: c.dock.span } : null,
  };
}

/**
 * Every card on the desk, in the Rooms list's order: the rooms of this workspace, with the one on screen marked. While no
 * room is current the screen comes first as its own card, so what is on screen is always on the desk.
 */
export function deskCards(rooms: readonly Room[], currentId: string | null, screen: Room | null): DeskCard[] {
  const cur = currentId && rooms.some((r) => r.id === currentId) ? currentId : null;
  const out = rooms.map((r) => cardOf(r, { onScreen: r.id === cur }));
  return !cur && screen ? [cardOf(screen, { onScreen: true, screen: true }), ...out] : out;
}

/** How many panes a card holds (columns and a dock with a view). */
export const paneCount = (c: Pick<DeskCard, "cols" | "dock">) => c.cols.length + Number(!!c.dock);

/** The site of an address for a card ("example.com"), or "". */
export function siteOf(url: string | undefined): string {
  if (!url) return "";
  try { return new URL(url).hostname.replace(/^www\./, ""); } catch { return ""; }
}

/** What a pane says to a screen reader and on its card: "Browser, Pricing — example.com". */
export function paneWords(p: Pick<DeskPane, "appId" | "title" | "url" | "key">, appName: (id: string) => string): string {
  const site = siteOf(p.url);
  const what = p.title ? `${p.title}${site ? ` — ${site}` : ""}` : site;
  return `${appName(p.appId)}${p.key === "dock" ? " (dock)" : ""}${what ? `, ${what}` : ""}`;
}

/** The card's sentence for a screen reader: "Research, on screen, 2 panes: Browser, …; Editor". */
export function cardWords(c: DeskCard, appName: (id: string) => string): string {
  const n = paneCount(c);
  const parts = [...c.cols, ...(c.dock ? [c.dock] : [])].map((p) => paneWords(p, appName));
  return `${c.name}${c.onScreen ? ", on screen" : ""}, ${n} ${n === 1 ? "pane" : "panes"}${parts.length ? `: ${parts.join("; ")}` : ""}`;
}

/** "a picture from 4 minutes ago", for the card that shows a picture of a room you are not in. */
export function pictureAge(at: number, now: number): string {
  const m = Math.round(Math.max(0, now - at) / 60_000);
  if (now - at >= PICTURE_STALE_MS) return "a picture from earlier";
  if (m < 1) return "a picture from just now";
  return `a picture from ${m} ${m === 1 ? "minute" : "minutes"} ago`;
}

// ---------------------------------------------------------------- moving a pane between rooms

export type MoveResult =
  | { ok: true; from: Room; to: Room; toKey: DeskKey; appId: string }
  | { ok: false; reason: string };

const colOf = (k: DeskKey) => (k === "dock" ? -1 : Number(k.slice(1)));
const colKey = (i: number) => `c${i}` as DeskKey;

/** The key a pane had once column `gone` was taken out (columns to its right move one left). */
function shiftKey<K extends PaneKey>(k: K, gone: number): K | null {
  if (k === "dock" || k === "side") return k;
  const i = Number(k.slice(1));
  if (i === gone) return null;
  return (i > gone ? `c${i - 1}` : k) as K;
}

function withoutColumn(room: Room, col: number): { layout: SavedLayout; tabs: Room["tabs"] } {
  const s = room.layout;
  const mode = s.mode;
  const ws = s.weights.length === mode ? s.weights : Array.from({ length: mode }, () => 1);
  const nextMode = Math.max(1, mode - 1) as Mode;
  const weights = mode > 1 ? normalizeWeights(ws.filter((_, i) => i !== col)) : [1];
  const panes = (s.panes ?? []).filter((p) => p.col !== col).map((p) => (p.col > col ? { ...p, col: p.col - 1 } : p));
  const tabs: Room["tabs"] = {};
  for (const [k, t] of Object.entries(room.tabs) as [PaneKey, PaneTabs][]) {
    const nk = shiftKey(k, col);
    if (nk && t) tabs[nk] = t;
  }
  return { layout: { ...s, mode: nextMode, weights, panes }, tabs };
}

/**
 * Move the pane at `key` of `from` into `to` (the desk's drag, or M then Enter). A column becomes a new column at the right
 * of `to`, or fills an empty column slot it has; a docked pane goes to `to`'s dock when that is free, else a new column.
 * The pane keeps its view and its params (the page it showed), and the tabs the room remembered for it go with it.
 * Refused, with a sentence, when the pane is not there, `to` already has three columns, or `from` would be left with no pane.
 */
export function movePane(from: Room, key: DeskKey, to: Room, now: number, maxCols: number = MAX_DESK_COLS): MoveResult {
  if (from.id === to.id) return { ok: false, reason: `That pane is already in ${from.name}.` };
  const s = from.layout;
  const col = colOf(key);
  const pane: SavedPane | undefined = col >= 0 ? (s.panes ?? []).find((p) => p.col === col) : undefined;
  const dockView = key === "dock" && s.dock?.appId && s.dock.viewId ? s.dock : undefined;
  const moving = pane ?? (dockView ? { appId: dockView.appId!, viewId: dockView.viewId!, params: dockView.params } : undefined);
  if (!moving) return { ok: false, reason: `There is no pane there in ${from.name}.` };
  const left = (s.panes ?? []).length + Number(!!(s.dock?.appId && s.dock.viewId)) - 1;
  if (left < 1) return { ok: false, reason: `A room keeps at least one pane, so the last pane of ${from.name} stays. Delete the room instead, or move another pane in first.` };

  // ---- out of `from`
  let fromNext: Room;
  if (pane) {
    const { layout, tabs } = withoutColumn(from, col);
    const fix = (k: PaneKey | null): PaneKey | null => (k === null ? null : shiftKey(k, col));
    const focus = fix(from.focus) ?? (layout.panes?.length ? "c0" : "dock");
    const zoom = from.zoom ? fix(from.zoom) : null;
    fromNext = { ...from, layout, tabs, focus, zoom, updatedAt: now };
  } else {
    const { dock: _d, ...rest } = s;
    const tabs = { ...from.tabs };
    delete tabs.dock;
    fromNext = { ...from, layout: rest, tabs, focus: from.focus === "dock" ? "c0" : from.focus, zoom: from.zoom === "dock" ? null : from.zoom, updatedAt: now };
  }

  // ---- into `to`
  const t = to.layout;
  const tPanes = t.panes ?? [];
  const tabsIn = from.tabs[key];
  const dockFree = !(t.dock?.appId && t.dock.viewId);
  let toLayout: SavedLayout;
  let toKey: DeskKey;
  if (dockView && dockFree) {
    const dock: SavedDock = { size: dockView.size, span: dockView.span, appId: moving.appId, viewId: moving.viewId, ...(moving.params !== undefined ? { params: moving.params } : {}) };
    toLayout = { ...t, dock };
    toKey = "dock";
  } else {
    const taken = new Set(tPanes.map((p) => p.col));
    const empty = Array.from({ length: t.mode }, (_, i) => i).find((i) => !taken.has(i));
    const cap = Math.max(1, Math.min(MAX_DESK_COLS, maxCols));
    if (empty === undefined && t.mode >= cap) return { ok: false, reason: `${to.name} already has ${t.mode} ${t.mode === 1 ? "pane" : "panes"} side by side, the most it can show here. Move one of its panes out first.` };
    const at = empty ?? t.mode;
    const mode = (empty === undefined ? t.mode + 1 : t.mode) as Mode;
    const ws = t.weights.length === t.mode ? t.weights : Array.from({ length: t.mode }, () => 1);
    const weights = empty === undefined ? normalizeWeights([...ws, ws.reduce((a, b) => a + b, 0) / (ws.length || 1)]) : ws;
    const added: SavedPane = { col: at, appId: moving.appId, viewId: moving.viewId, ...(moving.params !== undefined ? { params: moving.params } : {}) };
    toLayout = { ...t, mode, weights, panes: [...tPanes, added].sort((a, b) => a.col - b.col) };
    toKey = colKey(at);
  }
  const toTabs = { ...to.tabs };
  if (tabsIn) toTabs[toKey] = tabsIn;
  else delete toTabs[toKey];
  const toNext: Room = { ...to, layout: toLayout, tabs: toTabs, updatedAt: now };
  return { ok: true, from: fromNext, to: toNext, toKey, appId: moving.appId };
}

/** Put the rooms of a move back as they were (Undo): `before` replaces the room with its id; rooms deleted since stay gone. */
export function restoreRooms(rooms: readonly Room[], before: readonly Room[]): Room[] {
  const byId = new Map(before.map((r) => [r.id, r]));
  return rooms.map((r) => byId.get(r.id) ?? r);
}

// ---------------------------------------------------------------- pictures

export interface Rect { x: number; y: number; w: number; h: number }
export interface PagePicture extends Rect { id: string; src: string }

const overlap = (a: Rect, b: Rect) => Math.max(0, Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x)) * Math.max(0, Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y));

/**
 * Which picture shows which pane: each native page's picture goes to the pane it covers most (at least half of the
 * picture), and a pane takes at most one picture, the largest. `panes` are the panes on screen and where they are.
 */
export function picturesForPanes(pages: readonly PagePicture[], panes: readonly (Rect & { id: string })[]): Record<string, string> {
  const best = new Map<string, { src: string; area: number }>();
  for (const pg of pages) {
    const area = pg.w * pg.h;
    if (!(area > 0)) continue;
    let pick: { id: string; o: number } | null = null;
    for (const p of panes) { const o = overlap(pg, p); if (o > (pick?.o ?? 0)) pick = { id: p.id, o }; }
    if (!pick || pick.o < area / 2) continue;
    const had = best.get(pick.id);
    if (!had || had.area < area) best.set(pick.id, { src: pg.src, area });
  }
  return Object.fromEntries([...best].map(([id, v]) => [id, v.src]));
}

/** The key a picture is kept under: one per room and pane. */
export const pictureKey = (roomId: string, key: DeskKey) => `${roomId}|${key}`;

// ---------------------------------------------------------------- keyboard

/** The card the arrows move to in a grid of `n` cards, `cols` across. Wraps neither way; Home and End go to the ends. */
export function stepCard(at: number, key: string, n: number, cols: number): number {
  if (n <= 0) return -1;
  const c = Math.max(1, cols);
  const i = Math.max(0, Math.min(n - 1, at));
  switch (key) {
    case "ArrowRight": return Math.min(n - 1, i + 1);
    case "ArrowLeft": return Math.max(0, i - 1);
    case "ArrowDown": return i + c < n ? i + c : i;
    case "ArrowUp": return i - c >= 0 ? i - c : i;
    case "Home": return 0;
    case "End": return n - 1;
    default: return i;
  }
}
