// The layout editor's state (docs/design/layout-editor/DESIGN.md). The model (validation, CSS, scope maths, history) is the
// shared `@mini/types/layoutEdit`; this file holds the shell's signals and the logic around them:
//
//  - the saved store ("My layout", core setting `layoutEdit.v1`), read at boot and on `settings.changed`, and applied without
//    the editor: shell overrides as one `<style id="mini-layout-edit">`, app overrides pushed to frames (frame/layoutEdit/frameLink.ts);
//  - edit mode: phase off → scope (the scope bar) → editing, the scope, Ghost/Skeleton, the draft with undo/redo, the selection,
//    the inspector's dock and the save dialog. The editor's components (frame/layoutEdit/) are loaded only while editing.
//
// Safety (DESIGN.md § Safety): the shortcut, the palette commands and Revert live here (always loaded, outside any region);
// regions that contain the way back can never be hidden, not even by a stored value that never went through the editor.
import { computed, effect, signal } from "@preact/signals";
import { formatShortcut } from "@mini/kit";
import type { MiniEvent } from "@mini/types";
import {
  LAYOUT_EDIT_KEY, LAYOUT_EDIT_KEYS, appliesTo, canRedo, canUndo, commit, emptyStore, frameScope, isRegionId, isShellRegion, newHistory,
  isAutoRegion, overridesCss, parseStore, patchOverride, rectContains, redo, regionSelector, undo, withRegion,
  type EditMode, type FrameScope, type History, type LayoutEditKey, type LayoutEditStore, type Overrides, type Rect, type RegionInfo,
  type RegionOverride, type Scope,
} from "@mini/types/layoutEdit";
import { moveAction, setActionShown, topbarSettingKey } from "@mini/types/topbar";
import { api, explain } from "../api/client";
import { activeWorkspaceId, appById, boot, confirmDlg, eventTaps, layout, readSetting, toast } from "./store";
import { BROWSER_APP, isSiteKey } from "./layoutEditSites";
import { occlude } from "./occlusion";
import { storedSettings } from "./topbarActions";

export type Phase = "off" | "scope" | "editing";
export type InspectorDock = "floating" | "docked";

/** What the person changes: the store, plus the top-bar actions' own setting per app (hide/reorder go through that model). */
export interface Draft { store: LayoutEditStore; topbar: Record<string, unknown> }

export type Selection =
  | { owner: "shell"; region: RegionInfo; topbar?: { appId: string; actionId: string } }
  | { owner: "app"; appId: string; itemId: string; region: RegionInfo }
  /** A website's region in the Browser pane `itemId` (phase 3): filed under `sites[site]`. */
  | { owner: "site"; site: string; itemId: string; region: RegionInfo };

/** A region target: the shell's chrome, one app's own regions, or one website's (`auto:` ids only). */
export type Target = { owner: "shell" } | { owner: "app"; appId: string } | { owner: "site"; site: string };
export const targetOf = (s: Selection): Target => (s.owner === "shell" ? { owner: "shell" } : s.owner === "app" ? { owner: "app", appId: s.appId } : { owner: "site", site: s.site });
/** The draft's override of the selected region. */
export function overrideOf(d: Draft | null, s: Selection | null): RegionOverride | undefined {
  if (!d || !s) return undefined;
  return s.owner === "shell" ? d.store.shell[s.region.id] : s.owner === "app" ? d.store.apps[s.appId]?.[s.region.id] : d.store.sites[s.site]?.[s.region.id];
}
/** Tell the frame (or the Browser's page) that owns the selection about an edit made in the shell's inspector. */
export function sendPatch(s: Selection, patch: Record<string, unknown>) {
  if (s.owner !== "shell") hooks.patch(s.itemId, s.region.id, patch, s.owner === "site");
}

// ------------------------------------------------------------------ constants
/** Shell regions that hold the way back (the top-band edit button, the sidebar toggle, the palette's search pill): never hidden. */
export const PROTECTED_SHELL: ReadonlySet<string> = new Set(["shell.topband", "shell.topband.right", "shell.sidebar", "shell.sidebar.top", "shell.pane", "shell.dock", "shell.pane-body"]);
/** Regions whose size the shell's layout owns (`--sbw`, `--band-h`, the pane grid): W/H do not apply to them. */
export const LAYOUT_OWNED: ReadonlySet<string> = new Set(["shell.sidebar", "shell.topband", "shell.pane", "shell.dock", "shell.pane-body"]);
/**
 * The regions that hold the top-band edit button. A stored override may restyle them, but never move, size or hide them out of
 * reach: their margin, size, order and `hidden` are ignored (the layout-owned regions' size is ignored too, as in the editor).
 */
