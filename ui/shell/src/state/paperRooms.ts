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
 * Round twenty-eight, "put it beside my Sheet" (frontier.html#passing-paper, "Open app & split panes"): where in the room a
 * passed pane lands. `free`: an empty column of the room. `beside`: a new column right after the pane in column `col`, which
 * moves the panes to its right one column along (only while the room has fewer than three columns and none is empty).
 * `dock`: the room's dock, while it holds no view. Never over a pane: every spot is empty or new.
 */
export type Spot = { kind: "free"; col: number } | { kind: "beside"; col: number } | { kind: "dock" };
export interface LandingSpot { spot: Spot; label: string }

const sameSpot = (a: Spot, b: Spot) => a.kind === b.kind && (a.kind === "dock" || a.col === (b as { col: number }).col);
export const spotKey = (s: Spot) => (s.kind === "dock" ? "dock" : `${s.kind}:${s.col}`);

/** A column's place in words, for telling two panes of the same app apart. */
function sidePhrase(col: number, mode: number): string {
  if (col === 0) return "on the left";
  return col === mode - 1 ? "on the right" : "in the middle";
}

/**
 * The spots a pane can land in this room, in the order the dialog lists them, each named after the pane it sits beside
 * ("Beside Sheets", "Left of Notes", "In the dock"). `nameOf` names an app. Empty when the room is full. The first spot is the
 * one a pass takes when the person picks none (`placeInRoom` with no spot).
 */
export function landingSpots(room: Room, nameOf: (appId: string) => string): LandingSpot[] {
  const s = room.layout;
  const panes = [...(s.panes ?? [])].filter((p) => p.col >= 0 && p.col < s.mode).sort((a, b) => a.col - b.col);
  const at = (col: number) => panes.find((p) => p.col === col);
  const label = (col: number): string => {
    const p = at(col);
    const app = p ? nameOf(p.appId) : "";
    const title = room.tabs[`c${col}` as PaneKey]?.active?.title?.trim();
    const name = title ? `${app}: ${title.length > 40 ? `${title.slice(0, 39)}…` : title}` : app;
    const twin = panes.some((q) => q.col !== col && nameOf(q.appId) === app && (room.tabs[`c${q.col}` as PaneKey]?.active?.title?.trim() ?? "") === (title ?? ""));
    return twin ? `${name} ${sidePhrase(col, s.mode)}` : name;
  };
  const out: LandingSpot[] = [];
  const free = Array.from({ length: s.mode }, (_, k) => k).filter((k) => !at(k));
  for (const k of free) {
    const left = k > 0 && at(k - 1) ? k - 1 : undefined;
    const right = k + 1 < s.mode && at(k + 1) ? k + 1 : undefined;
    out.push({ spot: { kind: "free", col: k }, label: left !== undefined ? `Beside ${label(left)}` : right !== undefined ? `Left of ${label(right)}` : "On its own" });
  }
  if (!free.length && s.mode < 3) {
    // The last pane first: that is where a pass with no spot goes, as before.
    for (const p of [...panes].reverse()) out.push({ spot: { kind: "beside", col: p.col }, label: `Beside ${label(p.col)}` });
  }
  if (!s.dock?.appId) out.push({ spot: { kind: "dock" }, label: panes.length ? "In the dock, under the panes" : "In the dock" });
  return out;
}

/**
 * Put a pane into a room: its first empty column, else a new column (up to three), else its dock when the dock holds no view.
 * A zoomed room shows all its panes again, so the pane is seen. Refused when the room has three panes and a dock. With `spot`
 * (one of `landingSpots`), the pane goes there; a spot the room no longer offers is refused, so nothing lands elsewhere.
 */
export function placeInRoom(room: Room, pane: PanePick, now: number, spot?: Spot): PlaceResult {
  const s = room.layout;
  const panes = s.panes ?? [];
  const taken = new Set(panes.map((p) => p.col));
  const ws = s.weights.length === s.mode ? s.weights : Array.from({ length: s.mode }, () => 1);
  const base = { roomId: room.id, appId: pane.appId, viewId: pane.viewId };
  const done = (layout: SavedLayout, place: PanePlace): PlaceResult =>
    ({ ok: true, place, room: { ...room, layout: { ...layout, updatedAt: now }, zoom: null, updatedAt: now } });

  if (spot) {
    if (!landingSpots(room, (a) => a).some((x) => sameSpot(x.spot, spot))) return { ok: false, message: `${room.name} has changed since you picked where it goes. Pick again.` };
    if (spot.kind === "free") {
      const add = withParams<SavedPane>({ col: spot.col, appId: pane.appId, viewId: pane.viewId, size: ws[spot.col] }, pane.params);
      return done({ ...s, panes: [...panes, add].sort((a, b) => a.col - b.col) }, { ...base, key: `c${spot.col}` });
    }
    if (spot.kind === "beside" && spot.col + 1 < s.mode) return insertColumn(room, s, ws, pane, spot.col + 1, base, done);
    if (spot.kind === "dock") {
      const dock = withParams({ size: Math.max(MIN_DOCK, s.dock?.size ?? DEFAULT_DOCK), span: s.dock?.span ?? ("first" as const), appId: pane.appId, viewId: pane.viewId }, pane.params);
      return done({ ...s, dock }, { ...base, key: "dock", ...(s.dock ? {} : { newDock: true as const }) });
    }
    // Beside the last pane: a new column on the right, exactly as a pass with no spot makes it.
  }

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

/** Move every column key at or after `from` by `delta` (a tab list, focus or zoom), so they follow their panes. */
function shiftKey<K extends string | null>(key: K, from: number, delta: number): K {
  if (typeof key !== "string" || !/^c\d$/.test(key)) return key;
  const n = Number(key.slice(1));
  return (n >= from ? `c${n + delta}` : key) as K;
}
function shiftTabs(tabs: Room["tabs"], from: number, delta: number): Room["tabs"] {
  const out: Room["tabs"] = {};
  for (const [k, v] of Object.entries(tabs ?? {})) if (v) out[shiftKey(k, from, delta) as PaneKey] = v;
  return out;
}

/** A new column at `col` (inside the room, not at its end): the panes from there on move one column right. */
function insertColumn(room: Room, s: SavedLayout, ws: number[], pane: PanePick, col: number, base: Omit<PanePlace, "key">, done: (l: SavedLayout, p: PanePlace) => PlaceResult): PlaceResult {
  const mode = (s.mode + 1) as Mode;
  const avg = ws.reduce((a, b) => a + b, 0) / (ws.length || 1) || 1;
  const weights = normalizeWeights([...ws.slice(0, col), avg, ...ws.slice(col)]);
  const moved = (s.panes ?? []).map((p) => (p.col >= col ? { ...p, col: p.col + 1 } : p));
  const add = withParams<SavedPane>({ col, appId: pane.appId, viewId: pane.viewId }, pane.params);
  const next = [...moved, add].sort((a, b) => a.col - b.col).map((p) => ({ ...p, size: weights[p.col] }));
  const r = done({ ...s, mode, weights, panes: next }, { ...base, key: `c${col}`, grew: true, inserted: true });
  if (!r.ok) return r;
  return { ...r, room: { ...r.room, tabs: shiftTabs(room.tabs, col, 1), focus: shiftKey(room.focus, col, 1) } };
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
    if (where && place.grew && place.inserted && s.mode > 1 && col < s.mode - 1) {
      // A column put in beside a pane: the panes after it move back, and the room is the shape it was.
      const mode = (s.mode - 1) as Mode;
      const weights = normalizeWeights([...s.weights.slice(0, col), ...s.weights.slice(col + 1)].slice(0, mode));
      const back = left.map((p) => (p.col > col ? { ...p, col: p.col - 1 } : p));
      layout = { ...s, mode, weights, panes: back.map((p) => ({ ...p, size: weights[p.col] })) };
      const focus = room.focus === key ? "c0" : shiftKey(room.focus, col + 1, -1);
      const zoom = room.zoom === key ? null : shiftKey(room.zoom, col + 1, -1);
      return { ...room, layout: { ...layout, updatedAt: now }, tabs: shiftTabs(tabs, col + 1, -1), focus, zoom, updatedAt: now };
    } else if (where && place.grew && s.mode > 1 && col === s.mode - 1) {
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
