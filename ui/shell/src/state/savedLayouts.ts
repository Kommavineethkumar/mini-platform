// Split & pane arrangements and saved layouts.
//
// Arrangement presets are fixed shapes (one column, 50/50, 67/33, three columns, a dock under everything …) applied to
// whatever is open. A saved layout is one the person keeps, in one of two kinds:
//   - "structure": the shape alone (columns, their ratios, the dock's height and span), applied to the views now open;
//   - "bundle" ("with apps"): the shape and the views in it. Applying it opens and places every view, reusing a view
//     that is already open (or parked) so its iframe does not reload, and skipping any app no longer installed.
//   - "recipe": a workspace's shape, to start again for a different input (another PR). It keeps the shape and which
//     apps and views sit where, and never any view params: no tab URLs, file paths, sessions, conversations or secrets.
//     It is launched into a fresh workspace (`launchRecipe`), never applied over the one on screen. A web address or a
//     command comes only from the launch input and is shown for confirmation first; a command is never run, only offered.
// A saved layout can be pinned to the sidebar (frame/Sidebar.tsx) and is listed in the palette (frame/commands.ts).
// Kept on this device under `mini.savedLayouts.v1`, validated on every read.
//
// The functions above the "signals" line are pure (layouts in, layouts out) and unit tested in savedLayouts.test.ts.
import * as MINI from "@mini/types/appIds";
import { computed, signal } from "@preact/signals";
import { cleanBase, cleanDashboardPart, cleanShellPart, type DashboardPart, type LayoutBase, type ShellPart } from "@mini/types/layoutBundle";
import {
  CORE, DEFAULT_DOCK, MIN_DOCK, columnSlots, columns, dockOf, emptyLayout, setMode as lSetMode, sidePanelOf, weights as colWeights, type Mode, type ShellLayout, type ViewItem,
} from "./layout";
import { api } from "../api/client";
import { restingParams } from "./agentHandoff";
import { keepDamaged } from "./keepDamaged";
import { sameLayout } from "./layoutHistory";
import { noteRestore } from "./restoreFocus";
import { appliedSummary } from "./resumeModel";
import {
  appById, hooks, itemTitle, layout, layoutHistory, maxPanes, newItemId, refreshContexts, replaceLayout, slotsOf, switchContext, failToast, toast, undoLayout, writeWorkspaceLayout,
} from "./store";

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
  { id: "solo", label: "One view", short: "One", mode: 1, weights: [1], dock: false },
  { id: "split-even", label: "Two equal halves (50 / 50)", short: "Halves", mode: 2, weights: [1, 1], dock: false },
  { id: "split-focus-left", label: "Wide left (67 / 33)", short: "Wide left", mode: 2, weights: [2, 1], dock: false },
  { id: "split-focus-right", label: "Wide right (33 / 67)", short: "Wide right", mode: 2, weights: [1, 2], dock: false },
  { id: "triple-even", label: "Three equal columns", short: "Thirds", mode: 3, weights: [1, 1, 1], dock: false },
  { id: "triple-center", label: "Wide middle (25 / 50 / 25)", short: "Wide middle", mode: 3, weights: [1, 2, 1], dock: false },
  { id: "main-dock", label: "One view and one below", short: "One + below", mode: 1, weights: [1], dock: true },
  { id: "split-dock", label: "Two views and one below", short: "Two + below", mode: 2, weights: [1, 1], dock: true },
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
  const even = ws.every((w) => Math.abs(w - ws[0]) < 1e-6);
  const sizeOf = new Map<string, number | undefined>();
  slots.forEach((c, k) => { if (c) sizeOf.set(c.id, even ? undefined : round3(ws[k])); });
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

const sameWeights = (a: readonly number[], b: readonly number[]) => a.length === b.length && a.every((w, k) => Math.abs(w - b[k]) < 0.04);
const stripCol = (i: ViewItem): ViewItem => { if (i.col === undefined) return i; const { col: _c, ...rest } = i; return rest; };
const withSize = (i: ViewItem, size: number | undefined): ViewItem => { if (size !== undefined) return { ...i, size }; const { size: _s, ...rest } = i; return rest; };
function withSpan(l: ShellLayout, span: "first" | "all"): ShellLayout {
  const { dockSpan: _d, ...rest } = l;
  return span === "all" ? { ...rest, dockSpan: "all" } : rest;
}