const WAY_BACK_SHELL: ReadonlySet<string> = new Set(["shell.topband", "shell.topband.right"]);
/**
 * The top band and the clusters inside it share one row with the edit button: none of them may take a width, height or margin
 * (stored or edited), so nothing can push the button out of the window. Their padding, gap, border, radius and weight still apply.
 */
export const isTopbandRegion = (id: string) => id === "shell.topband" || id.startsWith("shell.topband.") || id === "shell.topbar-actions";
/** The keys a shell region never takes (the editor disables them; the stylesheet and the draft drop them). */
export function lockedKeys(id: string): readonly ("width" | "height" | "margin")[] {
  return isTopbandRegion(id) ? ["width", "height", "margin"] : LAYOUT_OWNED.has(id) ? ["width", "height"] : [];
}
/** Top-bar action buttons are regions too, but they hide and reorder through `topbar.actions.<appId>`, never CSS. */
export const TOPBAR_ACTION_PREFIX = "shell.topbar-action.";
/** The marker on elements a region may not swallow when hidden (the edit button, the sidebar toggle). */
export const KEEP_ATTR = "data-mini-edit-keep";
/**
 * The host takes at most axum's default body (2 MiB) on `PUT /api/v1/settings`; a full store per `LIMITS` is far bigger. The shell
 * refuses a save above this (tested in crates/mini-host/tests/layout_edit_setting.rs).
 */
export const STORE_BYTES_MAX = 1_500_000;
const DOCK_KEY = "mini.layoutEdit.inspector";
export const STYLE_ID = "mini-layout-edit";

// ------------------------------------------------------------------ signals
export const saved = signal<LayoutEditStore>(emptyStore());
export const phase = signal<Phase>("off");
export const scope = signal<Scope>({ kind: "all" });
/** The scope bar is open again from editing (Cancel goes back to editing, not off). */
export const rescoping = signal(false);
export const editMode = signal<EditMode>("ghost");
export const history = signal<History<Draft> | null>(null);
/** A drag in progress on a shell region: shown live, committed once on release. */
export const preview = signal<{ id: string; ov: RegionOverride | null } | null>(null);
export const selection = signal<Selection | null>(null);
export const saveOpen = signal(false);
export const inspectorDock = signal<InspectorDock>(readDock());
/** Frames whose edit runtime answered (`layoutEdit.ready`), and how many regions they report. */
export const frameSupport = signal<Record<string, { count?: number }>>({});

let base: Draft | null = null;
let prevScope: Scope | null = null;
let topbarSnapshot: Record<string, unknown> | null = null;
/** Where focus was when editing started (the top-band button, a field, an app's frame): it goes back there on exit. */
let returnFocus: HTMLElement | null = null;

function readDock(): InspectorDock {
  try { return typeof localStorage !== "undefined" && localStorage.getItem(DOCK_KEY) === "docked" ? "docked" : "floating"; } catch { return "floating"; }
}
export function setInspectorDock(d: InspectorDock) {
  inspectorDock.value = d;
  try { localStorage.setItem(DOCK_KEY, d); } catch { /* private window: this session only */ }
}

/** Hooks the editor UI and the frame link fill in (this module never imports them, so applying needs neither). */
export const hooks = {
  /** Select the parent of the current shell selection; false when there is none. */
  selectParent: (): boolean => false,
  /** Tell a frame which of its regions is selected (`null` clears). */
  select: (_itemId: string, _id: string | null, _page?: boolean): void => {},
  /** Send one patch to the frame that owns the selection (`page`: to the Browser's page, phase 3). */
  patch: (_itemId: string, _id: string, _patch: Record<string, unknown>, _page?: boolean): void => {},
};

// ------------------------------------------------------------------ derived
export const draft = computed<Draft | null>(() => history.value?.present ?? null);
export const isEditing = computed(() => phase.value !== "off");
/** Frames take part (enter/scope/overrides) while editing, and while the scope bar is reopened from editing. */
export const framesEditing = computed(() => phase.value === "editing" || (phase.value === "scope" && rescoping.value));
const wsId = () => activeWorkspaceId.value || null;

/** Does "My layout" apply here now? */
export const applies = computed(() => appliesTo(saved.value, wsId()));

// ------------------------------------------------------------------ the team's layout (shareable layouts)
/**
 * The team layout of the active workspace or project (state/sharedLayouts.ts sets it). `fixed`: its regions win over the person's
 * own, in the editor too (read-only there). `follow`: a suggested one the person follows instead of their own. Neither: not shown.
 * The same guards apply to it as to a stored value (`shellCss`), so a team layout can never hide the way back.
 */
