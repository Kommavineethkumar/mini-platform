// Split & pane arrangements and saved layouts.
//
// Arrangement presets are fixed shapes (one column, 50/50, 67/33, three columns, a dock under everything …) applied to
// whatever is open. A saved layout is one the person keeps, in one of two kinds:
//   - "structure": the shape alone (columns, their ratios, the dock's height and span), applied to the views now open;
//   - "bundle" ("with apps"): the shape and the views in it. Applying it opens and places every view, reusing a view
//     that is already open (or parked) so its iframe does not reload, and skipping any app no longer installed.
// A saved layout can be pinned to the sidebar (frame/Sidebar.tsx) and is listed in the palette (frame/commands.ts).
// Kept on this device under `mini.savedLayouts.v1`, validated on every read.
//
// The functions above the "signals" line are pure (layouts in, layouts out) and unit tested in savedLayouts.test.ts.
import { computed, signal } from "@preact/signals";
import {
  CORE, DEFAULT_DOCK, MIN_DOCK, columnSlots, columns, dockOf, setMode as lSetMode, sidePanelOf, weights as colWeights, type Mode, type ShellLayout, type ViewItem,
} from "./layout";
import { appById, hooks, itemTitle, layout, maxPanes, newItemId, replaceLayout, slotsOf, toast } from "./store";

// ------------------------------------------------------------------ arrangement presets
export type ArrangementId = "solo" | "split-even" | "split-focus-left" | "split-focus-right" | "triple-even" | "triple-center" | "main-dock" | "split-dock";
export interface ArrangementPreset {
  id: ArrangementId;
  /** The menu's name. */
  label: string;
  /** The preview's caption. */
  short: string;
  mode: Mode;
  /** Relative column widths, one per column. */
  weights: readonly number[];
  /** A bottom dock under every column. */
  dock: boolean;
}

export const ARRANGEMENT_PRESETS: readonly ArrangementPreset[] = [
  { id: "solo", label: "Single stage", short: "Full", mode: 1, weights: [1], dock: false },
  { id: "split-even", label: "Even split (50 / 50)", short: "50/50", mode: 2, weights: [1, 1], dock: false },
  { id: "split-focus-left", label: "Focus left (67 / 33)", short: "67/33", mode: 2, weights: [2, 1], dock: false },
  { id: "split-focus-right", label: "Focus right (33 / 67)", short: "33/67", mode: 2, weights: [1, 2], dock: false },
  { id: "triple-even", label: "Three columns", short: "3 Cols", mode: 3, weights: [1, 1, 1], dock: false },
  { id: "triple-center", label: "Center stage (25 / 50 / 25)", short: "25/50/25", mode: 3, weights: [1, 2, 1], dock: false },
  { id: "main-dock", label: "Main + bottom dock", short: "Main + Dock", mode: 1, weights: [1], dock: true },
  { id: "split-dock", label: "Split + bottom dock", short: "Split + Dock", mode: 2, weights: [1, 1], dock: true },
];
export const presetById = (id: string) => ARRANGEMENT_PRESETS.find((p) => p.id === id);

/** What an arrangement needs from the shell: how many columns fit, and whether a view may sit in the dock. */
export interface ArrangeEnv { maxCols: Mode; canDock: (item: ViewItem) => boolean }
export interface Arranged { layout: ShellLayout; closed: ViewItem[] }

const round3 = (n: number) => Math.round(n * 1000) / 1000;
/** Weights scaled so they add up to the number of columns (a stable, comparable form). */
export function normalizeWeights(ws: readonly number[]): number[] {
  const sum = ws.reduce((a, b) => a + b, 0);
  if (!ws.length || !(sum > 0)) return ws.map(() => 1);
  return ws.map((w) => round3((w / sum) * ws.length));
}

/** The weights of the `n` visible column slots of `l` (an empty slot takes the average, as the grid draws it). */
export function slotWeights(l: ShellLayout, n: Mode): number[] {
  const all = columns(l);
  const ws = colWeights(all);
  const avg = ws.length ? ws.reduce((a, b) => a + b, 0) / ws.length : 1;
  const byId = new Map(all.map((c, k) => [c.id, ws[k] ?? avg]));
  return columnSlots(l, n).map((c) => (c ? byId.get(c.id) ?? avg : avg));
}

