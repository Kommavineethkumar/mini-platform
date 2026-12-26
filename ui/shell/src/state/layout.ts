// Pure layout reducer for the shell. No DOM, no signals: everything here is unit-tested.
//
// Model: a workspace layout is an ordered list of *view items*. Items in the "pane" slot are the columns, left to
// right, in array order; at most one item sits in the "dock" slot (under the first column) and at most one in the
// "sidebar-panel" slot. `mode` is how many columns are shown (1, 2 or 3). Items keep their id when they move between
// slots, so a pane's iframe is never remounted by a move.
import * as MINI from "@mini/types/appIds";
import type { Layout, Slot } from "@mini/types";
import type { ViewTransfer } from "./runtime";
import { restingParams } from "./agentHandoff";
import { isTeamFrameReader } from "./teamFrameRoute";

export type ItemSlot = "pane" | "dock" | "sidebar-panel";
export type Mode = 1 | 2 | 3;

export interface ViewItem {
  id: string;
  appId: string;
  viewId: string;
  slot: ItemSlot;
  /** Column index (0..2) when a split has empty slots before this pane (e.g. a single pane moved to the right half). */
  col?: 0 | 1 | 2;
  /** Column: relative width weight. Dock: height in px. */
  size?: number;
  params?: unknown;
}
/** `dockSpan`: the dock sits under the first column (default) or under every column. */
export interface ShellLayout { mode: Mode; items: ViewItem[]; dockSpan?: "first" | "all" }
export type MoveTarget = { slot: "pane"; index: number } | { slot: "dock" } | { slot: "sidebar-panel" };

/** appId used for pages that belong to the shell itself (settings, library, onboarding …). */
export const CORE = "core";
export const MIN_PANE = 280;
export const MIN_DOCK = 120;
export const DEFAULT_DOCK = 220;
/** Views that are one row of controls in the dock, like Remote's bar: a dock that opens for one is only as tall as it needs. */
const DOCK_BARS: ReadonlySet<string> = new Set([MINI.remote]);
/** The height a dock opens at for this app, and goes back to when its grip is double-clicked. */
export const dockFor = (appId: string): number => (DOCK_BARS.has(appId) ? MIN_DOCK : DEFAULT_DOCK);
/** The dock's height for `appId` when it takes the place of `prev`: the height the person dragged it to, else the app's own. */
const dockAfter = (appId: string, prev: ViewItem | undefined): number =>
  prev?.size === undefined || prev.size === dockFor(prev.appId) ? dockFor(appId) : prev.size;
/** The seam between panes and above the dock: a 1 px hairline track (styles.css draws it), so adjacent views meet flush. */
export const PANE_GAP = 1;

let seq = 0;
export const newId = () => `v_${Date.now().toString(36)}${(++seq).toString(36)}${Math.random().toString(36).slice(2, 5)}`;

export const emptyLayout = (mode: Mode = 1): ShellLayout => ({ mode, items: [] });
export const columns = (l: ShellLayout) => l.items.filter((i) => i.slot === "pane");
export const dockOf = (l: ShellLayout) => l.items.find((i) => i.slot === "dock");
export const sidePanelOf = (l: ShellLayout) => l.items.find((i) => i.slot === "sidebar-panel");
export const findItem = (l: ShellLayout, id: string | null | undefined) => (id ? l.items.find((i) => i.id === id) : undefined);
export const isMode = (n: unknown): n is Mode => n === 1 || n === 2 || n === 3;
const isCol = (n: unknown): n is 0 | 1 | 2 => n === 0 || n === 1 || n === 2;

const stripCol = (item: ViewItem): ViewItem => {
  if (item.col === undefined) return item;
  const { col: _drop, ...clean } = item;
  return clean;
};

/** The `n` visible column slots of `l`: sparse splits keep each pane in the column it was placed in (`null` where empty). */
export function columnSlots(l: ShellLayout, n: Mode = l.mode): (ViewItem | null)[] {
  const out: (ViewItem | null)[] = Array.from({ length: n }, () => null);
  const panes = columns(l).slice(0, n);
  const unplaced: ViewItem[] = [];
  for (const p of panes) {
    if (isCol(p.col) && p.col < n && !out[p.col]) out[p.col] = p;
    else unplaced.push(p);
  }
  for (const p of unplaced) {
    const free = out.indexOf(null);
    if (free >= 0) out[free] = p;
  }
  return out;
}