// ------------------------------------------------------------------ saved layouts
export type SavedLayoutKind = "structure" | "bundle" | "recipe";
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
  /** Bundle and recipe: the views in their columns (a recipe's never carry params). */
  panes?: SavedPane[];
  dock?: SavedDock;
  /** Bundle and recipe: the sidebar panel's view. */
  sidePanel?: SavedSidePanel;
  createdAt: number;
  updatedAt: number;
  // A copy of a shared or team layout (state/sharedLayouts.ts) also carries its other parts:
  /** Sidebar, top bar and app regions (the layout editor's overrides), applied as "My layout" with an Undo. */
  look?: ShellPart;
  /** The Dashboard's widgets and sizes. */
  dashboard?: DashboardPart;
  /** The copy has no panes of its own: applying it leaves the panes on screen as they are. */
  lookOnly?: true;
  /** A clone of a team layout: where it came from, so it can be proposed back. */
  base?: LayoutBase;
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
/** An app or view id as apps declare them. A recipe keeps a view only when both ids look like this (never a URL or path). */
const SAFE_ID = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/;
const safeView = (appId: string, viewId: string) => SAFE_ID.test(appId) && SAFE_ID.test(viewId);
/** How a kind keeps a view: a bundle with its params, a recipe without them (and only with plain ids). */
const keepView = <T extends { appId: string; viewId: string }>(kind: SavedLayoutKind, o: T, p: unknown): T | null =>
  kind === "recipe" ? (safeView(o.appId, o.viewId) ? o : null) : withParams(o, restingParams(o.appId, p));