/**
 * Give `l` a shape: `mode` columns at `weights`, optionally with a dock. Columns that no longer fit are closed (they reach
 * recents like any closed view), except that a shape with a dock and no docked view yet moves the first of them, or the
 * last column, into the dock instead.
 */
export function shapeLayout(l: ShellLayout, shape: { mode: Mode; weights: readonly number[]; dock?: { size?: number; span: "first" | "all" } | null }, env: ArrangeEnv): Arranged {
  const mode = Math.max(1, Math.min(shape.mode, env.maxCols)) as Mode;
  let base = l;
  // Dock first, so a column on its way out can become the docked view instead of being closed.
  if (shape.dock && !dockOf(base)) {
    const cols = columns(base);
    const spare = cols.slice(mode).find(env.canDock);
    if (spare) base = { ...base, items: base.items.map((i) => (i === spare ? stripCol({ ...i, slot: "dock", size: shape.dock!.size ?? DEFAULT_DOCK }) : i)) };
  }
  const r = lSetMode(base, mode);
  let next = r.layout;
  // Weights onto the visible slots (the ratios only matter among the columns on screen).
  const slots = columnSlots(next, mode);
  const ws = shape.weights.length === mode ? shape.weights : Array.from({ length: mode }, () => 1);
  const even = ws.every((w) => Math.abs(w - ws[0]!) < 1e-6);
  const sizeOf = new Map<string, number | undefined>();
  slots.forEach((c, k) => { if (c) sizeOf.set(c.id, even ? undefined : round3(ws[k]!)); });
  next = { ...next, items: next.items.map((i) => (i.slot === "pane" && sizeOf.has(i.id) ? withSize(i, sizeOf.get(i.id)) : i)) };
  if (shape.dock) {
    const d = dockOf(next);
    if (d && shape.dock.size) next = { ...next, items: next.items.map((i) => (i === d ? { ...i, size: Math.max(MIN_DOCK, Math.round(shape.dock!.size!)) } : i)) };
    next = withSpan(next, shape.dock.span);
  }
  return { layout: next, closed: r.closed };
}

/** Apply an arrangement preset to `l`. */
export function arrangeLayout(l: ShellLayout, p: ArrangementPreset, env: ArrangeEnv): Arranged {
  return shapeLayout(l, { mode: p.mode, weights: p.weights, dock: p.dock ? { span: "all" } : null }, env);
}

/** The preset `l` is in now, if any: same columns on screen, same ratios, a dock exactly when the preset has one. */
export function matchArrangement(l: ShellLayout, maxCols: Mode): ArrangementId | null {
  const n = Math.min(l.mode, maxCols) as Mode;
  const ws = normalizeWeights(slotWeights(l, n));
  const dock = dockOf(l);
  for (const p of ARRANGEMENT_PRESETS) {
    if (p.mode !== n || p.dock !== !!dock || (p.dock && n > 1 && l.dockSpan !== "all")) continue;
    if (sameWeights(ws, normalizeWeights(p.weights))) return p.id;
  }
  return null;
}

const sameWeights = (a: readonly number[], b: readonly number[]) => a.length === b.length && a.every((w, k) => Math.abs(w - b[k]!) < 0.04);
const stripCol = (i: ViewItem): ViewItem => { if (i.col === undefined) return i; const { col: _c, ...rest } = i; return rest; };
const withSize = (i: ViewItem, size: number | undefined): ViewItem => { if (size !== undefined) return { ...i, size }; const { size: _s, ...rest } = i; return rest; };
function withSpan(l: ShellLayout, span: "first" | "all"): ShellLayout {
  const { dockSpan: _d, ...rest } = l;
  return span === "all" ? { ...rest, dockSpan: "all" } : rest;
}

