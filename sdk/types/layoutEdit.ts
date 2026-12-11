// Layout editor: the shared model (docs/design/layout-editor/DESIGN.md). Pure functions, no imports, no DOM: the shell, the
// in-app edit runtime (sdk/js/src/layoutEdit.ts) and the tests use the same code.
//
// A *region* is a named block of the UI. The shell's own chrome names its regions (`shell.sidebar`, `shell.topband`, …), an
// app names its main blocks with `data-mini-region="composer"`, and anything else is found from the DOM and gets an
// `auto:<selector>` id. A person's edits are *overrides* per region (spacing, size, border, weight, order, visibility). They are
// stored in the core setting `layoutEdit.v1`, applied as one generated stylesheet keyed on the region ids, and never
// edit the app's own CSS. "Original" is the store being off or empty.

export const LAYOUT_EDIT_VERSION = 1;
/** The core setting the store lives under (PUT /api/v1/settings). */
export const LAYOUT_EDIT_KEY = "layoutEdit.v1";
/** Attribute an app puts on a block to name it. */
export const REGION_ATTR = "data-mini-region";
/** Optional human label for a region (inspector breadcrumb). */
export const REGION_LABEL_ATTR = "data-mini-region-label";
/** An app opts a whole subtree out (a canvas, a terminal grid) with `data-mini-region="off"`. */
export const REGION_OFF = "off";

export type EditMode = "ghost" | "skeleton";
export const EDIT_MODES: readonly EditMode[] = ["ghost", "skeleton"];

export interface Rect { x: number; y: number; w: number; h: number }
export type Scope =
  | { kind: "all" }
  | { kind: "pane"; itemId: string }
  | { kind: "area"; rect: Rect };
export const SCOPE_KINDS = ["all", "pane", "area"] as const;

/** Four sides in CSS px. */
export interface Sides { t: number; r: number; b: number; l: number }

export interface RegionOverride {
  padding?: Partial<Sides>;
  margin?: Partial<Sides>;
  /** Space between children (flex and grid parents). */
  gap?: number;
  /** All four borders, px. 0 = none. */
  border?: number;
  radius?: number;
  /** Fixed size in px. Absent = the app's own. */
  width?: number;
  height?: number;
  bold?: boolean;
  /** Position among siblings (flex and grid parents only). */
  order?: number;
  hidden?: boolean;
}
export type Overrides = Record<string, RegionOverride>;

export interface LayoutEditStore {
  v: 1;
  /** False = Original: nothing below is applied (the edits are kept for switching back). */
  enabled: boolean;
  /** Where "My layout" applies: every workspace, or these workspace ids. */
  workspaces: "all" | string[];
  /** `shell.*` region ids. */
  shell: Overrides;
  /** Per app id, region ids local to that app. */
  apps: Record<string, Overrides>;
  /** Per site origin (Mini browser pages): `auto:` selector ids. */
  sites: Record<string, Overrides>;
}

export const emptyStore = (): LayoutEditStore => ({ v: 1, enabled: true, workspaces: "all", shell: {}, apps: {}, sites: {} });

// ------------------------------------------------------------------ limits
export const LIMITS = {
  space: { min: 0, max: 200 },
  /** Margins may pull a block closer (negative), within reason. */
  margin: { min: -64, max: 200 },
  gap: { min: 0, max: 200 },
  border: { min: 0, max: 8 },
  radius: { min: 0, max: 64 },
  size: { min: 8, max: 4000 },
  order: { min: -50, max: 50 },
  regionsPerScope: 400,
  scopes: 200,
  idChars: 400,
  workspaceIds: 200,
} as const;