/** Turn the arrangement on screen into a saved layout: its shape (structure), with its views (bundle), or with its views and no params (recipe). */
export function captureLayout(l: ShellLayout, maxCols: Mode, o: { id: string; name: string; kind: SavedLayoutKind; pinned: boolean; now: number; createdAt?: number }): SavedLayout {
  const mode = Math.max(1, Math.min(l.mode, maxCols)) as Mode;
  const ws = normalizeWeights(slotWeights(l, mode));
  const d = dockOf(l);
  const out: SavedLayout = {
    id: o.id, name: cleanName(o.name) || "Layout", kind: o.kind, pinned: o.pinned, mode, weights: ws,
    createdAt: o.createdAt ?? o.now, updatedAt: o.now,
  };
  if (d) out.dock = { size: Math.max(MIN_DOCK, Math.round(d.size ?? DEFAULT_DOCK)), span: l.dockSpan === "all" ? "all" : "first" };
  if (o.kind !== "structure") {
    out.panes = columnSlots(l, mode).flatMap((c, col) => { const p = c && keepView<SavedPane>(o.kind, { col, appId: c.appId, viewId: c.viewId, size: ws[col] }, c.params); return p ? [p] : []; });
    const dv = d && out.dock && keepView(o.kind, { ...out.dock, appId: d.appId, viewId: d.viewId }, d.params);
    if (dv) out.dock = dv;
    const side = sidePanelOf(l);
    const sv = side && keepView<SavedSidePanel>(o.kind, { appId: side.appId, viewId: side.viewId }, side.params);
    if (sv) out.sidePanel = sv;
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
  const even = ws.slice(0, mode).every((w) => Math.abs(w - ws[0]) < 1e-6);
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

/** A saved layout applied to `l`: a bundle's (or recipe's) views, or a structure's shape on what is open. */
export function savedLayoutFor(l: ShellLayout, s: SavedLayout, env: BundleEnv): BundleResult {
  if (s.kind !== "structure") return bundleLayout(l, s, env);
  const r = shapeLayout(l, { mode: s.mode, weights: s.weights, dock: s.dock ?? null }, env);
  return { ...r, focus: null, skipped: [] };
}

/** Is `l` what `s` makes: the same shape, and for a bundle the same views in the same columns. */
export function matchesSaved(l: ShellLayout, s: SavedLayout, maxCols: Mode): boolean {
  if (s.lookOnly) return false; // a copy of a look has no panes to match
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

// ------------------------------------------------------------------ recipes
/** The app a recipe's web address opens in. */
export const BROWSER_APP = MINI.browser;
const MAX_COMMAND = 500;

/** What the person gives when launching a recipe. Only these become a URL to open or a command to offer. */
export interface RecipeInput { workspace: string; url?: string; command?: string }
/** What a launch would do, shown for confirmation before anything happens. `problems` non-empty means it cannot launch. */
export interface RecipePlan {
  recipeId: string;
  workspace: string;
  /** The fresh workspace's layout: the recipe's views at its shape, the address (if any) in its Browser. */
  layout: ShellLayout;
  /** Ids of the apps that open, in order. */
  apps: string[];
  /** Ids of the recipe's apps that are not installed here (left out). */
  skipped: string[];
  url: string | null;
  /** Offered after launch to copy into a terminal. Never run. */
  command: string | null;
  problems: string[];
}

/** A web address the Browser can open (http or https, with no user name or password in it), or null. */
function webUrl(s: string): string | null {
  try { const u = new URL(s); return (u.protocol === "http:" || u.protocol === "https:") && !u.username && !u.password ? u.href : null; } catch { return null; }
}

/**
 * Plan launching recipe `s` for `input` into a fresh, empty workspace. Pure: nothing is created or opened here. Views are
 * placed as in `bundleLayout` on an empty layout (never reusing a frame of the workspace on screen) and carry no params,
 * except the Browser, which gets the address the person typed.
 */
export function planRecipe(s: SavedLayout, input: RecipeInput, env: BundleEnv): RecipePlan {
  const problems: string[] = [];
  const workspace = cleanName(input.workspace);
  if (!workspace) problems.push("Give the new workspace a name.");
  const rawUrl = (input.url ?? "").trim();
  const url = rawUrl ? webUrl(rawUrl) : null;
  if (rawUrl && !url) problems.push("The address must start with http:// or https:// and carry no user name or password.");
  const rawCmd = (input.command ?? "").trim();
  if (/[\r\n]/.test(rawCmd)) problems.push("The command must be a single line.");
  else if (rawCmd.length > MAX_COMMAND) problems.push(`The command must be at most ${MAX_COMMAND} characters.`);
  const command = rawCmd && !problems.some((p) => p.startsWith("The command")) ? rawCmd : null;

  const bare: SavedLayout = {
    ...s, kind: "recipe",
    panes: s.panes?.map(({ params: _p, ...p }) => p),
    ...(s.dock ? { dock: (({ params: _p, ...d }) => d)(s.dock) } : {}),
    ...(s.sidePanel ? { sidePanel: { appId: s.sidePanel.appId, viewId: s.sidePanel.viewId } } : {}),
  };
  const r = bundleLayout(emptyLayout(), bare, { ...env, reuse: () => undefined });
  let items = r.layout.items;
  if (!items.length) problems.push(`None of the apps in “${s.name}” are installed here.`);
  if (url) {
    const target = items.find((i) => i.appId === BROWSER_APP && i.slot === "pane") ?? items.find((i) => i.appId === BROWSER_APP);
    if (!target) problems.push(r.skipped.includes(BROWSER_APP) ? "The Browser is not installed here, so the address cannot open." : `“${s.name}” has no Browser to open the address in.`);
    else items = items.map((i) => (i === target ? { ...i, params: { url } } : i));
  }
  return {
    recipeId: s.id, workspace, layout: { ...r.layout, items }, apps: items.map((i) => i.appId), skipped: r.skipped,
    url: url && items.some((i) => i.appId === BROWSER_APP) ? url : null, command, problems,
  };
}

// ------------------------------------------------------------------ names
export const cleanName = (s: string) => s.replace(/\s+/g, " ").trim().slice(0, MAX_NAME);
const pctLabel = (ws: readonly number[]) => { const sum = ws.reduce((a, b) => a + b, 0) || 1; return ws.map((w) => Math.round((w / sum) * 100)).join("/"); };

/** A short description of a shape: "One view", "50/50", "25/50/25", with "+ Dock". */
export function shapeLabel(s: { mode: Mode; weights: readonly number[]; dock?: unknown }): string {
  const base = s.mode === 1 ? "One view" : pctLabel(s.weights);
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
    const uneven = ws.some((w) => Math.abs(w - ws[0]) > 1e-6);
    base = n === 1 ? (dockOf(l) ? "One + below" : "One view") : `${uneven ? "Focus" : "Split"} ${shapeLabel({ mode: n, weights: ws, dock: dockOf(l) })}`;
  }
  base = cleanName(base) || "Layout";
  const lower = new Set(taken.map((t) => t.toLowerCase()));
  if (!lower.has(base.toLowerCase())) return base;
  for (let k = 2; ; k++) { const c = `${base} ${k}`; if (!lower.has(c.toLowerCase())) return c; }
}

/**
 * Why saved layout `id` cannot be called `name`, in plain words, or null when it can (SHL-15 Rename). Empty is refused, and
 * so is a name another saved layout already has (letter case aside), because two rows of the same name cannot be told apart.
 */
export function renameProblem(list: readonly SavedLayout[], id: string, name: string): string | null {
  const n = cleanName(name);
  if (!n) return "A layout needs a name. Type one, or press Escape to keep the old one.";
  const other = list.find((s) => s.id !== id && s.name.toLowerCase() === n.toLowerCase());
  return other ? `Another saved layout is already called “${other.name}”. Pick a different name.` : null;
}

/** `list` with deleted layout `s` put back where it was (`index`, or the end when the list is shorter now). Unchanged when it is back already. */
export function restoreSavedAt(list: readonly SavedLayout[], s: SavedLayout, index: number): SavedLayout[] {
  if (list.some((x) => x.id === s.id)) return [...list];
  const at = Math.max(0, Math.min(index, list.length));
  return [...list.slice(0, at), s, ...list.slice(at)];
}

/** A readable name for an app that may not be installed: its manifest's name when known, else the last part of its id ("dev.mini.terminal" → "Terminal"). */
export function appLabelFromId(id: string, known?: string): string {
  if (known?.trim()) return known.trim();
  const tail = (id.split(".").pop() ?? id).replace(/[-_]+/g, " ").trim() || id;
  return tail.charAt(0).toUpperCase() + tail.slice(1);
}

/** "Terminal and Canvas aren’t installed here, so they were skipped." for the apps a bundle could not open (empty: ""). */
export function skippedSentence(names: readonly string[]): string {
  const list = [...new Set(names.filter(Boolean))];
  const lastName = list.pop();
  if (lastName === undefined) return "";
  if (!list.length) return `${lastName} isn’t installed here, so it was skipped.`;
  return `${list.join(", ")} and ${lastName} aren’t installed here, so they were skipped.`;
}

// ------------------------------------------------------------------ validation (everything read from storage)
const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);
const str = (v: unknown, max = 200): string | null => (typeof v === "string" && v.trim() && v.length <= max ? v : null);
const num = (v: unknown): number | null => (typeof v === "number" && Number.isFinite(v) ? v : null);

function parsePane(v: unknown, mode: Mode, kind: SavedLayoutKind): SavedPane | null {
  if (!isObj(v)) return null;
  const col = num(v.col), appId = str(v.appId), viewId = str(v.viewId);
  if (col === null || !Number.isInteger(col) || col < 0 || col >= mode || !appId || !viewId) return null;
  const size = num(v.size);
  return keepView<SavedPane>(kind, { col, appId, viewId, ...(size !== null && size > 0 ? { size: round3(size) } : {}) }, v.params);
}

/** One stored layout, or null when it is not one. A recipe read back keeps no params, whatever was stored. */
export function parseSavedLayout(v: unknown): SavedLayout | null {
  if (!isObj(v)) return null;
  const id = str(v.id, 64), name = typeof v.name === "string" ? cleanName(v.name) : "";
  const mode = v.mode === 1 || v.mode === 2 || v.mode === 3 ? v.mode : null;
  if (!id || !name || !mode || (v.kind !== "structure" && v.kind !== "bundle" && v.kind !== "recipe")) return null;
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
    out.dock = (v.kind !== "structure" && appId && viewId ? keepView(v.kind, { ...dock, appId, viewId }, v.dock.params) : null) ?? dock;
  }
  if (v.kind !== "structure") {
    const kind = v.kind;
    const seen = new Set<number>();
    out.panes = (Array.isArray(v.panes) ? v.panes : []).map((p) => parsePane(p, mode, kind)).filter((p): p is SavedPane => !!p && !seen.has(p.col) && !!seen.add(p.col));
    if (isObj(v.sidePanel)) {
      const appId = str(v.sidePanel.appId), viewId = str(v.sidePanel.viewId);
      const side = appId && viewId ? keepView<SavedSidePanel>(kind, { appId, viewId }, v.sidePanel.params) : null;
      if (side) out.sidePanel = side;
    }
    if (!out.panes.length && !out.dock?.appId) return null; // a bundle (or recipe) with no view left is no bundle
  }
  const look = cleanShellPart(v.look), dashboard = cleanDashboardPart(v.dashboard), base = cleanBase(v.base);
  if (look) out.look = look;
  if (dashboard) out.dashboard = dashboard;
  if (base) out.base = base;
  if (v.lookOnly === true && (look || dashboard)) out.lookOnly = true;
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
/** Layouts that do not read are copied aside before a save goes over them. Throws when there is no room for the copy. */
const keepUnread = () => keepDamaged(SAVED_LAYOUTS_KEY, (v) => Array.isArray(v) && v.every((s) => parseSavedLayout(s) !== null), "your saved layouts");
function load(): SavedLayout[] {
  try { keepUnread(); } catch { /* storage is off, or no room for the copy: `persist` does not write over it */ }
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
  try { keepUnread(); ls?.setItem(SAVED_LAYOUTS_KEY, JSON.stringify(next)); } catch { // private mode or full: kept for this session
    toast("This change to your saved layouts is not saved, because Mini's storage on this device is full.", { icon: "warn" });
  }
}
/** Layouts from a backup (state/deviceLook.ts), added after those here. Answers the ids that were new. */
export function bringSavedLayouts(raw: unknown): string[] {
  const here = new Set(savedLayouts.value.map((s) => s.id));
  const fresh = parseSavedLayouts(raw).filter((s) => !here.has(s.id)).slice(0, Math.max(0, MAX_SAVED_LAYOUTS - here.size));
  if (fresh.length) persist([...savedLayouts.value, ...fresh]);
  return fresh.map((s) => s.id);
}
/** And out again, when the restore is undone. One that was changed since is told apart by the caller. */
export function dropSavedLayouts(ids: readonly string[]): void {
  if (savedLayouts.value.some((s) => ids.includes(s.id))) persist(savedLayouts.value.filter((s) => !ids.includes(s.id)));
}
/** Puts layouts from a kept copy (state/keptCopies.ts) after the ones here. Throws, with nothing changed, when they cannot be saved. */
export function addSavedLayouts(back: readonly SavedLayout[]): void {
  const next = [...savedLayouts.peek(), ...back];
  keepUnread();
  localStorage.setItem(SAVED_LAYOUTS_KEY, JSON.stringify(next));
  savedLayouts.value = next;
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
/** The shell's view of what a bundle, recipe or kit may open (installed apps, frames to reuse). */
export const bundleEnv = env;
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

const FULL = `You have ${MAX_SAVED_LAYOUTS} saved layouts, the most Mini keeps. Delete one to save this one.`;
/** Is there room for one more? Says so when there is not: a new layout never takes the place of the oldest without a word. */
export function layoutRoom(): boolean {
  const room = savedLayouts.value.length < MAX_SAVED_LAYOUTS;
  if (!room) toast(FULL, { icon: "warn" });
  return room;
}

/**
 * Keep the arrangement on screen. Returns the saved layout. `recipe` saves the workspace's shape and apps with no
 * content (see `captureLayout`); it falls back to a plain structure when nothing is open. Ask
 * `layoutRoom` first: with the list full the oldest one would go.
 */
export function saveCurrentLayout(o: { name?: string; includeApps?: boolean; recipe?: boolean; pinned?: boolean } = {}): SavedLayout {
  const open = layout.value.items.length > 0;
  const kind: SavedLayoutKind = !open ? "structure" : o.recipe ? "recipe" : (o.includeApps ?? columns(layout.value).length > 0) ? "bundle" : "structure";
  const name = cleanName(o.name ?? "") || suggestName(layout.value, maxPanes.value, appTitle, kind !== "structure", savedLayouts.value.map((s) => s.name));
  const s = captureLayout(layout.value, maxPanes.value, { id: newLayoutId(), name, kind, pinned: !!o.pinned, now: Date.now() });
  persist([s, ...savedLayouts.value].slice(0, MAX_SAVED_LAYOUTS));
  return s;
}

// ACC-14: "Save this workspace as a template" asks for a name first (frame/RecipeSaveDialog.tsx).
/** True while the recipe's name dialog is open. */
export const recipeSaveOpen = signal(false);
/** The name a recipe of what is open now would get by itself (its apps, "Agent + Notes"), what the name dialog starts with. */
export const suggestRecipeName = () => suggestName(layout.value, maxPanes.value, appTitle, true, savedLayouts.value.map((s) => s.name));
/**
 * Why a new recipe cannot be called `name`, in plain words, or null when it can: it needs one, and not one another saved
 * layout already has (letter case aside), since two rows of the same name in the palette cannot be told apart.
 */
export function recipeNameProblem(list: readonly SavedLayout[], name: string): string | null {
  const n = cleanName(name);
  if (!n) return "A template needs a name. Type one, or press Escape to cancel.";
  if (list.length >= MAX_SAVED_LAYOUTS) return FULL;
  const other = list.find((s) => s.name.toLowerCase() === n.toLowerCase());
  return other ? `Another saved layout is already called “${other.name}”. Pick a different name.` : null;
}
/** Ask for the name of a recipe of the workspace in front. False, with nothing opened, when no app is open to save. */
export function openRecipeSave(): boolean {
  if (!layout.value.items.length) { toast("Open an app in this workspace first, then save it as a template.", { icon: "warn" }); return false; }
  recipeSaveOpen.value = true;
  return true;
}
/** Save the workspace in front as a recipe called `name`, after the dialog has checked it (`recipeNameProblem`). */
export function saveRecipeNamed(name: string): SavedLayout | null {
  if (!layout.value.items.length || recipeNameProblem(savedLayouts.value, name)) return null;
  return saveCurrentLayout({ name, recipe: true });
}

/** A recipe launch that has been planned and confirmed by the person. */
export interface RecipeLaunch { ok: boolean; workspace?: string; plan: RecipePlan }

/** Plan launching saved recipe `id` for `input` (see `planRecipe`). Null when there is no such recipe. */
export function planSavedRecipe(id: string, input: RecipeInput): RecipePlan | null {
  const s = savedLayouts.value.find((x) => x.id === id && x.kind === "recipe");
  return s ? planRecipe(s, input, env()) : null;
}

/**
 * Launch saved recipe `id` into a fresh workspace: plan it, ask the person to confirm (`confirm` gets the plan and
 * resolves true to go ahead), then create the workspace, store the recipe's layout as its layout and switch to it.
 * The workspace that was open is not touched. Nothing runs: a command is only shown, for the person to copy. This is
 * the one launcher every entry point (layout menu, palette) calls.
 */
export async function launchRecipe(id: string, input: RecipeInput, confirm: (plan: RecipePlan) => Promise<boolean>): Promise<RecipeLaunch> {
  const s = savedLayouts.value.find((x) => x.id === id);
  const missing: RecipePlan = { recipeId: id, workspace: "", layout: emptyLayout(), apps: [], skipped: [], url: null, command: null, problems: [] };
  if (s?.kind !== "recipe") return { ok: false, plan: { ...missing, problems: [s ? `“${s.name}” is not a recipe.` : "That recipe no longer exists."] } };
  const plan = planRecipe(s, input, env());
  if (plan.problems.length) { toast(plan.problems[0], { icon: "warn" }); return { ok: false, plan }; }
  if (!(await confirm(plan))) return { ok: false, plan };
  try {
    const w = await api.createLocalWorkspace(plan.workspace);
    await writeWorkspaceLayout(w.id, plan.layout);
    await refreshContexts();
    await switchContext({ workspace: w.id });
    const left = plan.skipped.length ? ` ${plan.skipped.length === 1 ? "One app was" : `${plan.skipped.length} apps were`} not installed and left out.` : "";
    toast(`Workspace “${w.name}” opened from “${s.name}”.${left}`, { icon: plan.skipped.length ? "warn" : "check" });
    return { ok: true, workspace: w.id, plan };
  } catch (e) {
    failToast(e);
    return { ok: false, plan };
  }
}

/** The recipe whose launch dialog is open (frame/RecipeLaunchDialog.tsx), or null. */
export const recipeLaunchId = signal<string | null>(null);
/** Open the launch dialog for recipe `id`; the dialog asks for the input and confirms before `launchRecipe`. */
export function openRecipeLaunch(id: string): boolean {
  if (!savedLayouts.value.some((x) => x.id === id && x.kind === "recipe")) return false;
  recipeLaunchId.value = id;
  return true;
}

/** Apply a saved layout. False when it is gone or nothing of it can be shown. A recipe opens its launch dialog instead. */
/** Set by state/sharedLayouts.ts: applies a copy's look and Dashboard part (kept out of here to avoid an import cycle). */
export const partHooks: { apply?: (s: SavedLayout) => void } = {};

/** Keep a copy (of a shared or team layout). Refused, never evicting one of theirs, when the list is full. */
export function addSavedLayout(s: Omit<SavedLayout, "id" | "createdAt" | "updatedAt" | "pinned">): SavedLayout | null {
  if (savedLayouts.value.length >= MAX_SAVED_LAYOUTS) {
    toast(`You have ${MAX_SAVED_LAYOUTS} saved layouts, the most Mini keeps. Delete one to save this copy.`, { icon: "warn" });
    return null;
  }
  const now = Date.now();
  const taken = new Set(savedLayouts.value.map((x) => x.name));
  let name = cleanName(s.name) || "Shared layout";
  for (let k = 2; taken.has(name); k++) name = cleanName(`${s.name} ${k}`);
  const next = parseSavedLayout({ ...s, name, id: newLayoutId(), pinned: false, createdAt: now, updatedAt: now });
  if (!next) return null;
  persist([next, ...savedLayouts.value]);
  return next;
}

export function applySavedLayout(id: string): boolean {
  const s = savedLayouts.value.find((x) => x.id === id);
  if (!s) return false;
  if (s.kind === "recipe") return openRecipeLaunch(id);
  if (s.look || s.dashboard) partHooks.apply?.(s);
  if (s.lookOnly) return true;
  const r = savedLayoutFor(layout.value, s, env());
  if (r.layout === layout.value && s.kind !== "structure") { toast(`Nothing in “${s.name}” can be opened here.`, { icon: "warn" }); return false; }
  showApplied(r, `Applied “${s.name}”.`);
  noteRestore(appliedSummary(s.name, layout.value.items.filter((i) => i.slot === "pane").map((i) => appById.value.get(i.appId)?.manifest.name ?? i.appId)));
  return true;
}

/** How long the Undo on "Applied …" and "Deleted …" stays offered (ms). */
export const LAYOUT_UNDO_MS = 10_000;
/** Said when an Undo finds the panes moved on since. */
export const PANES_CHANGED = "The panes changed since, so nothing was put back.";
const appLabel = (id: string) => appLabelFromId(id, appById.peek().get(id)?.manifest.name);

/**
 * Put an applied layout on screen and say so (SHL-15, SHL-19): one toast naming any app it skipped, with Undo, which puts the
 * arrangement from before back while nothing has changed since (the panes on screen are still exactly what the layout made
 * and no other layout change was recorded). `quiet` (a team layout applying itself) raises the toast, with no Undo, only when
 * an app was skipped. Returns whether the panes changed.
 */
export function showApplied(r: BundleResult, text: string, o: { quiet?: boolean } = {}): boolean {
  const before = layout.peek();
  replaceLayout(r.layout, r.closed, r.focus);
  const after = layout.peek();
  const mark = layoutHistory.peek();
  const skipped = skippedSentence(r.skipped.map(appLabel));
  const changed = !sameLayout(before, after);
  const line = skipped ? `${text} ${skipped}` : text;
  if (o.quiet) { if (skipped) toast(line, { icon: "warn" }); return changed; }
  if (!changed) { toast(line, { icon: skipped ? "warn" : "check" }); return changed; }
  toast(line, {
    icon: skipped ? "warn" : "check", action: "Undo", undo: true, ttl: LAYOUT_UNDO_MS,
    onAction: () => { undoApplied(mark, after); },
  });
  return changed;
}

/** Undo of an applied layout: back to the arrangement before it, only while the screen still shows what it made (`after`) and nothing else was recorded since (`mark`). */
export function undoApplied(mark: typeof layoutHistory.value, after: ShellLayout): boolean {
  if (layoutHistory.peek() !== mark || !sameLayout(layout.peek(), after)) { toast(PANES_CHANGED, { icon: "warn" }); return false; }
  if (!undoLayout()) { toast(PANES_CHANGED, { icon: "warn" }); return false; }
  toast("Back to your arrangement.", { icon: "check" });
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
export const updateSavedLayout = (id: string) => edit(id, (s) => {
  const { look, dashboard, base } = s;
  const next = captureLayout(layout.value, maxPanes.value, { id: s.id, name: s.name, kind: layout.value.items.length > 0 ? s.kind : "structure", pinned: s.pinned, now: Date.now(), createdAt: s.createdAt });
  return { ...next, ...(look ? { look } : {}), ...(dashboard ? { dashboard } : {}), ...(base ? { base } : {}) };
});
/** Rename (SHL-15). Refused, with the reason in plain words, when the name is empty or another saved layout has it. */
export function renameSavedLayoutChecked(id: string, name: string): { ok: true; name: string } | { ok: false; message: string } {
  const cur = savedLayouts.value.find((s) => s.id === id);
  if (!cur) return { ok: false, message: "That layout is no longer saved." };
  const problem = renameProblem(savedLayouts.value, id, name);
  if (problem) return { ok: false, message: problem };
  const n = cleanName(name);
  if (n !== cur.name) edit(id, (s) => ({ ...s, name: n, updatedAt: Date.now() }));
  return { ok: true, name: n };
}
export const renameSavedLayout = (id: string, name: string) => renameSavedLayoutChecked(id, name).ok;
export const deleteSavedLayout = (id: string) => edit(id, () => null);
/** Turn the columns round: the last one first, each with its own width. */
export const turnSavedLayout = (id: string) => edit(id, (s) => ({
  ...s, weights: [...s.weights].reverse(), updatedAt: Date.now(),
  ...(s.panes ? { panes: s.panes.map((p) => ({ ...p, col: s.mode - 1 - p.col })).sort((a, b) => a.col - b.col) } : {}),
}));

/**
 * Delete with Undo (SHL-15): the layout goes at once and a toast offers Undo for LAYOUT_UNDO_MS, which puts it back as it
 * was (same id, name, pin, contents and place in the list). Nothing else changes: panes on screen stay as they are.
 */
export function deleteSavedLayoutUndoable(id: string): boolean {
  const cur = savedLayouts.value;
  const index = cur.findIndex((s) => s.id === id);
  const s = cur[index];
  if (!s || !deleteSavedLayout(id)) return false;
  toast(`Deleted “${s.name}”.`, { icon: "trash", action: "Undo", undo: true, ttl: LAYOUT_UNDO_MS, onAction: () => { restoreSavedLayout(s, index); } });
  return true;
}

/** Bring a deleted layout back where it was. Refused, never evicting another, when the list is full. */
export function restoreSavedLayout(s: SavedLayout, index: number): boolean {
  const cur = savedLayouts.value;
  if (cur.some((x) => x.id === s.id)) return false;
  if (cur.length >= MAX_SAVED_LAYOUTS) {
    toast(`You have ${MAX_SAVED_LAYOUTS} saved layouts, the most Mini keeps. Delete one to bring “${s.name}” back.`, { icon: "warn" });
    return false;
  }
  persist(restoreSavedAt(cur, s, index));
  toast(`“${s.name}” is back in your layouts.`, { icon: "check" });
  return true;
}

/** How many views a saved layout opens. */
export const appCount = (s: SavedLayout) => (s.panes?.length ?? 0) + (s.dock?.appId ? 1 : 0) + (s.sidePanel ? 1 : 0);
/** A one-line hint for a saved layout: "3 apps · 50/50 + Dock" or "Layout · 67/33". */
export const layoutHint = (s: SavedLayout) => {
  const extra = [s.look ? "sidebar and top bar" : "", s.dashboard ? "Dashboard" : ""].filter(Boolean).join(" and ");
  if (s.lookOnly) return extra ? `${extra[0].toUpperCase()}${extra.slice(1)}` : "Layout";
  return `${s.kind === "recipe" ? "Template · " : ""}${s.kind !== "structure" ? `${appCount(s)} app${appCount(s) === 1 ? "" : "s"}` : "Layout"} · ${shapeLabel(s)}${extra ? ` · ${extra}` : ""}`;
};