// ------------------------------------------------------------------ saved layouts
export type SavedLayoutKind = "structure" | "bundle";
export interface SavedPane { col: number; appId: string; viewId: string; size?: number; params?: unknown }
export interface SavedDock { size: number; span: "first" | "all"; appId?: string; viewId?: string; params?: unknown }
export interface SavedSidePanel { appId: string; viewId: string; params?: unknown }
export interface SavedLayout {
  id: string;
  name: string;
  kind: SavedLayoutKind;
  pinned: boolean;
  mode: Mode;
  /** Relative widths of the columns on screen (normalised to add up to `mode`). */
  weights: number[];
  /** Bundle: the views in their columns. */
  panes?: SavedPane[];
  dock?: SavedDock;
  /** Bundle: the sidebar panel's view. */
  sidePanel?: SavedSidePanel;
  createdAt: number;
  updatedAt: number;
}

export const SAVED_LAYOUTS_KEY = "mini.savedLayouts.v1";
export const MAX_SAVED_LAYOUTS = 40;
export const MAX_NAME = 60;
const MAX_PARAMS = 4096;

/** View params kept only when they are plain JSON of a sensible size (they are stored on this device). */
function cleanParams(p: unknown): unknown {
  if (p === undefined || p === null) return undefined;
  try {
    const s = JSON.stringify(p);
    return s && s.length <= MAX_PARAMS ? JSON.parse(s) : undefined;
  } catch { return undefined; }
}
const withParams = <T extends object>(o: T, p: unknown): T => { const c = cleanParams(p); return c === undefined ? o : { ...o, params: c }; };

/** Turn the arrangement on screen into a saved layout. `includeApps` keeps the views (a bundle). */
export function captureLayout(l: ShellLayout, maxCols: Mode, o: { id: string; name: string; includeApps: boolean; pinned: boolean; now: number; createdAt?: number }): SavedLayout {
  const mode = Math.max(1, Math.min(l.mode, maxCols)) as Mode;
  const ws = normalizeWeights(slotWeights(l, mode));
  const d = dockOf(l);
  const out: SavedLayout = {
    id: o.id, name: cleanName(o.name) || "Layout", kind: o.includeApps ? "bundle" : "structure", pinned: o.pinned, mode, weights: ws,
    createdAt: o.createdAt ?? o.now, updatedAt: o.now,
  };
  if (d) out.dock = { size: Math.max(MIN_DOCK, Math.round(d.size ?? DEFAULT_DOCK)), span: l.dockSpan === "all" ? "all" : "first" };
  if (o.includeApps) {
    out.panes = columnSlots(l, mode).flatMap((c, col) => (c ? [withParams<SavedPane>({ col, appId: c.appId, viewId: c.viewId, size: ws[col] }, c.params)] : []));
    if (d && out.dock) out.dock = withParams<SavedDock>({ ...out.dock, appId: d.appId, viewId: d.viewId }, d.params);
    const side = sidePanelOf(l);
    if (side) out.sidePanel = withParams<SavedSidePanel>({ appId: side.appId, viewId: side.viewId }, side.params);
  }
  return out;
}

/** What applying a bundle needs from the shell. */
export interface BundleEnv extends ArrangeEnv {
  /** The view still exists (the app is installed and enabled, and has that view). */
  available: (appId: string, viewId: string) => boolean;
  /** A parked frame that can take this view (state/frames.ts), so it shows without reloading. */
  reuse: (appId: string, viewId: string) => string | undefined;
  makeId: () => string;
}
export interface BundleResult extends Arranged { focus: string | null; skipped: string[] }

/**
 * The layout a bundle makes from `l`: its views in its columns at its ratios, its dock and sidebar panel. A view already
 * open in `l` with the same app and view is moved, not reopened (its id, and so its iframe, stays); the rest of `l`'s
 * columns and dock are closed. The sidebar panel stays unless the bundle has one. Unavailable views are skipped (their
 * app ids are returned in `skipped`).
 */
