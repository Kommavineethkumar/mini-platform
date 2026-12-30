// Pins as places in Canvas (design hub sidebar.html#gravity, #places, queue row 12 "Gravity, with Pins as places"; Notes did
// it first in apps/notes/src/place.ts and the Editor next in apps/editor/src/place.ts). A board the person pins in Canvas is a
// place: it is published to Mini's sidebar as an `item` row with the same action ids as a pinned note, file or tab (CONTRACT
// § 3.4), and keeps a spot, where the person was on it: the middle of the view and the zoom, what was selected, and the shape
// the view was on (the first selected shape, else the one nearest the middle of the view) with where it stood then. Going
// back follows that shape, so a teammate moving it moves the view with it; when what the spot was on is gone the spot has
// "moved" and the board opens to fit everything, with a plain note.
//
// Going back only sets the view and the selection (presence, never an entry): it never edits the board. The pins and their
// spots are kept in Canvas's own storage on this device, one key per workspace (`placesKey`), written only by the view on the
// person's press (the Pin button, "Remember this spot", "Forget the moved spot", Unpin). No action reads or writes that key,
// so the Agent never sees or moves a spot, and nothing of the spot is in the published entry. Pure: no DOM, no host.

import { leftOut, listIn } from "./stored";
import { cutText } from "./textLayout";

export const PLACES_PREFIX = "mini.canvas.places.v1:";
export const placesKey = (workspace: string): string => `${PLACES_PREFIX}${encodeURIComponent(workspace)}`;

/** Pinned boards kept per workspace (the oldest pin goes first). */
export const MAX_PINS = 20;
/** Selected shapes kept with a spot (a bigger selection keeps its first ones). */
export const MAX_SELECTION = 200;
/** The host's limit on an entry id (crates/mini-host/src/sidebar.rs MAX_ID): a longer board key cannot be a sidebar row. */
const MAX_ID_BYTES = 200;
const MAX_TITLE = 120;
/** The canvas's zoom range (App.tsx ZOOM_MIN, ZOOM_MAX): a kept zoom outside it is not one this version wrote. */
const ZOOM_MIN = 0.1, ZOOM_MAX = 8;
/** A shape id as model.ts writes it (`<client>:<counter>`); kept here so the module stays free of the model. */
const SHAPE_ID = /^[a-z0-9]{1,16}:\d{1,9}$/;

export interface Rect { x: number; y: number; w: number; h: number }
export interface Viewport { x: number; y: number; zoom: number }
/** The stage's size in CSS pixels. */
export interface Stage { w: number; h: number }

export interface BoardSpot {
  v: 1;
  /** The middle of the view in canvas coordinates, and the zoom: the same middle comes back in a pane of another size. */
  cx: number; cy: number; zoom: number;
  /** The selected shapes when it was kept, at most MAX_SELECTION. */
  sel: string[];
  /** The shape the view was on, and its top-left corner then (canvas coordinates); absent when the view held no shape. */
  anchor?: { id: string; x: number; y: number };
  /** When it was kept (ms). */
  at: number;
}

export type BoardKind = "personal" | "workspace" | "project";
export interface PinnedBoard {
  /** The board's scope key (`CollabScope.key`): one Canvas board per scope. */
  key: string;
  /** The board's name when it was pinned (its project, else its workspace). */
  title: string;
  kind: BoardKind;
  /** When it was pinned (ms). */
  at: number;
  spot?: BoardSpot;
}
export interface Places { v: 1; pins: PinnedBoard[] }

const finite = (n: unknown): n is number => typeof n === "number" && Number.isFinite(n);
const bytes = (s: string) => new TextEncoder().encode(s).length;
const isShapeId = (s: unknown): s is string => typeof s === "string" && SHAPE_ID.test(s);
const KINDS: readonly BoardKind[] = ["personal", "workspace", "project"];

/** Can this board key be a sidebar row (an id the host takes as it is). */
export function pinnable(key: string): boolean {
  return !!key && key === key.trim() && bytes(key) <= MAX_ID_BYTES && !/\p{Cc}/u.test(key);
}

