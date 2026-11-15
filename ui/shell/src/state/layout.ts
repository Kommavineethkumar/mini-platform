// Pure layout reducer for the shell. No DOM, no signals: everything here is unit-tested.
//
// Model: a workspace layout is an ordered list of *view items*. Items in the "pane" slot are the columns, left to
// right, in array order; at most one item sits in the "dock" slot (under the first column) and at most one in the
// "sidebar-panel" slot. `mode` is how many columns are shown (1, 2 or 3). Items keep their id when they move between
// slots, so a pane's iframe is never remounted by a move.
import type { Layout, Slot } from "@mini/types";

export type ItemSlot = "pane" | "dock" | "sidebar-panel";
export type Mode = 1 | 2 | 3;

export interface ViewItem {
  id: string;
  appId: string;
  viewId: string;
  slot: ItemSlot;
  /** Column: relative width weight. Dock: height in px. */
  size?: number;
  params?: unknown;
}
export interface ShellLayout { mode: Mode; items: ViewItem[] }
export type MoveTarget = { slot: "pane"; index: number } | { slot: "dock" } | { slot: "sidebar-panel" };

/** appId used for pages that belong to the shell itself (settings, library, onboarding …). */
export const CORE = "core";
export const MIN_PANE = 280;
export const MIN_DOCK = 120;
export const DEFAULT_DOCK = 220;
export const PANE_GAP = 8;

let seq = 0;
export const newId = () => `v_${Date.now().toString(36)}${(++seq).toString(36)}${Math.random().toString(36).slice(2, 5)}`;

export const emptyLayout = (mode: Mode = 1): ShellLayout => ({ mode, items: [] });
export const columns = (l: ShellLayout) => l.items.filter((i) => i.slot === "pane");
export const dockOf = (l: ShellLayout) => l.items.find((i) => i.slot === "dock");
export const sidePanelOf = (l: ShellLayout) => l.items.find((i) => i.slot === "sidebar-panel");
export const findItem = (l: ShellLayout, id: string | null | undefined) => (id ? l.items.find((i) => i.id === id) : undefined);
export const isMode = (n: unknown): n is Mode => n === 1 || n === 2 || n === 3;

export interface OpenSpec { appId: string; viewId: string; slot?: Slot; params?: unknown; id?: string; newInstance?: boolean }
export interface OpenOpts {
  focusedId?: string | null;
  index?: number;
  /** "replace": fill a free column or replace the focused one. "beside": add a column (growing the mode up to 3). */
  placement?: "replace" | "beside";
}
export interface Change { layout: ShellLayout; id: string | null; closed: ViewItem[] }

const same = (a: ViewItem, b: { appId: string; viewId: string }) => a.appId === b.appId && a.viewId === b.viewId;

/** Open a view. Re-focuses an existing instance in the same slot unless `newInstance` is set. */
export function openView(l: ShellLayout, spec: OpenSpec, opts: OpenOpts = {}): Change {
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
    const closed = l.items.filter((i) => i.slot === "pane");
    const rest = l.items.filter((i) => i.slot !== "pane");
    return { layout: { mode: 1, items: [item, ...rest] }, id: item.id, closed };
  }
  if (target !== "pane") {
    const prev = l.items.find((i) => i.slot === target);
    const items = [...l.items.filter((i) => i !== prev), target === "dock" ? { ...item, size: prev?.size ?? DEFAULT_DOCK } : item];
    return { layout: { ...l, items }, id: item.id, closed: prev ? [prev] : [] };
  }

  const cols = columns(l);
  let mode = l.mode;
  if (opts.index !== undefined && cols.length < 3) {
    const index = Math.max(0, Math.min(cols.length, opts.index));
    const before = cols[index];
    const items = [...l.items];
    items.splice(before ? items.indexOf(before) : items.length, 0, item);
    return { layout: { mode: Math.max(mode, cols.length + 1) as Mode, items }, id: item.id, closed: [] };
  }
  if (cols.length < mode) return { layout: { ...l, items: [...l.items, item] }, id: item.id, closed: [] };
  if (opts.placement === "beside" && mode < 3) {
    mode = (mode + 1) as Mode;
    return { layout: { mode, items: [...l.items, item] }, id: item.id, closed: [] };
  }
  // Replace the focused column, or the last one when focus is elsewhere.
  const victim = cols.find((c) => c.id === opts.focusedId) ?? cols[cols.length - 1]!;
  const items = l.items.map((i) => (i === victim ? { ...item, size: victim.size } : i));
  return { layout: { ...l, items }, id: item.id, closed: [victim] };
}

/** Close a view. Closing a column in a multi-pane layout shrinks the mode to the number of columns left. */
export function closeView(l: ShellLayout, id: string): Change {
  const victim = findItem(l, id);
  if (!victim) return { layout: l, id: null, closed: [] };
  const items = l.items.filter((i) => i !== victim);
  let mode = l.mode;
  if (victim.slot === "pane") {
    const left = items.filter((i) => i.slot === "pane").length;
    if (left >= 1 && left < mode) mode = left as Mode;
  }
  return { layout: { mode, items }, id: null, closed: [victim] };
}

/** Change the number of columns. Extra columns (rightmost first) are closed and returned. */
export function setMode(l: ShellLayout, mode: Mode): Change {
  const cols = columns(l);
  const drop = cols.slice(mode);
  const items = l.items.filter((i) => !drop.includes(i));
  return { layout: { mode, items }, id: null, closed: drop };
}