export interface TeamLook { name: string; shell: Overrides; apps: Record<string, Overrides>; fixed: boolean; follow: boolean }
export const teamLook = signal<TeamLook | null>(null);
function layered(own: Overrides, team: Overrides | undefined): Overrides {
  const t = teamLook.value;
  if (!t) return own;
  if (t.fixed) return team ? { ...own, ...team } : own;
  return t.follow ? team ?? {} : own;
}
/** Is this region set by a fixed team layout (so the editor leaves it alone)? */
export function fixedByTeam(target: Target, id: string): boolean {
  const t = teamLook.peek();
  if (!t?.fixed) return false;
  return target.owner === "shell" ? !!t.shell[id] : target.owner === "app" ? !!t.apps[target.appId]?.[id] : false;
}
/** Called after "My layout" is saved (sharedLayouts.ts stops following a suggested team layout then). */
export const layoutSavedTaps = new Set<() => void>();
/** Called on "Revert to original" (sharedLayouts.ts stops following a suggested team layout too). */
export const layoutRevertTaps = new Set<() => void>();

/** The shell overrides on screen: the draft while editing (with a live drag on top), otherwise the saved store where it applies. */
export const shellOverrides = computed<Overrides>(() => {
  const d = draft.value;
  const t = teamLook.value;
  if (phase.value !== "off" && d) {
    const p = preview.value;
    const own = p ? withRegion(d.store.shell, p.id, p.ov) : d.store.shell;
    return t?.fixed ? { ...own, ...t.shell } : own;
  }
  return layered(applies.value ? saved.value.shell : {}, t?.shell);
});

/** What an app's frames show outside edit mode (`layoutEdit.apply`): `{}` for Original, other workspaces, or no edits. */
export function appliedAppOverrides(appId: string): Overrides {
  const own = appliesTo(saved.value, activeWorkspaceId.value || null) ? saved.value.apps[appId] ?? {} : {};
  return layered(own, teamLook.value?.apps[appId]);
}
/** A website's part of the draft (phase 3): `auto:` ids only, the only kind a page can have. */
export function draftSiteOverrides(site: string): Overrides {
  const o = draft.value?.store.sites[site] ?? {};
  return Object.fromEntries(Object.entries(o).filter(([id]) => isAutoRegion(id)));
}
/** The item id is a Browser pane. */
export const isBrowserItem = (itemId: string) => layout.value.items.some((i) => i.id === itemId && i.appId === BROWSER_APP);
/** Editing a web page live: Pane scope on a Browser pane (its native page then stays visible, PHASE3.md "Keeping the page visible"). */
export const pageEditing = computed(() => phase.value === "editing" && scope.value.kind === "pane" && isBrowserItem(scope.value.itemId));
/** Shell pop-ups that must cover the page while it is edited live (the scope chip's menu): they take occlusion while open. */
export const pageCovers = signal(0);

/** What an app's frames show while editing: its part of the draft. */
export function draftAppOverrides(appId: string): Overrides {
  const own = draft.value?.store.apps[appId] ?? {};
  const t = teamLook.value;
  return t?.fixed && t.apps[appId] ? { ...own, ...t.apps[appId] } : own;
}

export const canUndoDraft = computed(() => !!history.value && canUndo(history.value));
export const canRedoDraft = computed(() => !!history.value && canRedo(history.value));

export interface Change { owner: "shell" | "app" | "topbar" | "site"; key: string; id: string }
/** Regions that differ between two drafts (the unsaved count, the save dialog's summary). */
export function changedRegions(a: Draft | null, b: Draft | null): Change[] {
  if (!a || !b) return [];
  const out: Change[] = [];
  const diff = (owner: Change["owner"], key: string, x: Overrides = {}, y: Overrides = {}) => {
    for (const id of new Set([...Object.keys(x), ...Object.keys(y)])) if (JSON.stringify(x[id] ?? null) !== JSON.stringify(y[id] ?? null)) out.push({ owner, key, id });
  };
  diff("shell", "shell", a.store.shell, b.store.shell);
  for (const app of new Set([...Object.keys(a.store.apps), ...Object.keys(b.store.apps)])) diff("app", app, a.store.apps[app], b.store.apps[app]);
  for (const site of new Set([...Object.keys(a.store.sites), ...Object.keys(b.store.sites)])) diff("site", site, a.store.sites[site], b.store.sites[site]);
  for (const app of new Set([...Object.keys(a.topbar), ...Object.keys(b.topbar)])) if (JSON.stringify(a.topbar[app]) !== JSON.stringify(b.topbar[app])) out.push({ owner: "topbar", key: app, id: app });
  return out;
}
export const unsaved = computed(() => changedRegions(base && phase.value !== "off" ? base : null, draft.value));