function packSlots(l: ShellLayout, slots: readonly (ViewItem | null)[], mode: Mode = l.mode, extraPanes: readonly ViewItem[] = []): ShellLayout {
  const needsCol = slots.some((s, k) => s !== null && k !== slots.slice(0, k + 1).filter(Boolean).length - 1);
  const panes: ViewItem[] = [];
  slots.forEach((s, k) => { if (s) panes.push(needsCol ? { ...s, col: k as 0 | 1 | 2 } : stripCol(s)); });
  for (const p of extraPanes) panes.push(stripCol(p));
  const rest = l.items.filter((i) => i.slot !== "pane" && !panes.some((p) => p.id === i.id)).map(stripCol);
  return { ...l, mode, items: [...panes, ...rest] };
}

export interface OpenSpec { appId: string; viewId: string; slot?: Slot; params?: unknown; id?: string; newInstance?: boolean }
export interface OpenOpts {
  focusedId?: string | null;
  index?: number;
  /** "replace": fill a free column or replace the focused one. "beside": add a column (growing the mode up to 3). */
  placement?: "replace" | "beside";
  /** Preferred empty column index (`0..mode-1`) when filling a sparse split. */
  column?: number;
  /** With "beside": the panes the window has room for, and the one that asked. With no room left another one gives its place, never that one. */
  full?: { panes: number; stays: string | null };
}
export interface Change { layout: ShellLayout; id: string | null; closed: ViewItem[] }

const same = (a: ViewItem, b: { appId: string; viewId: string }) => a.appId === b.appId && a.viewId === b.viewId;

/** Open a view. Re-focuses an existing instance in the same slot unless `newInstance` is set. */
export function openView(l: ShellLayout, spec: OpenSpec, opts: OpenOpts = {}): Change {
  if (isTeamFrameReader(spec.appId, spec.viewId)) return { layout: l, id: null, closed: [] };
  const slot = spec.slot ?? "pane";
  if (slot === "window" || slot === "topbar-island") return { layout: l, id: null, closed: [] }; // handled by the caller
  const target: ItemSlot = slot === "dock" ? "dock" : slot === "sidebar-panel" ? "sidebar-panel" : "pane";

  if (!spec.newInstance && slot !== "full-page") {
    const existing = l.items.find((i) => i.id === opts.focusedId && i.slot === target && same(i, spec))
      ?? l.items.find((i) => i.slot === target && same(i, spec));
    if (existing) {
      const items = spec.params === undefined ? l.items : l.items.map((i) => (i === existing ? { ...i, params: spec.params } : i));
      return { layout: { ...l, items }, id: existing.id, closed: [] };
    }
  }
  const item: ViewItem = { id: spec.id ?? newId(), appId: spec.appId, viewId: spec.viewId, slot: target, params: spec.params };

  if (slot === "full-page") {
    const panes = l.items.filter((i) => i.slot === "pane"), rest = l.items.filter((i) => i.slot !== "pane");
    // One that is on screen stays the frame it is, with what is being written in it, and takes the new params.
    const here = spec.newInstance ? undefined : panes.find((i) => i.id === opts.focusedId && same(i, spec)) ?? panes.find((i) => same(i, spec));
    const shown = here && (spec.params === undefined ? here : { ...here, params: spec.params });
    return { layout: { ...l, mode: 1, items: [shown ? stripCol(shown) : item, ...rest] }, id: (here ?? item).id, closed: panes.filter((i) => i !== here) };
  }
  if (target !== "pane") {
    const prev = l.items.find((i) => i.slot === target);
    const items = [...l.items.filter((i) => i !== prev), target === "dock" ? { ...item, size: dockAfter(item.appId, prev) } : item];
    return { layout: { ...l, items }, id: item.id, closed: prev ? [prev] : [] };
  }

  const cols = columns(l);
  let mode = l.mode;
  if (opts.index !== undefined && cols.length < 3) {
    const index = Math.max(0, Math.min(cols.length, opts.index));
    const order = cols.map(stripCol);
    order.splice(index, 0, item);
    return { layout: withColumns(l, order, Math.max(mode, cols.length + 1) as Mode), id: item.id, closed: [] };
  }
  if (cols.length < mode) {
    const slots = columnSlots(l, mode);
    const at = typeof opts.column === "number" && opts.column >= 0 && opts.column < mode && !slots[opts.column]
      ? opts.column
      : slots.indexOf(null);
    slots[at >= 0 ? at : slots.length - 1] = item;
    return { layout: packSlots(l, slots, mode), id: item.id, closed: [] };
  }
  const asker = opts.placement === "beside" && opts.full && mode >= opts.full.panes ? cols.findIndex((c) => c.id === opts.full?.stays) : -1;
  const aside = asker >= 0 ? cols[asker + 1] ?? cols[asker - 1] : undefined;
  if (opts.placement === "beside" && mode < 3 && !aside) {
    mode = (mode + 1) as Mode;
    const slots = [...columnSlots(l, l.mode), item];
    return { layout: packSlots(l, slots, mode), id: item.id, closed: [] };
  }
  // Replace the one next to the pane that asked, else the focused column, or the last one when focus is elsewhere.
  const victim = aside ?? cols.find((c) => c.id === opts.focusedId) ?? cols[cols.length - 1];
  const items = l.items.map((i) => (i === victim ? { ...item, ...(victim.col !== undefined ? { col: victim.col } : {}), size: victim.size } : i));
  return { layout: { ...l, items }, id: item.id, closed: [victim] };
}