export function bundleLayout(l: ShellLayout, s: SavedLayout, env: BundleEnv): BundleResult {
  const mode = Math.max(1, Math.min(s.mode, env.maxCols)) as Mode;
  const used = new Set<string>();
  const skipped: string[] = [];
  const pick = (appId: string, viewId: string, slot: ViewItem["slot"]): { id: string; open?: ViewItem } => {
    const same = l.items.filter((i) => i.appId === appId && i.viewId === viewId && !used.has(i.id));
    const open = same.find((i) => i.slot === slot) ?? same[0];
    const id = open?.id ?? (appId !== CORE ? env.reuse(appId, viewId) : undefined) ?? env.makeId();
    used.add(id);
    return { id, open };
  };
  const ok = (appId: string, viewId: string) => { const y = appId === CORE || env.available(appId, viewId); if (!y && !skipped.includes(appId)) skipped.push(appId); return y; };

  const slots: (ViewItem | null)[] = Array.from({ length: mode }, () => null);
  const ws = s.weights.length === s.mode ? s.weights : Array.from({ length: s.mode }, () => 1);
  const even = ws.slice(0, mode).every((w) => Math.abs(w - ws[0]!) < 1e-6);
  for (const p of [...(s.panes ?? [])].sort((a, b) => a.col - b.col)) {
    if (p.col >= mode || slots[p.col] || !ok(p.appId, p.viewId)) continue;
    const { id, open } = pick(p.appId, p.viewId, "pane");
    const item: ViewItem = { id, appId: p.appId, viewId: p.viewId, slot: "pane", ...(open ? (open.params !== undefined ? { params: open.params } : {}) : p.params !== undefined ? { params: p.params } : {}) };
    slots[p.col] = even ? item : { ...item, size: round3(ws[p.col] ?? 1) };
  }
  // Sparse splits keep each view in its column (layout.ts `col`); dense ones need no column marks.
  const sparse = slots.some((c, k) => c && slots.slice(0, k).some((x) => !x));
  const panes = slots.flatMap((c, k) => (c ? [sparse ? { ...c, col: k as 0 | 1 | 2 } : c] : []));

  let dock: ViewItem | undefined;
  if (s.dock?.appId && s.dock.viewId && ok(s.dock.appId, s.dock.viewId)) {
    const { id, open } = pick(s.dock.appId, s.dock.viewId, "dock");
    dock = { id, appId: s.dock.appId, viewId: s.dock.viewId, slot: "dock", size: Math.max(MIN_DOCK, s.dock.size), ...((open ? open.params : s.dock.params) !== undefined ? { params: open ? open.params : s.dock.params } : {}) };
  }
  let side = sidePanelOf(l);
  if (s.sidePanel && ok(s.sidePanel.appId, s.sidePanel.viewId)) {
    const { id, open } = pick(s.sidePanel.appId, s.sidePanel.viewId, "sidebar-panel");
    side = { id, appId: s.sidePanel.appId, viewId: s.sidePanel.viewId, slot: "sidebar-panel", ...((open ? open.params : s.sidePanel.params) !== undefined ? { params: open ? open.params : s.sidePanel.params } : {}) };
  } else if (side && used.has(side.id)) side = undefined; // the old panel's view moved into a column

  const items = [...panes, ...(dock ? [dock] : []), ...(side ? [side] : [])];
  const keep = new Set(items.map((i) => i.id));
  const closed = l.items.filter((i) => !keep.has(i.id));
  if (!panes.length && !dock) return { layout: l, closed: [], focus: null, skipped };
  const next = withSpan({ mode, items }, s.dock?.span ?? "first");
  return { layout: next, closed, focus: panes[0]?.id ?? dock?.id ?? null, skipped };
}

/** A saved layout applied to `l`: a bundle's views, or a structure's shape on what is open. */
export function savedLayoutFor(l: ShellLayout, s: SavedLayout, env: BundleEnv): BundleResult {
  if (s.kind === "bundle") return bundleLayout(l, s, env);
  const r = shapeLayout(l, { mode: s.mode, weights: s.weights, dock: s.dock ?? null }, env);
  return { ...r, focus: null, skipped: [] };
}