const TOP_LABELS: Record<string, string> = {
  "shell.sidebar": "Sidebar", "shell.topband": "Top bar", "shell.pane": "Panes", "shell.pane-header": "Pane headers", "shell.pane-body": "Panes", "shell.dock": "Dock",
};
/** "Sidebar, Top bar, Agent pane": the owners of the changed regions, once each, in a stable order. */
export function summarize(changes: readonly Change[], appName: (id: string) => string = (id) => appById.value.get(id)?.manifest.name ?? id): string[] {
  const names: string[] = [];
  const add = (n: string) => { if (!names.includes(n)) names.push(n); };
  const sites = new Set(changes.filter((c) => c.owner === "site").map((c) => c.key));
  for (const c of changes) {
    if (c.owner === "site") continue;
    if (c.owner === "topbar") add("Top-bar actions");
    else if (c.owner === "app") add(`${appName(c.key)} pane`);
    else {
      const top = c.id.split(".").slice(0, 2).join(".");
      add(TOP_LABELS[top] ?? TOP_LABELS[c.id] ?? c.id.slice(6).replace(/[-.]/g, " "));
    }
  }
  if (sites.size) names.push(sites.size === 1 ? [...sites][0]! : `${sites.size} sites`);
  return names;
}

// ------------------------------------------------------------------ CSS
const placeholder = (sel: string) =>
  `html ${sel}{display:block!important;height:26px!important;min-height:0!important;min-width:0!important;flex:none!important;overflow:hidden!important;border-radius:7px!important;`
  + `outline:1px dashed color-mix(in srgb,var(--guide) 60%,transparent)!important;outline-offset:-1px!important;box-shadow:none!important;`
  + `background:repeating-linear-gradient(135deg,color-mix(in srgb,var(--guide) 8%,transparent) 0 4px,transparent 4px 8px)!important}\nhtml ${sel}>*{visibility:hidden!important}`;

/**
 * The shell's stylesheet. Top-bar action ids never reach CSS (they go through their own model); `hidden` is dropped for the
 * protected regions whatever the store says; while editing a hidden region is a dashed placeholder instead of gone.
 */
export function shellCss(o: Overrides, editing: boolean): string {
  const safe: Overrides = {};
  const holes: string[] = [];
  for (const [id, raw] of Object.entries(o)) {
    if (!isShellRegion(id) || id.startsWith(TOPBAR_ACTION_PREFIX)) continue;
    let ov: RegionOverride = raw;
    if (WAY_BACK_SHELL.has(id)) { const { order: _o, hidden: _x, ...rest } = ov; ov = rest; }
    const locked = lockedKeys(id);
    if (locked.length) ov = Object.fromEntries(Object.entries(ov).filter(([k]) => !(locked as readonly string[]).includes(k))) as RegionOverride;
    if (ov.hidden && (PROTECTED_SHELL.has(id) || editing)) {
      if (editing && !PROTECTED_SHELL.has(id)) holes.push(id);
      const { hidden: _h, ...rest } = ov;
      ov = rest;
    }
    if (Object.keys(ov).length) safe[id] = ov;
  }
  return [overridesCss(safe), ...holes.map((id) => placeholder(regionSelector(id)))].filter(Boolean).join("\n");
}

function writeStyle(css: string) {
  if (typeof document === "undefined") return;
  let el = document.getElementById(STYLE_ID) as HTMLStyleElement | null;
  if (!css) { el?.remove(); return; }
  if (!el) { el = document.createElement("style"); el.id = STYLE_ID; document.head.appendChild(el); }
  if (el.textContent !== css) el.textContent = css;
}

// ------------------------------------------------------------------ the saved store
export function readStore(settings: Record<string, unknown> | null | undefined): LayoutEditStore {
  return parseStore(readSetting<unknown>(settings, LAYOUT_EDIT_KEY, undefined));
}
async function load() {
  try { saved.value = readStore(await api.coreSettings()); } catch { /* offline: keep what we have */ }
}