/** Close a view. Closing a column in a multi-pane layout shrinks the mode to the number of columns left. */
export function closeView(l: ShellLayout, id: string): Change {
  const victim = findItem(l, id);
  if (!victim) return { layout: l, id: null, closed: [] };
  let items = l.items.filter((i) => i !== victim);
  let mode = l.mode;
  if (victim.slot === "pane") {
    const left = items.filter((i) => i.slot === "pane").length;
    if (left >= 1 && left < mode) {
      mode = left as Mode;
      items = items.map((i) => (i.slot === "pane" ? stripCol(i) : i));
    }
  }
  return { layout: { ...l, mode, items }, id: null, closed: [victim] };
}

/** Change the number of columns. Extra columns (rightmost first) are closed and returned; the one `keep` names stays, whichever it is. */
export function setMode(l: ShellLayout, mode: Mode, keep?: string | null): Change {
  const cols = columns(l);
  const drop = cols.slice(mode);
  const kept = cols.slice(0, mode);
  const mine = drop.findIndex((c) => c.id === keep);
  const last = kept.at(-1);
  // It is the rightmost of those kept, so it takes the place of that one and not its old column number.
  if (mine >= 0 && last) { kept.splice(-1, 1, stripCol(drop[mine] as ViewItem)); drop.splice(mine, 1, last); }
  const slots: (ViewItem | null)[] = Array.from({ length: mode }, () => null);
  const unplaced: ViewItem[] = [];
  for (const p of kept) {
    if (isCol(p.col) && p.col < mode && !slots[p.col]) slots[p.col] = p;
    else unplaced.push(p);
  }
  for (const p of unplaced) {
    const free = slots.indexOf(null);
    if (free >= 0) slots[free] = p;
  }
  const base = { ...l, items: l.items.filter((i) => !drop.includes(i)) };
  return { layout: packSlots(base, slots, mode), id: null, closed: drop };
}

/** Take the empty column `index` away: the panes beside it share its room. Unchanged when a view is there or it is the only column. */
export function closeSlot(l: ShellLayout, index: number): ShellLayout {
  const slots = columnSlots(l, l.mode);
  if (l.mode === 1 || slots[index] !== null) return l;
  return packSlots(l, slots.filter((_, i) => i !== index), (l.mode - 1) as Mode, columns(l).slice(l.mode));
}

/**
 * Move a view to another slot / column. Whatever is in the target is swapped into the source's place.
 * When `holds` is given and either view cannot be shown where it would go (the mover in the target, the displaced view in
 * the source's slot), nothing moves.
 */
export function moveView(l: ShellLayout, id: string, to: MoveTarget, holds?: (item: ViewItem, slot: ItemSlot) => boolean): ShellLayout {
  const src = findItem(l, id);
  if (!src || (holds && !holds(src, to.slot))) return l;
  const cols = columns(l);

  if (to.slot === "pane") {
    const j = Math.max(0, Math.min(to.index, l.mode - 1));
    const slots = columnSlots(l, l.mode);
    const hidden = cols.slice(l.mode);
    if (src.slot === "pane") {
      const from = slots.indexOf(src);
      if (from < 0 || from === j) return l;
      const next = [...slots];
      [next[from], next[j]] = [next[j] ?? null, next[from]!];
      return packSlots(l, next, l.mode, hidden);
    }
    const occupant = slots[j];
    const moved: ViewItem = stripCol({ ...src, slot: "pane", size: undefined });
    const next = [...slots];
    next[j] = moved;
    if (occupant) {
      if (holds && !holds(occupant, src.slot)) return l;
      // src takes occupant's column; occupant takes src's old slot.
      const back: ViewItem = stripCol({ ...occupant, slot: src.slot, size: src.slot === "dock" ? src.size ?? DEFAULT_DOCK : undefined });
      const base = { ...l, items: l.items.map((i) => (i === src ? back : i)).filter((i) => i !== occupant) };
      return packSlots(base, next, l.mode, hidden);
    }
    const base = { ...l, items: l.items.filter((i) => i !== src) };
    return packSlots(base, next, l.mode, hidden);
  }

  // Target is dock or sidebar panel.
  if (src.slot === to.slot) return l;
  const occupant = l.items.find((i) => i.slot === to.slot);
  if (occupant && holds && !holds(occupant, src.slot)) return l;
  const moved: ViewItem = stripCol({ ...src, slot: to.slot, size: to.slot === "dock" ? dockAfter(src.appId, occupant) : undefined });
  if (!occupant) return { ...l, items: l.items.map((i) => (i === src ? moved : i)) };
  const back: ViewItem = { ...occupant, ...(src.slot === "pane" && src.col !== undefined ? { col: src.col } : {}), slot: src.slot, size: src.slot === "dock" ? src.size ?? DEFAULT_DOCK : undefined };
  return { ...l, items: l.items.map((i) => (i === src ? moved : i === occupant ? back : i)) };
}

