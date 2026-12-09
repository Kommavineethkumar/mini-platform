// Passing paper on this device (labs.paper; state/passingPaper.ts): the pure part of passing a pane from one Room to another.
// A Room keeps its panes as a saved bundle layout (state/rooms.ts `Room.layout`); passing a pane into a room adds one pane to
// that layout, and taking it back (a lend ended or given back, a give undone) removes it again and leaves the room as it was.
// No signals here: state/paperRoomsStore.ts does the moving on screen and in the rooms store.
import { DEFAULT_DOCK, MIN_DOCK, type Mode } from "./layout";
import { normalizeWeights, type SavedLayout, type SavedPane } from "./savedLayouts";
import type { PaneKey, Room } from "./rooms";
import type { PanePlace } from "./passingPaper";

/** What crosses: the pane's app, view and view params (kept only while plain JSON of a sensible size, as rooms keep them). */
export interface PanePick { appId: string; viewId: string; params?: unknown }

export const MAX_PASSED_PARAMS = 4096;
/** View params as a room keeps them: plain JSON up to `MAX_PASSED_PARAMS` characters, else none. */
export function cleanPassedParams(p: unknown): unknown {
  if (p === undefined || p === null) return undefined;
  try {
    const s = JSON.stringify(p);
    return s && s.length <= MAX_PASSED_PARAMS ? (JSON.parse(s) as unknown) : undefined;
  } catch { return undefined; }
}
const withParams = <T extends object>(o: T, p: unknown): T => { const c = cleanPassedParams(p); return c === undefined ? o : { ...o, params: c }; };

export type PlaceResult = { ok: true; room: Room; place: PanePlace } | { ok: false; message: string };

/**
 * Put a pane into a room: its first empty column, else a new column (up to three), else its dock when the dock holds no view.
 * A zoomed room shows all its panes again, so the pane is seen. Refused when the room has three panes and a dock.
 */
export function placeInRoom(room: Room, pane: PanePick, now: number): PlaceResult {
  const s = room.layout;
  const panes = s.panes ?? [];
  const taken = new Set(panes.map((p) => p.col));
  const ws = s.weights.length === s.mode ? s.weights : Array.from({ length: s.mode }, () => 1);
  const base = { roomId: room.id, appId: pane.appId, viewId: pane.viewId };
  const done = (layout: SavedLayout, place: PanePlace): PlaceResult =>
    ({ ok: true, place, room: { ...room, layout: { ...layout, updatedAt: now }, zoom: null, updatedAt: now } });

  const free = Array.from({ length: s.mode }, (_, k) => k).find((k) => !taken.has(k));
  if (free !== undefined) {
    const add = withParams<SavedPane>({ col: free, appId: pane.appId, viewId: pane.viewId, size: ws[free] }, pane.params);
    return done({ ...s, panes: [...panes, add].sort((a, b) => a.col - b.col) }, { ...base, key: `c${free}` });
  }
  if (s.mode < 3) {
    const mode = (s.mode + 1) as Mode;
    const avg = ws.reduce((a, b) => a + b, 0) / (ws.length || 1) || 1;
    const weights = normalizeWeights([...ws, avg]);
    const add = withParams<SavedPane>({ col: s.mode, appId: pane.appId, viewId: pane.viewId }, pane.params);
    const next = [...panes, add].map((p) => ({ ...p, size: weights[p.col] }));
    return done({ ...s, mode, weights, panes: next }, { ...base, key: `c${s.mode}`, grew: true });
  }
  if (!s.dock?.appId) {
    const dock = withParams({ size: Math.max(MIN_DOCK, s.dock?.size ?? DEFAULT_DOCK), span: s.dock?.span ?? ("first" as const), appId: pane.appId, viewId: pane.viewId }, pane.params);
    return done({ ...s, dock }, { ...base, key: "dock", ...(s.dock ? {} : { newDock: true as const }) });
  }
  return { ok: false, message: `${room.name} is full: three panes and a dock. Close one there first.` };
}

/** The pane a room keeps at a key, or undefined. */
function paneAt(s: SavedLayout, key: string): { appId?: string; viewId?: string; params?: unknown } | undefined {
  if (key === "dock") return s.dock;
  if (key === "side") return s.sidePanel;
  return (s.panes ?? []).find((p) => `c${p.col}` === key);
}

/**
 * Where a passed pane sits in a room now: its own key while that still holds the same app and view, else the one other pane
 * of that app and view when there is exactly one (the person moved it), else null.
 */
export function findPlaced(room: Room, place: Pick<PanePlace, "key" | "appId" | "viewId">): PaneKey | null {
  const s = room.layout;
  const is = (p: { appId?: string; viewId?: string } | undefined) => !!p && p.appId === place.appId && p.viewId === place.viewId;
  if (is(paneAt(s, place.key))) return place.key as PaneKey;
  const keys: PaneKey[] = [...(s.panes ?? []).map((p) => `c${p.col}` as PaneKey), "dock"];
  const hits = keys.filter((k) => k !== place.key && is(paneAt(s, k)));
  return hits.length === 1 ? hits[0]! : null;
}

/**
 * Take a passed pane out of a room again. When the room grew a column (or a dock) for it and it is still where it went, the
 * room goes back to its old shape; otherwise the pane alone goes. The same room when the pane is no longer there.
 */
export function removeFromRoom(room: Room, place: PanePlace, now: number): Room {
  const key = findPlaced(room, place);
  if (!key) return room;
  const s = room.layout;
  const where = key === place.key;
  const tabs = { ...room.tabs };
  delete tabs[key];
  let layout: SavedLayout;
  if (key === "dock") {
    if (where && place.newDock) { const { dock: _d, ...rest } = s; layout = rest; }
    else { const d = s.dock!; layout = { ...s, dock: { size: d.size, span: d.span } }; }
  } else if (key === "side") {
    const { sidePanel: _p, ...rest } = s; layout = rest;
  } else {
    const col = Number(key.slice(1));
    const left = (s.panes ?? []).filter((p) => p.col !== col);
    if (where && place.grew && s.mode > 1 && col === s.mode - 1) {
      const mode = (s.mode - 1) as Mode;
      const weights = normalizeWeights(s.weights.slice(0, mode));
      layout = { ...s, mode, weights, panes: left.map((p) => ({ ...p, size: weights[p.col] })) };
    } else layout = { ...s, panes: left };
  }
  const focus = room.focus === key ? "c0" : room.focus;
  return { ...room, layout: { ...layout, updatedAt: now }, tabs, focus, zoom: room.zoom === key ? null : room.zoom, updatedAt: now };
}

/** The params a room keeps for a passed pane's source, so a lend can follow its owner's pane. Undefined when it is gone. */
export function sourceParams(room: Room, from: { key: string; appId: string; viewId: string }): { params: unknown } | undefined {
  const key = findPlaced(room, from);
  if (!key) return undefined;
  return { params: paneAt(room.layout, key)?.params };
}