const center = (r: Rect) => ({ x: r.x + r.w / 2, y: r.y + r.h / 2 });
const overlaps = (a: Rect, b: Rect) => a.x <= b.x + b.w && b.x <= a.x + a.w && a.y <= b.y + b.h && b.y <= a.y + a.h;

/**
 * The spot the person is at: the view `vp` on a stage of `stage`, with `selection`. The anchor is the first selected shape
 * that is on the board, else the shape nearest the middle of the view among those in it. `ids` lists the board's shapes and
 * `boundsOf` gives one's bounds in canvas coordinates.
 */
export function spotAt(vp: Viewport, stage: Stage, selection: readonly string[], ids: Iterable<string>, boundsOf: (id: string) => Rect | undefined | null, now = Date.now()): BoardSpot {
  const zoom = Math.min(ZOOM_MAX, Math.max(ZOOM_MIN, vp.zoom));
  const view: Rect = { x: vp.x, y: vp.y, w: Math.max(0, stage.w) / zoom, h: Math.max(0, stage.h) / zoom };
  const mid = center(view);
  const sel = selection.filter(isShapeId).slice(0, MAX_SELECTION);
  let anchor: BoardSpot["anchor"];
  for (const id of sel) { const b = boundsOf(id); if (b) { anchor = { id, x: b.x, y: b.y }; break; } }
  if (!anchor) {
    let best = Infinity;
    for (const id of ids) {
      const b = boundsOf(id);
      if (!b || !isShapeId(id) || !overlaps(b, view)) continue;
      const c = center(b), d = (c.x - mid.x) ** 2 + (c.y - mid.y) ** 2;
      if (d < best) { best = d; anchor = { id, x: b.x, y: b.y }; }
    }
  }
  return { v: 1, cx: mid.x, cy: mid.y, zoom, sel, ...(anchor ? { anchor } : {}), at: now };
}

/** Is `v` a spot this version wrote (anything else read back from storage is ignored). */
export function isSpot(v: unknown): v is BoardSpot {
  if (!v || typeof v !== "object") return false;
  const s = v as Partial<BoardSpot>;
  if (s.v !== 1 || !finite(s.cx) || !finite(s.cy) || !finite(s.zoom) || s.zoom < ZOOM_MIN || s.zoom > ZOOM_MAX || !finite(s.at)) return false;
  if (!Array.isArray(s.sel) || s.sel.length > MAX_SELECTION || !s.sel.every(isShapeId)) return false;
  if (s.anchor !== undefined) {
    const a = s.anchor as Partial<NonNullable<BoardSpot["anchor"]>> | null;
    if (!a || typeof a !== "object" || !isShapeId(a.id) || !finite(a.x) || !finite(a.y)) return false;
  }
  return true;
}

/** A stored value read back defensively: a malformed pin is dropped, a malformed spot leaves the pin without one. */
export function readPlaces(raw: unknown): Places {
  const v = raw as { v?: unknown; pins?: unknown } | null | undefined;
  if (!v || typeof v !== "object" || v.v !== 1 || !Array.isArray(v.pins)) return { v: 1, pins: [] };
  const seen = new Set<string>();
  const pins: PinnedBoard[] = [];
  for (const p of v.pins as Partial<PinnedBoard>[]) {
    if (!p || typeof p.key !== "string" || !pinnable(p.key) || seen.has(p.key) || !finite(p.at)) continue;
    if (typeof p.title !== "string" || !KINDS.includes(p.kind as BoardKind)) continue;
    seen.add(p.key);
    pins.push({ key: p.key, title: cutText(p.title, MAX_TITLE), kind: p.kind as BoardKind, at: p.at, ...(isSpot(p.spot) ? { spot: p.spot } : {}) });
  }
  return { v: 1, pins: pins.slice(-MAX_PINS) };
}

/** The board being pinned: its scope's key, name and kind. */
export interface BoardRef { key: string; title: string; kind: BoardKind }