/** Effective column weights: unset sizes take the average of the set ones (or 1). */
export function weights(cols: ViewItem[]): number[] {
  const set = cols.map((c) => c.size).filter((s): s is number => typeof s === "number" && s > 0);
  const avg = set.length ? set.reduce((a, b) => a + b, 0) / set.length : 1;
  return cols.map((c) => (typeof c.size === "number" && c.size > 0 ? c.size : avg));
}

/**
 * Drag the grip between column `i` and `i+1` by `delta` px. `widths` are the current pixel widths of the columns.
 * Returns new pixel widths, each side kept at least `min` (or half the available width in a narrow window). The pair's combined width never changes.
 */
export function resizePair(widths: number[], i: number, delta: number, min = MIN_PANE): number[] {
  if (i < 0 || i >= widths.length - 1) return widths;
  const a = widths[i] ?? 0, b = widths[i + 1] ?? 0;
  const total = a + b;
  const lower = Math.min(min, total / 2);
  const na = Math.max(lower, Math.min(total - lower, a + delta));
  const out = [...widths];
  out[i] = na;
  out[i + 1] = total - na;
  return out;
}

/** Store pixel widths as the columns' weights (grid `fr` tracks only care about the ratios). */
export function applyWidths(l: ShellLayout, widths: number[]): ShellLayout {
  const cols = columns(l);
  const map = new Map(cols.map((c, k) => [c.id, widths[k]]));
  return { ...l, items: l.items.map((i) => (map.has(i.id) && typeof map.get(i.id) === "number" ? { ...i, size: Math.round(map.get(i.id)! * 10) / 10 } : i)) };
}

/** Double-click on a grip: equal columns. */
export function resetWidths(l: ShellLayout): ShellLayout {
  return { ...l, items: l.items.map((i) => (i.slot === "pane" ? { ...i, size: undefined } : i)) };
}

export function clampDock(height: number, containerH: number): number {
  const max = Math.max(MIN_DOCK, containerH - 160);
  return Math.round(Math.max(MIN_DOCK, Math.min(max, height)));
}
export function setDockHeight(l: ShellLayout, height: number): ShellLayout {
  return { ...l, items: l.items.map((i) => (i.slot === "dock" ? { ...i, size: height } : i)) };
}

/** How many columns fit a window width (S3/F5 breakpoints). */
/**
 * Whether `n` columns fit a stage `width` px wide with each at least `min` wide. They do not in a narrow window (or a
 * frame whose chrome eats the width): then the stage shows one pane at a time (`shownColumn`) with a switcher, and the
 * stored layout comes back untouched as soon as the stage is wide enough again. 0 (not measured yet) always fits.
 */
export function columnsFit(width: number, n: number, min = MIN_PANE, gap = PANE_GAP): boolean {
  return n <= 1 || width <= 0 || width + 0.5 >= n * min + (n - 1) * gap;
}

/** The one view shown when the columns do not fit: the focused one if it is a column, else the first that holds a view. */
export function shownColumn(slots: readonly (ViewItem | null)[], focusId: string | null): ViewItem | null {
  return slots.find((c) => c && c.id === focusId) ?? slots.find((c) => c !== null) ?? null;
}

/**
 * The column tracks in whole CSS pixels for a stage `stageW` wide: every column but the last gets its share rounded (and at
 * least MIN_PANE); the last takes what is left, so the fraction lands in one pane and every edge, seam and grip sits on a
 * whole pixel (fr tracks put them on fractions, which blur at 1x). Null before the stage is measured or for one column.
 */