/** Is `l` what `s` makes: the same shape, and for a bundle the same views in the same columns. */
export function matchesSaved(l: ShellLayout, s: SavedLayout, maxCols: Mode): boolean {
  const n = Math.min(l.mode, maxCols) as Mode;
  if (n !== Math.min(s.mode, maxCols)) return false;
  if (!sameWeights(normalizeWeights(slotWeights(l, n)), normalizeWeights(s.weights.slice(0, n)))) return false;
  const d = dockOf(l);
  if (!!d !== !!s.dock) return false;
  if (d && s.dock && n > 1 && (l.dockSpan === "all") !== (s.dock.span === "all")) return false;
  if (s.kind === "structure") return true;
  const slots = columnSlots(l, n);
  const want = (s.panes ?? []).filter((p) => p.col < n);
  if (want.length !== slots.filter(Boolean).length) return false;
  if (!want.every((p) => slots[p.col]?.appId === p.appId && slots[p.col]?.viewId === p.viewId)) return false;
  return !s.dock?.appId || (d?.appId === s.dock.appId && d.viewId === s.dock.viewId);
}

// ------------------------------------------------------------------ names
export const cleanName = (s: string) => s.replace(/\s+/g, " ").trim().slice(0, MAX_NAME);
const pctLabel = (ws: readonly number[]) => { const sum = ws.reduce((a, b) => a + b, 0) || 1; return ws.map((w) => Math.round((w / sum) * 100)).join("/"); };

/** A short description of a shape: "Full", "50/50", "25/50/25", with "+ Dock". */
export function shapeLabel(s: { mode: Mode; weights: readonly number[]; dock?: unknown }): string {
  const base = s.mode === 1 ? "Full" : pctLabel(s.weights);
  return s.dock ? `${base} + Dock` : base;
}

/** A name for the arrangement on screen: its apps ("Agent + Notes"), or its shape ("Focus 67/33"). */
export function suggestName(l: ShellLayout, maxCols: Mode, title: (i: ViewItem) => string, includeApps: boolean, taken: readonly string[] = []): string {
  const n = Math.min(l.mode, maxCols) as Mode;
  const shown = [...columnSlots(l, n).filter((c): c is ViewItem => !!c), ...(dockOf(l) ? [dockOf(l)!] : [])];
  const names = [...new Set(shown.map(title))];
  let base: string;
  if (includeApps && names.length) base = names.slice(0, 3).join(" + ");
  else {
    const ws = slotWeights(l, n);
    const uneven = ws.some((w) => Math.abs(w - ws[0]!) > 1e-6);
    base = n === 1 ? (dockOf(l) ? "Main + Dock" : "Single stage") : `${uneven ? "Focus" : "Split"} ${shapeLabel({ mode: n, weights: ws, dock: dockOf(l) })}`;
  }
  base = cleanName(base) || "Layout";
  const lower = new Set(taken.map((t) => t.toLowerCase()));
  if (!lower.has(base.toLowerCase())) return base;
  for (let k = 2; ; k++) { const c = `${base} ${k}`; if (!lower.has(c.toLowerCase())) return c; }
}

// ------------------------------------------------------------------ validation (everything read from storage)
const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);
const str = (v: unknown, max = 200): string | null => (typeof v === "string" && v.trim() && v.length <= max ? v : null);
const num = (v: unknown): number | null => (typeof v === "number" && Number.isFinite(v) ? v : null);

function parsePane(v: unknown, mode: Mode): SavedPane | null {
  if (!isObj(v)) return null;
  const col = num(v.col), appId = str(v.appId), viewId = str(v.viewId);
  if (col === null || !Number.isInteger(col) || col < 0 || col >= mode || !appId || !viewId) return null;
  const size = num(v.size);
  return withParams<SavedPane>({ col, appId, viewId, ...(size !== null && size > 0 ? { size: round3(size) } : {}) }, v.params);
}