/** The places with `board` pinned (its spot replaced when one is given), newest pin last, at most MAX_PINS. */
export function withPin(places: Places, board: BoardRef, spot: BoardSpot | null, now = Date.now()): Places {
  if (!pinnable(board.key)) return places;
  const old = places.pins.find((p) => p.key === board.key);
  const rest = places.pins.filter((p) => p.key !== board.key);
  const keep = spot ?? old?.spot;
  const pin: PinnedBoard = { key: board.key, title: cutText(board.title.trim() || old?.title || "Canvas", MAX_TITLE), kind: board.kind, at: old?.at ?? now, ...(keep ? { spot: keep } : {}) };
  return { v: 1, pins: [...rest, pin].slice(-MAX_PINS) };
}

/** The places without `key` (a pin is a place: unpinning ends it, and the spot goes with it). */
export const withoutPin = (places: Places, key: string): Places => ({ v: 1, pins: places.pins.filter((p) => p.key !== key) });

/** The places with `key`'s spot dropped, the pin kept. */
export const withoutSpot = (places: Places, key: string): Places =>
  ({ v: 1, pins: places.pins.map((p) => (p.key === key ? { key: p.key, title: p.title, kind: p.kind, at: p.at } : p)) });

/**
 * Where a kept spot is on the board as it is now. `exact`: what the spot was on is all still there (or it was on an empty
 * part of the board, which is always there); `near`: some of the selected shapes are gone, and the view goes to what is left;
 * `moved`: nothing the spot was on is left, so the board opens to fit everything (`vp` is null: the caller fits).
 */
export type SpotFound = "exact" | "near" | "moved";
export interface Resolved {
  vp: Viewport | null;
  /** The kept selection that is still on the board. */
  sel: string[];
  found: SpotFound;
  /** How many kept selected shapes are gone. */
  lost: number;
}

export function resolveSpot(s: BoardSpot, stage: Stage, boundsOf: (id: string) => Rect | undefined | null): Resolved {
  const sel = s.sel.filter((id) => !!boundsOf(id));
  const lost = s.sel.length - sel.length;
  const at = (cx: number, cy: number): Viewport => ({ x: cx - Math.max(0, stage.w) / 2 / s.zoom, y: cy - Math.max(0, stage.h) / 2 / s.zoom, zoom: s.zoom });
  if (!s.anchor && !s.sel.length) return { vp: at(s.cx, s.cy), sel, found: "exact", lost };
  const b = s.anchor ? boundsOf(s.anchor.id) : null;
  if (s.anchor && b) return { vp: at(s.cx + b.x - s.anchor.x, s.cy + b.y - s.anchor.y), sel, found: lost ? "near" : "exact", lost };
  if (sel.length) {
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    for (const id of sel) { const r = boundsOf(id); if (!r) continue; x0 = Math.min(x0, r.x); y0 = Math.min(y0, r.y); x1 = Math.max(x1, r.x + r.w); y1 = Math.max(y1, r.y + r.h); }
    return { vp: at((x0 + x1) / 2, (y0 + y1) / 2), sel, found: "near", lost };
  }
  return { vp: null, sel: [], found: "moved", lost };
}

/** What the quiet note says after going back (Notes' wording, with "board"). Empty when there is nothing to say. */
export function spotNote(r: Resolved): string {
  if (r.found === "moved") return "Your spot here moved, so the board opens to fit everything.";
  if (r.found === "near" && r.lost) return r.lost === 1 ? "A shape you had selected is gone from the board." : `${r.lost} shapes you had selected are gone from the board.`;
  return "";
}

/** Pins as places: whether a pinned board keeps a spot still on it (`kept`), one it lost (`moved`), or none (null). */
export type PlaceState = "kept" | "moved" | null;

/** `boundsOf` is null when the board is not open here: then nothing new is said. */
export function placeStateOf(spot: unknown, boundsOf: ((id: string) => Rect | undefined | null) | null): PlaceState {
  if (!isSpot(spot)) return null;
  if (!boundsOf) return "kept";
  return resolveSpot(spot, { w: 0, h: 0 }, boundsOf).found === "moved" ? "moved" : "kept";
}