export function pixelTracks(colW: readonly number[], stageW: number, min = MIN_PANE, gap = PANE_GAP, sideW: number | null = null): string | null {
  const n = colW.length;
  if (n < 2 || stageW <= 0) return null;
  const avail = Math.floor(stageW) - (n - 1) * gap;
  const side = sideW === null ? 0 : sideColumnWidth(sideW, avail, n, min);
  // With a side column (the Agent panel on the plane) the others share what it leaves; it keeps its own width.
  const flex = side ? n - 1 : n;
  const share = avail - side;
  const sum = colW.slice(0, flex).reduce((a, b) => a + b, 0) || flex;
  const out: string[] = [];
  let used = 0;
  for (let i = 0; i < flex - 1; i++) {
    const room = share - used - (flex - 1 - i) * min; // what this column may take and still leave the rest their minimum
    const px = Math.max(Math.min(min, room), Math.min(room, Math.round((colW[i] / sum) * share)));
    used += px;
    out.push(`${px}px`);
  }
  out.push(`minmax(${Math.max(0, Math.min(min, share - used))}px, 1fr)`);
  if (side) out.push(`${side}px`);
  return out.join(` ${gap}px `);
}

/**
 * The Agent panel as the rightmost column on the plane is a side column, like the sidebar on the left: a narrow width of its
 * own (`SIDE_COLUMN_W` until the person drags the grip, which stores pixels), never a share of the stage that grows with the
 * window. It keeps at least MIN_PANE and leaves every other column its minimum.
 */
export const SIDE_COLUMN_W = 360;
export function sideColumnWidth(width: number, avail: number, n: number, min = MIN_PANE): number {
  return Math.max(min, Math.min(Math.round(width), avail - (n - 1) * min));
}

export function maxPanesFor(width: number): Mode {
  if (width >= 1280) return 3;
  if (width >= 1100) return 2;
  return 1;
}

/** Drop every view for which `available` is false (e.g. an app was uninstalled). */
export function prune(l: ShellLayout, available: (i: ViewItem) => boolean): ShellLayout {
  let items = l.items.filter(available);
  if (items.length === l.items.length) return l;
  const cols = items.filter((i) => i.slot === "pane").length;
  const mode = cols >= 1 && cols < l.mode ? (cols as Mode) : l.mode;
  if (cols >= 1 && cols === mode) items = items.map((i) => (i.slot === "pane" ? stripCol(i) : i));
  return { ...l, mode, items };
}

// ------------------------------------------------------------- persistence (host Layout <-> ShellLayout)

export function toLayout(l: ShellLayout): Layout {
  const dock = dockOf(l);
  const side = sidePanelOf(l);
  return {
    mode: String(l.mode) as Layout["mode"],
    panes: columns(l).map((c) => ({ id: c.id, appId: c.appId, viewId: c.viewId, slot: "pane" as Slot, ...(isCol(c.col) ? { col: c.col } : {}), ...(c.size ? { size: c.size } : {}), ...(c.params !== undefined ? { params: c.params } : {}) })) as Layout["panes"],
    // The dock and side panel keep their ids too (extra fields, like `span`): a view that came back under a new id after
    // every start looked like another view to its app, which then waited for the old one's leases to run out.
    dock: dock ? { id: dock.id, appId: dock.appId, viewId: dock.viewId, size: dock.size ?? DEFAULT_DOCK, ...(dock.params !== undefined ? { params: dock.params } : {}), ...(l.dockSpan === "all" ? { span: "all" } : {}) } as Layout["dock"] : null,
    sidebarPanel: side ? { id: side.id, appId: side.appId, viewId: side.viewId, ...(side.params !== undefined ? { params: side.params } : {}) } as Layout["sidebarPanel"] : null,
  };
}