let wired = false;
/** Read the store at boot, follow `settings.changed`, keep the stylesheet and the occlusion hold current. Once per window. */
export function wireLayoutEdit() {
  if (wired) return;
  wired = true;
  eventTaps.add((ev: MiniEvent) => {
    if (ev.type !== "settings.changed") return;
    const keys = Array.isArray(ev.keys) ? (ev.keys as unknown[]) : [];
    if (!keys.length || keys.includes(LAYOUT_EDIT_KEY)) void load();
  });
  let once = false;
  effect(() => {
    if (boot.value.state !== "ready" || once) return;
    once = true;
    void load();
  });
  effect(() => writeStyle(shellCss(shellOverrides.value, phase.value !== "off")));
  // Native pages (the Browser's webviews) draw above the shell's HTML: while the scope bar, toolbar, inspector or dialog can sit
  // over them they are swapped for still pictures (state/occlusion.ts).
  // Editing a web page live (Pane scope on a Browser pane) keeps the page visible; only what must cover it takes occlusion.
  effect(() => (phase.value !== "off" && (!pageEditing.value || saveOpen.value || askingDiscard.value || pageCovers.value > 0) ? occlude("layout-edit") : undefined));
  // The top-bar strip previews the draft's hide/reorder through its own model while editing.
  effect(() => {
    const d = draft.value;
    if (phase.value === "off" || !d || !topbarSnapshot) return;
    const next = { ...topbarSnapshot };
    for (const [app, v] of Object.entries(d.topbar)) { const k = topbarSettingKey(app); if (v === null) delete next[k]; else next[k] = v; }
    storedSettings.value = next;
  });
}

/** For tests: forget everything. */
export function resetLayoutEditForTests() {
  finish();
  saved.value = emptyStore();
  frameSupport.value = {};
  editMode.value = "ghost";
  pageCovers.value = 0;
}

// ------------------------------------------------------------------ edit mode
/** ⌘⇧E, the top-bar button and the palette: open the scope bar (Entire Mini every time). */
export function startEdit() {
  if (phase.peek() !== "off") return;
  returnFocus = typeof document !== "undefined" && document.activeElement instanceof HTMLElement && document.activeElement !== document.body ? document.activeElement : null;
  base = { store: structuredCloneSafe(saved.peek()), topbar: {} };
  topbarSnapshot = { ...storedSettings.peek() };
  history.value = newHistory(base);
  scope.value = { kind: "all" };
  rescoping.value = false;
  selection.value = null;
  preview.value = null;
  saveOpen.value = false;
  phase.value = "scope";
}
const structuredCloneSafe = <T,>(v: T): T => JSON.parse(JSON.stringify(v)) as T;

export function toggleEditMode() {
  if (phase.peek() === "off") startEdit();
  else requestExit();
}

/** A scope can be confirmed: a pane scope needs a picked pane, an area a usable rectangle. */
export const canConfirmScope = computed(() => {
  const s = scope.value;
  return s.kind === "all" || (s.kind === "pane" && !!s.itemId) || (s.kind === "area" && s.rect.w >= 24 && s.rect.h >= 24);
});
export function confirmScope() {
  if (phase.peek() !== "scope" || !canConfirmScope.peek()) return;
  rescoping.value = false;
  prevScope = null;
  phase.value = "editing";
  if (selection.peek() && !selectionInScope()) selection.value = null;
}
/** Set by the editor: is the current selection still inside the scope. */
let selectionInScope = () => true;
export function setSelectionScopeCheck(fn: () => boolean) { selectionInScope = fn; }

/** Back to the scope bar from editing (the toolbar's scope chip); Cancel there returns to editing. */
export function rescope(next?: Scope) {
  if (phase.peek() !== "editing") return;
  prevScope = scope.peek();
  rescoping.value = true;
  if (next) scope.value = next;
  phase.value = "scope";
}
export function cancelScope() {
  if (phase.peek() !== "scope") return;
  if (rescoping.peek() && prevScope) { scope.value = prevScope; prevScope = null; rescoping.value = false; phase.value = "editing"; return; }
  discard();
}
export function setScope(s: Scope) { scope.value = s; }
export function setEditMode(m: EditMode) { editMode.value = m; }

function finish() {
  const back = phase.peek() !== "off" ? returnFocus : null;
  returnFocus = null;
  if (back?.isConnected) queueMicrotask(() => { try { back.focus(); } catch { /* gone */ } });
  phase.value = "off";
  history.value = null;
  base = null;
  prevScope = null;
  rescoping.value = false;
  selection.value = null;
  preview.value = null;
  saveOpen.value = false;
  askingDiscard.value = false;
}

/** Throw the session away: the screen goes back to the saved store, the top-bar strip to what is stored. */
export function discard() {
  if (topbarSnapshot) storedSettings.value = topbarSnapshot;
  topbarSnapshot = null;
  finish();
}