// ------------------------------------------------------------------ region ids
const SHELL_ID = /^shell\.[A-Za-z0-9_.:-]{1,80}$/;
const NAMED_ID = /^[A-Za-z0-9_][A-Za-z0-9_.:/-]{0,80}$/;
/** What may appear in an `auto:` selector: tags, classes, ids, `:nth-of-type(n)` and the child combinator. No quotes, braces, backslashes or `;`. */
const AUTO_BODY = /^[A-Za-z0-9_\-.#:()> ]{1,380}$/;

export function isShellRegion(id: string): boolean { return SHELL_ID.test(id); }
export function isAutoRegion(id: string): boolean { return id.startsWith("auto:") && id.length <= LIMITS.idChars && AUTO_BODY.test(id.slice(5)) && !id.includes("/*"); }
/** A region id the store accepts: `shell.x`, an app's own name, or `auto:<selector>`. */
export function isRegionId(id: unknown): id is string {
  return typeof id === "string" && id.length > 0 && id.length <= LIMITS.idChars && id !== REGION_OFF && (isAutoRegion(id) || isShellRegion(id) || NAMED_ID.test(id));
}
const cssStr = (s: string) => s.replace(/["\\\n\r]/g, "");
/** The CSS selector of a region. Named regions use the attribute, `auto:` ids are the selector itself. */
export function regionSelector(id: string): string {
  if (id.startsWith("auto:")) return id.slice(5);
  return `[${REGION_ATTR}="${cssStr(id)}"]`;
}

// ------------------------------------------------------------------ sanitising
const num = (v: unknown, min: number, max: number): number | undefined => {
  if (typeof v !== "number" || !Number.isFinite(v)) return undefined;
  return Math.round(Math.min(max, Math.max(min, v)) * 10) / 10;
};
function sides(v: unknown, min: number, max: number): Partial<Sides> | undefined {
  if (!v || typeof v !== "object") return undefined;
  const o = v as Record<string, unknown>;
  const out: Partial<Sides> = {};
  for (const k of ["t", "r", "b", "l"] as const) { const n = num(o[k], min, max); if (n !== undefined) out[k] = n; }
  return Object.keys(out).length ? out : undefined;
}
/** Clamp and drop anything unknown. Returns null when nothing is left. */
export function sanitizeOverride(v: unknown): RegionOverride | null {
  if (!v || typeof v !== "object") return null;
  const o = v as Record<string, unknown>;
  const out: RegionOverride = {};
  const padding = sides(o.padding, LIMITS.space.min, LIMITS.space.max); if (padding) out.padding = padding;
  const margin = sides(o.margin, LIMITS.margin.min, LIMITS.margin.max); if (margin) out.margin = margin;
  const gap = num(o.gap, LIMITS.gap.min, LIMITS.gap.max); if (gap !== undefined) out.gap = gap;
  const border = num(o.border, LIMITS.border.min, LIMITS.border.max); if (border !== undefined) out.border = border;
  const radius = num(o.radius, LIMITS.radius.min, LIMITS.radius.max); if (radius !== undefined) out.radius = radius;
  const width = num(o.width, LIMITS.size.min, LIMITS.size.max); if (width !== undefined) out.width = width;
  const height = num(o.height, LIMITS.size.min, LIMITS.size.max); if (height !== undefined) out.height = height;
  const order = num(o.order, LIMITS.order.min, LIMITS.order.max); if (order !== undefined) out.order = Math.round(order);
  if (typeof o.bold === "boolean") out.bold = o.bold;
  if (o.hidden === true) out.hidden = true;
  return Object.keys(out).length ? out : null;
}
export function sanitizeOverrides(v: unknown): Overrides {
  const out: Overrides = {};
  if (!v || typeof v !== "object") return out;
  let n = 0;
  for (const [id, raw] of Object.entries(v as Record<string, unknown>)) {
    if (n >= LIMITS.regionsPerScope) break;
    if (!isRegionId(id)) continue;
    const ov = sanitizeOverride(raw);
    if (ov) { out[id] = ov; n++; }
  }
  return out;
}
function sanitizeMap(v: unknown, keyOk: (k: string) => boolean): Record<string, Overrides> {
  const out: Record<string, Overrides> = {};
  if (!v || typeof v !== "object") return out;
  let n = 0;
  for (const [k, raw] of Object.entries(v as Record<string, unknown>)) {
    if (n >= LIMITS.scopes) break;
    if (!keyOk(k)) continue;
    const ov = sanitizeOverrides(raw);
    if (Object.keys(ov).length) { out[k] = ov; n++; }
  }
  return out;
}
/** Validate a stored value on every read. Anything unusable is the empty store (Original). */
export function parseStore(v: unknown): LayoutEditStore {
  if (!v || typeof v !== "object") return emptyStore();
  const o = v as Record<string, unknown>;
  if (o.v !== 1) return emptyStore();
  const ws = o.workspaces;
  const workspaces: "all" | string[] = Array.isArray(ws)
    ? ws.filter((x): x is string => typeof x === "string" && x.length > 0 && x.length <= 120).slice(0, LIMITS.workspaceIds)
    : "all";
  return {
    v: 1,
    enabled: o.enabled !== false,
    workspaces: workspaces === "all" ? "all" : workspaces,
    shell: sanitizeOverrides(o.shell),
    apps: sanitizeMap(o.apps, (k) => k.length > 0 && k.length <= 120),
    sites: sanitizeMap(o.sites, (k) => /^[a-z0-9.-]+(:\d+)?$/i.test(k) && k.length <= 120),
  };
}

// ------------------------------------------------------------------ what applies
/** Does "My layout" apply in this workspace? (`null` = no workspace known: it does when it applies to all.) */
export function appliesTo(store: LayoutEditStore, workspaceId: string | null | undefined): boolean {
  if (!store.enabled) return false;
  if (store.workspaces === "all") return true;
  return !!workspaceId && store.workspaces.includes(workspaceId);
}
export const countOverrides = (o: Overrides) => Object.keys(o).length;
export function countStore(s: LayoutEditStore): number {
  let n = countOverrides(s.shell);
  for (const a of Object.values(s.apps)) n += countOverrides(a);
  for (const a of Object.values(s.sites)) n += countOverrides(a);
  return n;
}
export const isEmptyStore = (s: LayoutEditStore) => countStore(s) === 0;

// ------------------------------------------------------------------ CSS
const px = (n: number) => `${n}px`;
const side = (name: string, s: Partial<Sides> | undefined): string[] => {
  if (!s) return [];
  const m: [keyof Sides, string][] = [["t", "top"], ["r", "right"], ["b", "bottom"], ["l", "left"]];
  return m.filter(([k]) => s[k] !== undefined).map(([k, edge]) => `${name}-${edge}:${px(s[k]!)}!important`);
};
/** The declarations of one override (each `!important`, so they win over the app's CSS). */
export function overrideDeclarations(o: RegionOverride): string[] {
  const d: string[] = [];
  if (o.hidden) return ["display:none!important"];
  d.push(...side("padding", o.padding), ...side("margin", o.margin));
  if (o.gap !== undefined) d.push(`gap:${px(o.gap)}!important`);
  if (o.border !== undefined) d.push(o.border === 0 ? "border-width:0!important" : `border-width:${px(o.border)}!important`, ...(o.border > 0 ? ["border-style:solid!important"] : []));
  if (o.radius !== undefined) d.push(`border-radius:${px(o.radius)}!important`);
  if (o.width !== undefined) d.push(`width:${px(o.width)}!important`, "flex:0 0 auto!important");
  if (o.height !== undefined) d.push(`height:${px(o.height)}!important`);
  if (o.order !== undefined) d.push(`order:${o.order}!important`);
  return d;
}
/**
 * One stylesheet for a set of overrides. `prefix` scopes every selector (the shell uses `html`, so overrides outrank single-class
 * rules). Selectors come from `regionSelector`, whose ids were validated by `isRegionId`; anything else is skipped.
 */
export function overridesCss(o: Overrides, prefix = "html"): string {
  const rules: string[] = [];
  for (const [id, ov] of Object.entries(o)) {
    if (!isRegionId(id)) continue;
    const sel = `${prefix} ${regionSelector(id)}`;
    const d = overrideDeclarations(ov);
    if (d.length) rules.push(`${sel}{${d.join(";")}}`);
    if (ov.bold !== undefined && !ov.hidden) rules.push(`${sel},${sel} *{font-weight:${ov.bold ? 700 : "inherit"}!important}`);
  }
  return rules.join("\n");
}

// ------------------------------------------------------------------ editing
export type EditablePath = "padding" | "margin" | "gap" | "border" | "radius" | "width" | "height" | "bold" | "order" | "hidden";
/** Merge a patch into an override (`undefined` on a key clears it); an empty result is `null`. Result is sanitised. */
export function patchOverride(base: RegionOverride | undefined, patch: Record<string, unknown>): RegionOverride | null {
  const next: Record<string, unknown> = { ...(base ?? {}) };
  for (const [k, v] of Object.entries(patch)) {
    if (v === undefined || v === null) delete next[k];
    else if ((k === "padding" || k === "margin") && typeof v === "object" && base?.[k]) next[k] = { ...(base[k] as object), ...(v as object) };
    else next[k] = v;
  }
  return sanitizeOverride(next);
}
/** Set (or with `null` remove) one region's override in a copy of `o`. */
export function withRegion(o: Overrides, id: string, ov: RegionOverride | null): Overrides {
  const next = { ...o };
  if (ov && Object.keys(ov).length) next[id] = ov; else delete next[id];
  return next;
}

/** A bounded undo/redo history of whole values. Pure: every call returns a new history. */
export interface History<T> { past: T[]; present: T; future: T[] }
export const HISTORY_MAX = 100;
export const newHistory = <T,>(present: T): History<T> => ({ past: [], present, future: [] });
export function commit<T>(h: History<T>, next: T): History<T> {
  if (Object.is(next, h.present)) return h;
  return { past: [...h.past, h.present].slice(-HISTORY_MAX), present: next, future: [] };
}
export const canUndo = <T,>(h: History<T>) => h.past.length > 0;
export const canRedo = <T,>(h: History<T>) => h.future.length > 0;
export function undo<T>(h: History<T>): History<T> {
  if (!h.past.length) return h;
  return { past: h.past.slice(0, -1), present: h.past[h.past.length - 1]!, future: [h.present, ...h.future] };
}
export function redo<T>(h: History<T>): History<T> {
  if (!h.future.length) return h;
  return { past: [...h.past, h.present], present: h.future[0]!, future: h.future.slice(1) };
}

// ------------------------------------------------------------------ geometry and scope
export const rectsIntersect = (a: Rect, b: Rect): boolean => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
export const rectContains = (outer: Rect, inner: Rect): boolean => inner.x >= outer.x && inner.y >= outer.y && inner.x + inner.w <= outer.x + outer.w && inner.y + inner.h <= outer.y + outer.h;
export function normalizeRect(r: Rect): Rect {
  const x = Math.min(r.x, r.x + r.w), y = Math.min(r.y, r.y + r.h);
  return { x, y, w: Math.abs(r.w), h: Math.abs(r.h) };
}
/** A rectangle must be at least this big to be a scope (a stray click is not one). */
export const MIN_AREA = 24;
export const isUsableArea = (r: Rect) => r.w >= MIN_AREA && r.h >= MIN_AREA;
/** Move a rectangle into another coordinate space (`origin` = where that space starts in this one). */
export const toLocal = (r: Rect, origin: { x: number; y: number }): Rect => ({ x: r.x - origin.x, y: r.y - origin.y, w: r.w, h: r.h });

/** A region is editable when its box touches the scope (an area includes regions that are only partly inside). */
export function inScope(scope: Scope, box: Rect, paneRects: Readonly<Record<string, Rect>> = {}, paneOf?: string): boolean {
  switch (scope.kind) {
    case "all": return true;
    case "pane": return paneOf === scope.itemId || (!!paneRects[scope.itemId] && rectContains(paneRects[scope.itemId]!, box));
    case "area": return rectsIntersect(scope.rect, normalizeRect(box));
  }
}
/** Fully or only partly inside an area (the editor marks partial ones). */
export function areaCoverage(area: Rect, box: Rect): "none" | "partial" | "full" {
  if (!rectsIntersect(area, box)) return "none";
  return rectContains(area, box) ? "full" : "partial";
}
/**
 * What a frame is told about the scope, in the frame's own coordinates: `all` (everything editable), `none` (nothing: the frame is
 * outside the scope), or `rect` (an area, so only regions touching it are editable).
 */
export type FrameScope = { kind: "all" } | { kind: "none" } | { kind: "rect"; rect: Rect };
export function frameScope(scope: Scope, itemId: string, frameRect: Rect): FrameScope {
  switch (scope.kind) {
    case "all": return { kind: "all" };
    case "pane": return scope.itemId === itemId ? { kind: "all" } : { kind: "none" };
    case "area": return rectsIntersect(scope.rect, frameRect) ? { kind: "rect", rect: toLocal(scope.rect, frameRect) } : { kind: "none" };
  }
}
export function frameScopeAllows(s: FrameScope, box: Rect): boolean {
  return s.kind === "all" || (s.kind === "rect" && rectsIntersect(s.rect, box));
}

// ------------------------------------------------------------------ bridge messages (CONTRACT § 5, "Layout editing")
/** What a region looks like to the inspector (measured by whoever owns the DOM). */
export interface RegionInfo {
  id: string;
  label: string;
  /** Whose region: `shell`, or the app id (the shell maps it to a name). */
  owner: string;
  /** Breadcrumb from the outermost region down to this one. */
  path: string[];
  box: Rect;
  padding: Sides;
  margin: Sides;
  gap: number;
  border: number;
  radius: number;
  bold: boolean;
  /** The parent lays children out with flex or grid, so `order` and `gap` take effect. */
  reorderable: boolean;
  /** The region's own display is flex or grid, so `gap` takes effect (absent = true). */
  gapable?: boolean;
  /** False for the root and anything whose loss would strand the person (absent = true). */
  hideable?: boolean;
  /** `auto:` ids come from the DOM, named ones from `data-mini-region`. */
  auto: boolean;
}
/** Shell → app. */
export type LayoutEditToApp =
  | { type: "layoutEdit.apply"; overrides: Overrides }
  | { type: "layoutEdit.enter"; mode: EditMode; scope: FrameScope; overrides: Overrides }
  | { type: "layoutEdit.mode"; mode: EditMode }
  | { type: "layoutEdit.scope"; scope: FrameScope }
  | { type: "layoutEdit.overrides"; overrides: Overrides }
  | { type: "layoutEdit.patch"; id: string; patch: Record<string, unknown> }
  /** `id` omitted = select nothing (the bridge envelope wants strings, so there is no `null`). */
  | { type: "layoutEdit.select"; id?: string }
  | { type: "layoutEdit.exit" };
/** App → shell. */
export type LayoutEditFromApp =
  | { type: "layoutEdit.ready"; supported: true }
  | { type: "layoutEdit.selected"; region: RegionInfo | null }
  | { type: "layoutEdit.change"; id: string; patch: Record<string, unknown> }
  /** Several changes that are ONE undo step (a reorder moves every sibling). */
  | { type: "layoutEdit.changes"; changes: { id: string; patch: Record<string, unknown> }[] }
  | { type: "layoutEdit.regions"; count: number }
  /** A key the shell owns, pressed while the app has focus: the runtime forwards it (the shell never sees keys typed inside an iframe). */
  | { type: "layoutEdit.key"; combo: LayoutEditKey };
/**
 * `Mod` is ⌘ on macOS and Ctrl elsewhere. The runtime forwards `Mod+Shift+E` always (it starts edit mode), `Mod+Shift+L` in normal mode
 * (it toggles the shell's Look panel, docs/design/quick-style/DESIGN.md) and the rest only while editing. This is the one list of keys a
 * frame forwards to the shell (a frame's keys never reach the shell on their own); no other generic "reserved keys" list exists.
 */
export const LAYOUT_EDIT_KEYS = ["Mod+Shift+E", "Mod+Shift+L", "Escape", "Mod+Z", "Mod+Shift+Z", "Delete", "Enter"] as const;
export type LayoutEditKey = (typeof LAYOUT_EDIT_KEYS)[number];
/** The forwarded key that toggles the Look panel. Only SDK apps' own code may send it, never a website (apps/browser/src/siteLayout.ts `PAGE_KEYS`). */
export const QUICK_STYLE_KEY: LayoutEditKey = "Mod+Shift+L";
export const LAYOUT_EDIT_APP_TYPES = ["layoutEdit.ready", "layoutEdit.selected", "layoutEdit.change", "layoutEdit.changes", "layoutEdit.regions", "layoutEdit.key"] as const;

// ------------------------------------------------------------------ Phase 3: websites in the Mini Browser (docs/design/layout-editor/PHASE3.md)
/** Phase 3: websites in the Mini Browser. Only between the shell and the first-party Browser's frame (`dev.mini.browser`). */
export type SiteLayoutToBrowser =
  /** What applies to websites; the Browser re-validates it with `parseStore` and applies `appliesTo` with its own workspace. */
  | { type: "layoutEdit.sites"; sites: Record<string, Overrides>; enabled?: boolean; workspaces?: "all" | string[] }
  /** One edit-session message for the Browser's active ordinary page. */
  | { type: "layoutEdit.page"; msg: LayoutEditToApp };
export type SiteLayoutFromBrowser =
  | { type: "layoutEdit.sitesWanted" }
  /** "Revert This Site's Layout": remove `sites[site]` from the saved store. */
  | { type: "layoutEdit.siteRevert"; site: string }
  /** "Change This Site's Layout…" in the Browser's Page actions (flow BRW-23): start the editor in Pane scope on the sending Browser pane. */
  | { type: "layoutEdit.siteEdit" }
  /** What the page's runtime said, filed under `sites[site]` (the site comes from the Browser's record of the tab, never the page). */
  | { type: "layoutEdit.page"; site: string; msg: LayoutEditFromApp };
/** The key rule of `parseStore`'s `sites` (host name, optional port). */
export const isSiteKey = (k: unknown): k is string => typeof k === "string" && k.length > 0 && k.length <= 120 && /^[a-z0-9.-]+(:\d+)?$/i.test(k);