/** One stored layout, or null when it is not one. */
export function parseSavedLayout(v: unknown): SavedLayout | null {
  if (!isObj(v)) return null;
  const id = str(v.id, 64), name = typeof v.name === "string" ? cleanName(v.name) : "";
  const mode = v.mode === 1 || v.mode === 2 || v.mode === 3 ? v.mode : null;
  if (!id || !name || !mode || (v.kind !== "structure" && v.kind !== "bundle")) return null;
  const rawW = Array.isArray(v.weights) ? v.weights.map(num) : [];
  const weights = rawW.length === mode && rawW.every((w): w is number => w !== null && w > 0) ? normalizeWeights(rawW) : Array.from({ length: mode }, () => 1);
  const now = Date.now();
  const out: SavedLayout = {
    id, name, kind: v.kind, pinned: v.pinned === true, mode, weights,
    createdAt: num(v.createdAt) ?? now, updatedAt: num(v.updatedAt) ?? num(v.createdAt) ?? now,
  };
  if (isObj(v.dock)) {
    const size = num(v.dock.size);
    const dock: SavedDock = { size: Math.max(MIN_DOCK, Math.min(4000, Math.round(size ?? DEFAULT_DOCK))), span: v.dock.span === "all" ? "all" : "first" };
    const appId = str(v.dock.appId), viewId = str(v.dock.viewId);
    out.dock = v.kind === "bundle" && appId && viewId ? withParams<SavedDock>({ ...dock, appId, viewId }, v.dock.params) : dock;
  }
  if (v.kind === "bundle") {
    const seen = new Set<number>();
    out.panes = (Array.isArray(v.panes) ? v.panes : []).map((p) => parsePane(p, mode)).filter((p): p is SavedPane => !!p && !seen.has(p.col) && !!seen.add(p.col));
    if (isObj(v.sidePanel)) {
      const appId = str(v.sidePanel.appId), viewId = str(v.sidePanel.viewId);
      if (appId && viewId) out.sidePanel = withParams<SavedSidePanel>({ appId, viewId }, v.sidePanel.params);
    }
    if (!out.panes.length && !out.dock?.appId) return null; // a bundle with no view left is no bundle
  }
  return out;
}

/** The stored list: valid entries only, unique ids, at most MAX_SAVED_LAYOUTS. */
export function parseSavedLayouts(raw: unknown): SavedLayout[] {
  if (!Array.isArray(raw)) return [];
  const ids = new Set<string>();
  const out: SavedLayout[] = [];
  for (const v of raw) {
    const s = parseSavedLayout(v);
    if (!s || ids.has(s.id)) continue;
    ids.add(s.id);
    out.push(s);
    if (out.length >= MAX_SAVED_LAYOUTS) break;
  }
  return out;
}

// ------------------------------------------------------------------ signals and actions (the shell's side)

const ls = typeof localStorage === "undefined" ? undefined : localStorage;
function load(): SavedLayout[] {
  try { const v = ls?.getItem(SAVED_LAYOUTS_KEY); return v ? parseSavedLayouts(JSON.parse(v)) : []; } catch { return []; }
}

/** Every saved layout, newest first as saved. */
export const savedLayouts = signal<SavedLayout[]>(load());
/** The ones pinned to the sidebar. */
export const pinnedLayouts = computed(() => savedLayouts.value.filter((s) => s.pinned));
/** The saved layout the screen shows now (the first that matches), or null. */
export const activeSavedLayoutId = computed(() => savedLayouts.value.find((s) => matchesSaved(layout.value, s, maxPanes.value))?.id ?? null);
/** Is the screen showing what `s` makes (rows of the picker and the sidebar light up). */
export const isLayoutActive = (s: SavedLayout) => matchesSaved(layout.value, s, maxPanes.value);
/** The arrangement preset the screen shows now, or null. */
export const activeArrangement = computed(() => matchArrangement(layout.value, maxPanes.value));

function persist(next: SavedLayout[]) {
  savedLayouts.value = next;
  try { ls?.setItem(SAVED_LAYOUTS_KEY, JSON.stringify(next)); } catch { /* private mode or full: kept for this session */ }
}
// Another window of this app saved or pinned a layout: follow it.
if (typeof window !== "undefined") {
  window.addEventListener("storage", (e) => { if (e.key === SAVED_LAYOUTS_KEY) savedLayouts.value = load(); });
}