/** Tolerant: the host may return nothing, a partial object or stale shapes. */
export function fromLayout(raw: Partial<Layout> | null | undefined): ShellLayout {
  if (!raw || typeof raw !== "object") return emptyLayout();
  const m = Number(raw.mode);
  const mode: Mode = isMode(m) ? m : 1;
  const seen = new Set<string>();
  const uid = (id?: string) => { const x = id && !seen.has(id) ? id : newId(); seen.add(x); return x; };
  const items: ViewItem[] = [];
  for (const p of Array.isArray(raw.panes) ? raw.panes : []) {
    if (!p || typeof p.appId !== "string" || typeof p.viewId !== "string" || isTeamFrameReader(p.appId, p.viewId)) continue;
    if (items.filter((i) => i.slot === "pane").length >= 3) break;
    const rawCol = (p as { col?: unknown }).col;
    items.push({ id: uid(p.id), appId: p.appId, viewId: p.viewId, slot: "pane", ...(isCol(rawCol) && rawCol < mode ? { col: rawCol } : {}), size: typeof p.size === "number" ? p.size : undefined, params: restingParams(p.appId, p.params) });
  }
  const keptId = (v: unknown) => (typeof v === "string" && v ? v : undefined);
  const d = raw.dock as (Layout["dock"] & { id?: unknown; params?: unknown; span?: unknown }) | null | undefined;
  if (d && typeof d.appId === "string" && typeof d.viewId === "string" && !isTeamFrameReader(d.appId, d.viewId)) items.push({ id: uid(keptId(d.id)), appId: d.appId, viewId: d.viewId, slot: "dock", size: typeof d.size === "number" ? d.size : DEFAULT_DOCK, params: restingParams(d.appId, d.params) });
  const s = raw.sidebarPanel as (Layout["sidebarPanel"] & { id?: unknown; params?: unknown }) | null | undefined;
  if (s && typeof s.appId === "string" && typeof s.viewId === "string" && !isTeamFrameReader(s.appId, s.viewId)) items.push({ id: uid(keptId(s.id)), appId: s.appId, viewId: s.viewId, slot: "sidebar-panel", params: restingParams(s.appId, s.params) });
  const cols = items.filter((i) => i.slot === "pane").length;
  // `dock.span` is not in @mini/types yet (it needs a change request): it rides along as an extra field old hosts keep or drop.
  const span = d && d.span === "all" && items.some((i) => i.slot === "dock") ? { dockSpan: "all" as const } : {};
  return { mode: (Math.max(mode, Math.min(3, cols)) as Mode), items, ...span };
}

// ------------------------------------------------------------- magnetic detents (resize)

export const DETENTS = [0.25, 1 / 3, 0.5, 2 / 3, 0.75] as const;
/** px: within this, the grip is held on the detent. */
export const DETENT_CATCH = 10;
/** px: once held, the pointer must travel this far to break free. */
export const DETENT_RELEASE = 18;

/** The detent fraction currently holding the grip. */
export interface DetentState { held: number | null }
export interface DetentPoint { f: number; px: number }

/** The detents a grip can rest on: those that keep `min` px on both sides of `total`. */
export function detentPositions(total: number, min: number, detents: readonly number[] = DETENTS): DetentPoint[] {
  if (!(total > 0)) return [];
  return detents.map((f) => ({ f, px: f * total })).filter((d) => d.px >= min - 0.01 && total - d.px >= min - 0.01);
}

/**
 * The catch/release hysteresis over a set of rest points. `raw` and every `px` share one axis; the result is kept in
 * `[lo, hi]`. A held grip stays on its point until the pointer is more than `DETENT_RELEASE` away; a free grip is
 * caught within `DETENT_CATCH`. There is no easing toward a point: outside the zones the grip is exactly the pointer.
 */
export function magnetizePoints(raw: number, points: readonly DetentPoint[], lo: number, hi: number, s: DetentState): { pos: number; state: DetentState; at: number | null } {
  const clamp = (v: number) => Math.max(lo, Math.min(Math.max(lo, hi), v));
  if (s.held !== null) {
    const held = points.find((p) => p.f === s.held);
    if (held && Math.abs(raw - held.px) <= DETENT_RELEASE) return { pos: held.px, state: s, at: held.f };
  }
  let best: DetentPoint | null = null;
  for (const p of points) if (Math.abs(raw - p.px) <= DETENT_CATCH && (!best || Math.abs(raw - p.px) < Math.abs(raw - best.px))) best = p;
  if (best) return { pos: best.px, state: { held: best.f }, at: best.f };
  return { pos: clamp(raw), state: s.held === null ? s : { held: null }, at: null };
}

/**
 * Where the grip goes for a raw pointer position. `raw` and `total` are px along the resized axis (`total` = the
 * pair's combined width for columns, the panes area height for the dock). Detents that would break `min` on either
 * side are skipped. Bypassing detents (Alt) is the caller's job: do not call this.
 */
export function magnetize(raw: number, total: number, min: number, s: DetentState, detents: readonly number[] = DETENTS): { pos: number; state: DetentState; at: number | null } {
  return magnetizePoints(raw, detentPositions(total, min, detents), min, total - min, s);
}

/**
 * The rest points of the grip between column `i` and `i + 1`, as widths of column `i`. Two columns: fractions of the
 * pair. Three: fractions of the whole row, measured at the grip's absolute position, so "50%" is the middle of the
 * window whichever pair is dragged.
 */