/**
 * A pinned board's menu, with the same ids as a pinned note, file or tab so Mini's Places section reads them alike: `place`
 * goes back to the kept spot, `spot` keeps where the person is on the open board, `forgetSpot` drops a spot the board lost,
 * `unpin` ends the place. Each acts only on the person's press.
 */
export function placeActions(place: PlaceState): { id: string; label: string }[] {
  return [
    ...(place === "kept" ? [{ id: "place", label: "Back to where you were" }] : []),
    { id: "unpin", label: "Unpin" },
    { id: "spot", label: "Remember this spot" },
    ...(place === "moved" ? [{ id: "forgetSpot", label: "Forget the moved spot" }] : []),
  ];
}

/** A pinned board as an entry in Mini's sidebar (`shell.sidebar`, kind `item`). Structural type: no imports from the sdk. */
export interface BoardEntry { id: string; kind: "item"; title: string; subtitle?: string; lastActiveAt: number; actions: { id: string; label: string }[] }

const WHERE: Record<BoardKind, string> = { personal: "Board on this device", workspace: "Team board", project: "Team board" };

/**
 * Pinned boards, newest pin first, for the sidebar's "Canvas" section. The title is the board's name; the subtitle says
 * whose board it is, led by "Your spot here moved" when the board lost the kept spot. Never the spot.
 */
export function sidebarEntries(places: Places, stateOf: (p: PinnedBoard) => PlaceState = (p) => placeStateOf(p.spot, null)): BoardEntry[] {
  return [...places.pins].reverse().map((p) => {
    const state = stateOf(p);
    return {
      id: p.key, kind: "item" as const, title: p.title, lastActiveAt: p.at,
      subtitle: state === "moved" ? `Your spot here moved · ${WHERE[p.kind]}` : WHERE[p.kind],
      actions: placeActions(state),
    };
  });
}

/** The slice of the sdk's `mini.kv` used here. */
export interface PlacesKv {
  get(key: string, expectedWorkspace?: string): Promise<unknown>;
  set(key: string, value: unknown, expectedWorkspace?: string): Promise<void>;
  compareExchange?(key: string, expected: unknown, replacement: unknown, expectedWorkspace?: string): Promise<boolean | undefined>;
}

/** What is kept for `workspace`; nothing (an empty list) when nothing was ever pinned there. `stored` says whether a value exists. */
export async function loadPlaces(kv: PlacesKv, workspace: string): Promise<{ places: Places; stored: boolean }> {
  const raw = await kv.get(placesKey(workspace), workspace);
  return { places: readPlaces(raw), stored: raw !== undefined && raw !== null };
}

export const savePlaces = (kv: PlacesKv, workspace: string, places: Places): Promise<void> => kv.set(placesKey(workspace), places, workspace);

/** Apply one explicit pin change without overwriting another Canvas pane's newer pins. */
export async function updatePlaces(kv: PlacesKv, workspace: string, current: () => boolean, change: (p: Places) => Places): Promise<Places> {
  const key = placesKey(workspace);
  for (let attempt = 0; attempt < 4; attempt++) {
    if (!current()) throw new Error("The workspace changed. Try again.");
    const raw = await kv.get(key, workspace);
    if (!current()) throw new Error("The workspace changed. Try again.");
    const places = readPlaces(raw);
    const next = change(places);
    if (next === places) return places;
    // Reading falls back to no pins, but a write must not replace what it could not read.
    leftOut(listIn(raw, "pins"), () => true, "Your pinned boards");
    if (!kv.compareExchange) {
      await savePlaces(kv, workspace, next);
      return next;
    }
    const saved = await kv.compareExchange(key, raw, next, workspace);
    if (saved === true) return next;
    if (saved !== false) throw new Error("Mini could not confirm the change. Try updating Mini or checking the saved pins.");
  }
  throw new Error("Another Canvas pane kept changing the pins. Try again.");
}