const canDock = (i: ViewItem) => slotsOf(i).includes("dock");
const env = (): BundleEnv => ({
  maxCols: maxPanes.value,
  canDock,
  available: (appId, viewId) => { const a = appById.value.get(appId); return !!a && a.enabled !== false && a.manifest.views.some((v) => v.id === viewId); },
  reuse: (appId, viewId) => hooks.reuseFrame(appId, viewId),
  makeId: newItemId,
});
const newLayoutId = () => `lay_${Date.now().toString(36)}${Math.random().toString(36).slice(2, 7)}`;
const appTitle = (i: ViewItem) => itemTitle(i).app;

/** Apply an arrangement preset to what is open. False when it cannot apply here (too narrow for its columns). */
export function applyArrangement(id: ArrangementId): boolean {
  const p = presetById(id);
  if (!p || p.mode > maxPanes.value) return false;
  const r = arrangeLayout(layout.value, p, env());
  replaceLayout(r.layout, r.closed);
  return true;
}

/** Keep the arrangement on screen. Returns the saved layout. */
export function saveCurrentLayout(o: { name?: string; includeApps?: boolean; pinned?: boolean } = {}): SavedLayout {
  const includeApps = o.includeApps ?? columns(layout.value).length > 0;
  const name = cleanName(o.name ?? "") || suggestName(layout.value, maxPanes.value, appTitle, includeApps, savedLayouts.value.map((s) => s.name));
  const s = captureLayout(layout.value, maxPanes.value, { id: newLayoutId(), name, includeApps: includeApps && layout.value.items.length > 0, pinned: !!o.pinned, now: Date.now() });
  persist([s, ...savedLayouts.value].slice(0, MAX_SAVED_LAYOUTS));
  return s;
}

/** Apply a saved layout. False when it is gone or nothing of it can be shown. */
export function applySavedLayout(id: string): boolean {
  const s = savedLayouts.value.find((x) => x.id === id);
  if (!s) return false;
  const r = savedLayoutFor(layout.value, s, env());
  if (r.layout === layout.value && s.kind === "bundle") { toast(`Nothing in “${s.name}” can be opened here.`, { icon: "warn" }); return false; }
  replaceLayout(r.layout, r.closed, r.focus);
  if (r.skipped.length) toast(`${r.skipped.length === 1 ? "One app" : `${r.skipped.length} apps`} in “${s.name}” ${r.skipped.length === 1 ? "is" : "are"} not installed here and ${r.skipped.length === 1 ? "was" : "were"} skipped.`, { icon: "warn" });
  return true;
}

const edit = (id: string, f: (s: SavedLayout) => SavedLayout | null) => {
  const cur = savedLayouts.value;
  if (!cur.some((s) => s.id === id)) return false;
  persist(cur.flatMap((s) => { if (s.id !== id) return [s]; const n = f(s); return n ? [n] : []; }));
  return true;
};
/** Pin to the sidebar, or unpin. */
export const togglePinLayout = (id: string) => edit(id, (s) => ({ ...s, pinned: !s.pinned, updatedAt: Date.now() }));
/** Replace a saved layout with what is on screen, keeping its name, kind and pin. */
export const updateSavedLayout = (id: string) => edit(id, (s) => captureLayout(layout.value, maxPanes.value, { id: s.id, name: s.name, includeApps: s.kind === "bundle" && layout.value.items.length > 0, pinned: s.pinned, now: Date.now(), createdAt: s.createdAt }));
export const renameSavedLayout = (id: string, name: string) => { const n = cleanName(name); return !!n && edit(id, (s) => ({ ...s, name: n, updatedAt: Date.now() })); };
export const deleteSavedLayout = (id: string) => edit(id, () => null);

/** How many views a saved layout opens. */
export const appCount = (s: SavedLayout) => (s.panes?.length ?? 0) + (s.dock?.appId ? 1 : 0) + (s.sidePanel ? 1 : 0);
/** A one-line hint for a saved layout: "3 apps · 50/50 + Dock" or "Layout · 67/33". */
export const layoutHint = (s: SavedLayout) => `${s.kind === "bundle" ? `${appCount(s)} app${appCount(s) === 1 ? "" : "s"}` : "Layout"} · ${shapeLabel(s)}`;