export function columnDetents(widths: number[], i: number, min = MIN_PANE, gap = PANE_GAP, detents: readonly number[] = DETENTS): DetentPoint[] {
  if (i < 0 || i >= widths.length - 1) return [];
  const pair = widths[i] + widths[i + 1];
  if (widths.length === 2) return detentPositions(pair, min, detents);
  const row = widths.reduce((a, b) => a + b, 0) + gap * (widths.length - 1);
  const before = widths.slice(0, i).reduce((a, b) => a + b, 0) + gap * i;
  return detents.map((f) => ({ f, px: f * row - before - gap / 2 })).filter((d) => d.px >= min - 0.01 && pair - d.px >= min - 0.01);
}

// ------------------------------------------------------------- drop targets, reorder, presets

export type DropTarget = { kind: "insert"; index: number } | { kind: "swap"; index: number } | { kind: "dock" } | { kind: "side" } | { kind: "tear" };

/** Read a drop zone's key: `insert:<i>`, `swap:<i>` (and the old `pane:<i>`), `dock`, `side`, `tear`. */
export function parseDrop(key: string | null | undefined): DropTarget | null {
  if (!key) return null;
  const m = /^(insert|swap|pane):(\d{1,2})$/.exec(key);
  if (m) return { kind: m[1] === "insert" ? "insert" : "swap", index: Number(m[2]) };
  return key === "dock" || key === "side" || key === "tear" ? { kind: key } : null;
}

const withColumns = (l: ShellLayout, cols: ViewItem[], mode: Mode = l.mode): ShellLayout => ({ ...l, mode, items: [...cols.map(stripCol), ...l.items.filter((i) => i.slot !== "pane" && !cols.some((c) => c.id === i.id))] });

/**
 * Reorder: put `id` at column `index`, shifting the others. From the dock or the sidebar panel it becomes a column
 * when one is free (fewer columns than `maxCols`), else it swaps with the nearest column.
 */
export function insertView(l: ShellLayout, id: string, index: number, maxCols: Mode, holds?: (item: ViewItem, slot: ItemSlot) => boolean): ShellLayout {
  const src = findItem(l, id);
  if (!src || !Number.isFinite(index)) return l;
  const cols = columns(l);
  if (src.slot === "pane") {
    const from = cols.indexOf(src);
    const at = Math.max(0, Math.min(cols.length - 1, index > from ? index - 1 : index));
    if (at === from) return l;
    const order = cols.filter((c) => c !== src);
    order.splice(at, 0, src);
    return withColumns(l, order);
  }
  if (cols.length >= Math.min(3, maxCols)) return moveView(l, id, { slot: "pane", index: Math.max(0, Math.min(cols.length - 1, index)) }, holds);
  const set = cols.some((c) => typeof c.size === "number" && c.size > 0);
  const moved: ViewItem = stripCol({ ...src, slot: "pane", size: set ? average(weights(cols)) : undefined });
  const order = [...cols];
  order.splice(Math.max(0, Math.min(cols.length, index)), 0, moved);
  return withColumns(l, order, Math.max(l.mode, order.length) as Mode);
}

const average = (n: number[]) => (n.length ? n.reduce((a, b) => a + b, 0) / n.length : 1);

/** Exchange columns `i` and `j`; their sizes travel with them. */
export function swapColumns(l: ShellLayout, i: number, j: number): ShellLayout {
  const cols = columns(l);
  if (i === j || !cols[i] || !cols[j]) return l;
  const order = [...cols];
  [order[i], order[j]] = [order[j], order[i]];
  return withColumns(l, order);
}

export type Preset = "equal" | "main-side" | "side-main" | "focus";
export const PRESETS: readonly { id: Preset; label: string }[] = [
  { id: "equal", label: "Equal columns" }, { id: "main-side", label: "Main and side" }, { id: "side-main", label: "Side and main" }, { id: "focus", label: "Focus one view" },
];

/**
 * equal: all sizes unset. main-side: the first column takes 2/3, the rest share 1/3. side-main: the mirror.
 * focus: one column with the focused view; the other columns are closed (returned in `closed`, so they reach recents).
 */