/** Esc with nothing selected, Cancel, ⌘⇧E while editing: leave, asking first when there are unsaved changes. */
export function requestExit() {
  if (phase.peek() === "off") return;
  if (!unsaved.peek().length) { discard(); return; }
  saveOpen.value = false;
  askingDiscard.value = true; // the editor's own question (drawn above its toolbar; frame/layoutEdit/SaveDialog.tsx)
}
/** "Discard your layout changes?" is open. */
export const askingDiscard = signal(false);

// ------------------------------------------------------------------ edits
function commitDraft(fn: (d: Draft) => Draft) {
  const h = history.peek();
  if (!h) return;
  const next = fn(h.present);
  if (JSON.stringify(next) === JSON.stringify(h.present)) return;
  history.value = commit(h, next);
}

/** May this shell region be hidden? Not the ones that hold the way back, nor any whose element contains a keep marker. */
export function canHideShell(id: string): boolean {
  if (PROTECTED_SHELL.has(id) || !isShellRegion(id)) return false;
  if (typeof document === "undefined") return true;
  try {
    for (const el of document.querySelectorAll(regionSelector(id))) {
      if (el.matches(`[${KEEP_ATTR}]`) || el.querySelector(`[${KEEP_ATTR}]`) || el.closest("[data-mle-ui]")) return false;
    }
  } catch { return false; }
  return true;
}

/** Apply a patch (from a drag, the inspector or an app's runtime) to one region of the draft. One undo step. */
export function patchRegion(target: Target, id: string, patch: Record<string, unknown>): boolean {
  if (phase.peek() === "off" || !history.peek()) return false;
  if (target.owner === "shell" ? !isShellRegion(id) || id.startsWith(TOPBAR_ACTION_PREFIX)
    : target.owner === "site" ? !isSiteKey(target.site) || !isAutoRegion(id)
    : !isRegionId(id) || isShellRegion(id)) return false;
  if (fixedByTeam(target, id)) {
    toast(`“${teamLook.peek()!.name}” is your team's fixed layout: this part is set by it and cannot be changed here.`, { icon: "warn" });
    return false;
  }
  if (target.owner === "shell" && patch.hidden === true && !canHideShell(id)) {
    toast("That part holds the way back to your layout, so it stays visible.", { icon: "warn" });
    return false;
  }
  const clean = { ...patch };
  if (target.owner === "shell") for (const k of lockedKeys(id)) delete clean[k];
  if (!Object.keys(clean).length) return false;
  if (clean.hidden === false) clean.hidden = undefined;
  commitDraft((d) => {
    if (target.owner === "shell") return { ...d, store: { ...d.store, shell: withRegion(d.store.shell, id, patchOverride(d.store.shell[id], clean)) } };
    if (target.owner === "site") return { ...d, store: { ...d.store, sites: withScope(d.store.sites, target.site, (o) => withRegion(o, id, patchOverride(o[id], clean))) } };
    const cur = d.store.apps[target.appId] ?? {};
    const next = withRegion(cur, id, patchOverride(cur[id], clean));
    const apps = { ...d.store.apps };
    if (Object.keys(next).length) apps[target.appId] = next; else delete apps[target.appId];
    return { ...d, store: { ...d.store, apps } };
  });
  return true;
}

/** Several regions in one undo step (reordering siblings writes `order` on each). */
export function patchRegions(target: Target, patches: readonly { id: string; patch: Record<string, unknown> }[]) {
  const h = history.peek();
  if (!h) return;
  for (const p of patches) patchRegion(target, p.id, p.patch);
  const after = history.peek();
  if (!after || after === h) return;
  // Fold the steps into one.
  history.value = { past: h.past.concat([h.present]).slice(-100), present: after.present, future: [] };
}

/** Change one scope of a map (an app's or a site's overrides), dropping it when empty. */
function withScope(m: Record<string, Overrides>, key: string, fn: (o: Overrides) => Overrides): Record<string, Overrides> {
  const next = { ...m };
  const o = fn(m[key] ?? {});
  if (Object.keys(o).length) next[key] = o; else delete next[key];
  return next;
}

export function resetRegion(target: Target, id: string) {
  commitDraft((d) => {
    if (target.owner === "shell") return { ...d, store: { ...d.store, shell: withRegion(d.store.shell, id, null) } };
    if (target.owner === "site") return { ...d, store: { ...d.store, sites: withScope(d.store.sites, target.site, (o) => withRegion(o, id, null)) } };
    const apps = { ...d.store.apps };
    const next = withRegion(apps[target.appId] ?? {}, id, null);
    if (Object.keys(next).length) apps[target.appId] = next; else delete apps[target.appId];
    return { ...d, store: { ...d.store, apps } };
  });
}
/** Every region back to the app's own look (the session's top-bar choices too). Undoable. */
export function resetAll() {
  commitDraft((d) => ({ store: { ...d.store, shell: {}, apps: {}, sites: {} }, topbar: {} }));
}
export function undoDraft() { const h = history.peek(); if (h) history.value = undo(h); }
export function redoDraft() { const h = history.peek(); if (h) history.value = redo(h); }