/** Move a view to another slot / column. Whatever is in the target is swapped into the source's place. */
export function moveView(l: ShellLayout, id: string, to: MoveTarget): ShellLayout {
  const src = findItem(l, id);
  if (!src) return l;
  const cols = columns(l);

  if (to.slot === "pane") {
    const j = Math.max(0, Math.min(to.index, l.mode - 1));
    if (src.slot === "pane") {
      const from = cols.indexOf(src);
      const jj = Math.min(j, cols.length - 1);
      if (from === jj) return l;
      const order = [...cols];
      [order[from], order[jj]] = [order[jj]!, order[from]!]; // swap the two columns
      let k = 0;
      return { ...l, items: l.items.map((i) => (i.slot === "pane" ? order[k++]! : i)) };
    }
    const occupant = cols[j];
    const moved: ViewItem = { ...src, slot: "pane", size: undefined };
    if (occupant) {
      // src takes occupant's array position as a column; occupant takes src's old slot.
      const back: ViewItem = { ...occupant, slot: src.slot, size: src.slot === "dock" ? src.size ?? DEFAULT_DOCK : undefined };
      return { ...l, items: l.items.map((i) => (i === occupant ? moved : i === src ? back : i)) };
    }
    return { ...l, items: [...l.items.filter((i) => i !== src), moved] };
  }

  // Target is dock or sidebar panel.
  if (src.slot === to.slot) return l;
  const occupant = l.items.find((i) => i.slot === to.slot);
  const moved: ViewItem = { ...src, slot: to.slot, size: to.slot === "dock" ? (occupant?.size ?? DEFAULT_DOCK) : undefined };
  if (!occupant) return { ...l, items: l.items.map((i) => (i === src ? moved : i)) };
  const back: ViewItem = { ...occupant, slot: src.slot, size: src.slot === "dock" ? src.size ?? DEFAULT_DOCK : undefined };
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
  const a = widths[i]!, b = widths[i + 1]!;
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
  return { ...l, items: l.items.map((i) => (map.has(i.id) ? { ...i, size: Math.round(map.get(i.id)! * 10) / 10 } : i)) };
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
export function maxPanesFor(width: number): Mode {
  if (width >= 1280) return 3;
  if (width >= 1100) return 2;
  return 1;
}

/** Drop every view for which `available` is false (e.g. an app was uninstalled). */
export function prune(l: ShellLayout, available: (i: ViewItem) => boolean): ShellLayout {
  const items = l.items.filter(available);
  if (items.length === l.items.length) return l;
  const cols = items.filter((i) => i.slot === "pane").length;
  return { mode: cols >= 1 && cols < l.mode ? (cols as Mode) : l.mode, items };
}

// ------------------------------------------------------------- persistence (host Layout <-> ShellLayout)

export function toLayout(l: ShellLayout): Layout {
  const dock = dockOf(l);
  const side = sidePanelOf(l);
  return {
    mode: String(l.mode) as Layout["mode"],
    panes: columns(l).map((c) => ({ id: c.id, appId: c.appId, viewId: c.viewId, slot: "pane" as Slot, ...(c.size ? { size: c.size } : {}), ...(c.params !== undefined ? { params: c.params } : {}) })),
    dock: dock ? { appId: dock.appId, viewId: dock.viewId, size: dock.size ?? DEFAULT_DOCK, ...(dock.params !== undefined ? { params: dock.params } : {}) } as Layout["dock"] : null,
    sidebarPanel: side ? { appId: side.appId, viewId: side.viewId, ...(side.params !== undefined ? { params: side.params } : {}) } as Layout["sidebarPanel"] : null,
  };
}

/** Tolerant: the host may return nothing, a partial object or stale shapes. */
export function fromLayout(raw: Partial<Layout> | null | undefined): ShellLayout {
  if (!raw || typeof raw !== "object") return emptyLayout();
  const m = Number(raw.mode);
  const mode: Mode = isMode(m) ? m : 1;
  const seen = new Set<string>();
  const uid = (id?: string) => { let x = id && !seen.has(id) ? id : newId(); seen.add(x); return x; };
  const items: ViewItem[] = [];
  for (const p of Array.isArray(raw.panes) ? raw.panes : []) {
    if (!p || typeof p.appId !== "string" || typeof p.viewId !== "string") continue;
    if (items.filter((i) => i.slot === "pane").length >= 3) break;
    items.push({ id: uid(p.id), appId: p.appId, viewId: p.viewId, slot: "pane", size: typeof p.size === "number" ? p.size : undefined, params: p.params });
  }
  const d = raw.dock as (Layout["dock"] & { params?: unknown }) | null | undefined;
  if (d && typeof d.appId === "string" && typeof d.viewId === "string") items.push({ id: uid(), appId: d.appId, viewId: d.viewId, slot: "dock", size: typeof d.size === "number" ? d.size : DEFAULT_DOCK, params: d.params });
  const s = raw.sidebarPanel as (Layout["sidebarPanel"] & { params?: unknown }) | null | undefined;
  if (s && typeof s.appId === "string" && typeof s.viewId === "string") items.push({ id: uid(), appId: s.appId, viewId: s.viewId, slot: "sidebar-panel", params: s.params });
  const cols = items.filter((i) => i.slot === "pane").length;
  return { mode: (Math.max(mode, Math.min(3, cols)) as Mode), items };
}