export function applyPreset(l: ShellLayout, p: Preset, focusedId: string | null): Change {
  const cols = columns(l);
  if (p === "equal") return { layout: resetWidths(l), id: null, closed: [] };
  if (p === "focus") {
    const keep = cols.find((c) => c.id === focusedId) ?? cols[0];
    if (!keep) return { layout: l, id: null, closed: [] };
    const closed = cols.filter((c) => c !== keep);
    return { layout: { ...l, mode: 1, items: l.items.filter((i) => !closed.includes(i)).map((i) => (i === keep ? stripCol({ ...i, size: undefined }) : i)) }, id: keep.id, closed };
  }
  if (cols.length < 2) return { layout: l, id: null, closed: [] };
  const main = p === "main-side" ? cols[0] : cols[cols.length - 1];
  const side = 1 / (cols.length - 1);
  return { layout: { ...l, items: l.items.map((i) => (i.slot !== "pane" ? i : { ...i, size: i === main ? 2 : side })) }, id: null, closed: [] };
}

/** Put the dock under the first column or under all of them. */
export function setDockSpan(l: ShellLayout, span: "first" | "all"): ShellLayout {
  const { dockSpan: _old, ...rest } = l;
  return span === "all" ? { ...rest, dockSpan: "all" } : rest;
}

// ------------------------------------------------------------- views crossing windows (runtimes)

export interface AbsorbResult { layout: ShellLayout; accepted: number[]; ids: string[] }
const paramsKey = (p: unknown) => { try { return JSON.stringify(p ?? null); } catch { return ""; } };

/**
 * Add transferred views at an edge. Fills free columns up to `maxCols`, then the dock if it is empty; the rest is
 * refused. Never closes an existing view. A view that is already open here (same app, view and params) is accepted
 * and not duplicated. `left` inserts before column 0 (keeping the transfers' order), `right` and `auto` append,
 * `dock` only fills an empty dock, `side` only an empty sidebar panel (one view; the caller checks the view declares
 * that slot). `makeId` names the new items (a runtime window names them after itself).
 */
export function absorb(l: ShellLayout, views: readonly ViewTransfer[], edge: "left" | "right" | "dock" | "side" | "auto", maxCols: Mode, makeId: () => string = newId): AbsorbResult {
  const cap = Math.max(1, Math.min(3, maxCols));
  const hadSizes = columns(l).some((c) => typeof c.size === "number" && c.size > 0);
  const size = hadSizes ? Math.round(average(weights(columns(l))) * 10) / 10 : undefined;
  let cols = columns(l).map(stripCol);
  let rest = l.items.filter((i) => i.slot !== "pane");
  let left = 0;
  const accepted: number[] = [], ids: string[] = [];
  views.forEach((v, k) => {
    if (!v || typeof v.appId !== "string" || typeof v.viewId !== "string" || isTeamFrameReader(v.appId, v.viewId)) return;
    // Docking in the sidebar panel is a request for that place: the same view in a column does not count as "already here".
    const open = [...cols, ...rest].find((i) => (edge !== "side" || i.slot === "sidebar-panel") && i.appId === v.appId && i.viewId === v.viewId && paramsKey(i.params) === paramsKey(v.params));
    if (open) { accepted.push(k); ids.push(open.id); return; }
    const base = { id: makeId(), appId: v.appId, viewId: v.viewId, ...(v.params !== undefined ? { params: v.params } : {}) };
    if (edge === "side") {
      if (rest.some((i) => i.slot === "sidebar-panel")) return;
      rest = [...rest, { ...base, slot: "sidebar-panel" }];
    } else if (edge !== "dock" && cols.length < cap) {
      const item: ViewItem = { ...base, slot: "pane", size };
      cols = edge === "left" ? [...cols.slice(0, left), item, ...cols.slice(left)] : [...cols, item];
      if (edge === "left") left++;
    } else if (!rest.some((i) => i.slot === "dock")) {
      rest = [...rest, { ...base, slot: "dock", size: edge === "dock" && typeof v.size === "number" && v.size >= MIN_DOCK ? v.size : DEFAULT_DOCK }];
    } else return;
    accepted.push(k); ids.push(base.id);
  });
  const mode = Math.max(1, Math.min(3, Math.max(l.mode, cols.length))) as Mode;
  return { layout: accepted.length ? { ...l, mode, items: [...cols, ...rest] } : l, accepted, ids };
}

/** Remove views by id without reporting them as closed (they moved to another window, they were not closed). */
export function release(l: ShellLayout, ids: readonly string[]): ShellLayout {
  let items = l.items.filter((i) => !ids.includes(i.id));
  if (items.length === l.items.length) return l;
  const cols = items.filter((i) => i.slot === "pane").length;
  const mode = cols >= 1 && cols < l.mode ? (cols as Mode) : l.mode;
  if (cols >= 1 && cols === mode) items = items.map((i) => (i.slot === "pane" ? stripCol(i) : i));
  const next: ShellLayout = { ...l, mode, items };
  return items.some((i) => i.slot === "dock") ? next : setDockSpan(next, "first");
}