/** A top-bar action hides or moves through `topbar.actions.<appId>` (the strip's own model), kept in the draft until Save. */
export function topbarEdit(appId: string, actionId: string, op: { shown: boolean } | { to: number }) {
  const manifest = appById.peek().get(appId)?.manifest;
  if (!manifest) return;
  commitDraft((d) => {
    const cur = appId in d.topbar ? d.topbar[appId] : topbarSnapshot?.[topbarSettingKey(appId)];
    const next = "shown" in op ? setActionShown(manifest, cur, actionId, op.shown) : moveAction(manifest, cur, actionId, op.to);
    return { ...d, topbar: { ...d.topbar, [appId]: next } };
  });
}

// ------------------------------------------------------------------ save and revert
async function persist(values: Record<string, unknown>): Promise<boolean> {
  try { await api.saveCoreSettings(values); return true; } catch (e) { toast(explain(e), { icon: "warn" }); return false; }
}

/** Save "My layout" for these workspaces (and the session's top-bar choices), then leave edit mode. */
export async function saveLayout(workspaces: "all" | string[]): Promise<boolean> {
  const d = draft.peek();
  if (!d) return false;
  if (workspaces !== "all" && !workspaces.length) return false;
  const value = parseStore({ ...d.store, v: 1, enabled: true, workspaces });
  const bytes = JSON.stringify(value).length;
  if (bytes > STORE_BYTES_MAX) {
    toast(`Your layout is too large to save (${Math.round(bytes / 1024)} KB). Reset some regions and try again.`, { icon: "warn" });
    return false;
  }
  const payload: Record<string, unknown> = { [LAYOUT_EDIT_KEY]: value };
  for (const [app, v] of Object.entries(d.topbar)) payload[topbarSettingKey(app)] = v;
  if (!(await persist(payload))) return false;
  saved.value = value;
  if (topbarSnapshot) {
    const next = { ...topbarSnapshot };
    for (const [app, v] of Object.entries(d.topbar)) { const k = topbarSettingKey(app); if (v === null) delete next[k]; else next[k] = v; }
    storedSettings.value = next;
  }
  topbarSnapshot = null;
  finish();
  for (const f of layoutSavedTaps) f();
  toast(workspaces === "all" ? "Layout saved to all workspaces." : `Layout saved to ${workspaces.length} workspace${workspaces.length === 1 ? "" : "s"}.`, { icon: "check" });
  return true;
}

/** "Use my layout" on or off. Off is Original: nothing applies, the edits are kept for switching back. */
export async function setLayoutEnabled(on: boolean): Promise<boolean> {
  const before = saved.peek();
  if (before.enabled === on) return true;
  const value = { ...before, enabled: on };
  saved.value = value;
  if (await persist({ [LAYOUT_EDIT_KEY]: value })) return true;
  saved.value = before;
  return false;
}

/** Revert to original (the save dialog, the palette, Settings): leave edit mode and switch My layout off. Undo switches it back. */
export async function revertToOriginal(): Promise<void> {
  if (phase.peek() !== "off") discard();
  for (const f of layoutRevertTaps) f();
  if (await setLayoutEnabled(false)) {
    toast("Back to the original layout. Your edits are kept.", { icon: "check", action: "Undo", onAction: () => { void setLayoutEnabled(true); } });
  }
}
/** "Revert This Site's Layout" (the Browser's page menu, PHASE3.md): drop one site's saved edits and persist the store. */
export async function revertSite(site: string): Promise<boolean> {
  if (!isSiteKey(site)) return false;
  const before = saved.peek();
  if (!before.sites[site]) return true;
  const { [site]: _gone, ...sites } = before.sites;
  const value = { ...before, sites };
  saved.value = value;
  if (await persist({ [LAYOUT_EDIT_KEY]: value })) { toast(`${site} is back to its own layout.`, { icon: "check" }); return true; }
  saved.value = before;
  return false;
}
export const hasSavedEdits = computed(() => Object.keys(saved.value.shell).length + Object.keys(saved.value.apps).length + Object.keys(saved.value.sites).length > 0);

// ------------------------------------------------------------------ keys (window and `layoutEdit.key` from a frame)
export const isLayoutEditKey = (v: unknown): v is LayoutEditKey => typeof v === "string" && (LAYOUT_EDIT_KEYS as readonly string[]).includes(v);

/** The combo a keydown means for the editor, if any (`Mod` is ⌘ on a Mac, Ctrl elsewhere). */
export function comboOf(e: Pick<KeyboardEvent, "key" | "metaKey" | "ctrlKey" | "shiftKey" | "altKey">, mac: boolean): LayoutEditKey | null {
  const mod = mac ? e.metaKey : e.ctrlKey;
  const k = e.key.length === 1 ? e.key.toLowerCase() : e.key;
  if (e.altKey) return null;
  if (mod && e.shiftKey && k === "e") return "Mod+Shift+E";
  if (mod && k === "z") return e.shiftKey ? "Mod+Shift+Z" : "Mod+Z";
  if (mod) return null;
  if (e.shiftKey) return null;
  if (k === "Escape") return "Escape";
  if (k === "Enter") return "Enter";
  if (k === "Delete" || k === "Backspace") return "Delete";
  return null;
}

/** Run an editor key. True when it was the editor's (the caller then stops the event). */
export function handleLayoutEditKey(combo: LayoutEditKey): boolean {
  if (combo === "Mod+Shift+E") { toggleEditMode(); return true; }
  const ph = phase.peek();
  if (ph === "off") return false;
  if (confirmDlg.peek()) return false; // the discard question has the keyboard
  switch (combo) {
    case "Escape":
      if (askingDiscard.peek()) { askingDiscard.value = false; return true; }
      if (saveOpen.peek()) { saveOpen.value = false; return true; }
      if (ph === "scope") { cancelScope(); return true; }
      if (selection.peek()) { clearOrParent(); return true; }
      requestExit();
      return true;
    case "Enter":
      if (ph === "scope") { confirmScope(); return true; }
      return false;
    case "Mod+Z": if (ph === "editing") { undoDraft(); return true; } return false;
    case "Mod+Shift+Z": if (ph === "editing") { redoDraft(); return true; } return false;
    case "Delete": {
      const s = selection.peek();
      if (ph !== "editing" || !s) return false;
      toggleHidden(s);
      return true;
    }
  }
  return false;
}

function clearOrParent() {
  const s = selection.peek();
  if (!s) return;
  if (s.owner === "shell" && hooks.selectParent()) return;
  if (s.owner !== "shell") hooks.select(s.itemId, null, s.owner === "site");
  selection.value = null;
}

/** Hide/show the selection (Delete, the inspector's Hide). */
export function toggleHidden(s: Selection) {
  const d = draft.peek();
  if (!d) return;
  if (s.owner === "shell" && s.topbar) {
    // A hidden action leaves the strip (it is listed under More › Customize actions…, where it comes back).
    topbarEdit(s.topbar.appId, s.topbar.actionId, { shown: false });
    selection.value = null;
    return;
  }
  const hide = !overrideOf(d, s)?.hidden;
  if (hide && s.owner !== "shell" && s.region.hideable === false) return;
  if (patchRegion(targetOf(s), s.region.id, { hidden: hide ? true : undefined })) sendPatch(s, { hidden: hide ? true : null });
}

// ------------------------------------------------------------------ scope helpers
/** "Entire Mini", "Pane: Agent", "Sidebar", "Area 640 × 380". */
export function scopeLabel(s: Scope, paneName: (itemId: string) => string): string {
  if (s.kind === "all") return "Entire Mini";
  if (s.kind === "area") return `Area ${Math.round(s.rect.w)} × ${Math.round(s.rect.h)}`;
  if (!s.itemId) return "Pane";
  if (s.itemId === "shell.sidebar") return "Sidebar";
  if (s.itemId === "shell.topband") return "Top bar";
  return `Pane: ${paneName(s.itemId)}`;
}

/**
 * A frame's scope in its own coordinates. A pane scope on the sidebar or the top bar (`shell.*`) includes the frames drawn inside
 * that chrome (the sidebar panel), measured by `chromeRect`.
 */
export function frameScopeFor(s: Scope, itemId: string, frameRect: Rect, chromeRect?: Rect | null): FrameScope {
  if (s.kind === "pane" && s.itemId.startsWith("shell.")) return chromeRect && rectContains(chromeRect, frameRect) ? { kind: "all" } : { kind: "none" };
  return frameScope(s, itemId, frameRect);
}

/** The shortcut as the person reads it (⌘⇧E on a Mac, Ctrl+Shift+E elsewhere). */
export const editShortcut = () => formatShortcut("Mod+Shift+E");
