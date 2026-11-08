// Pure model of the shell's surfaces (CONTRACT § 3.14, AK7): which status lines the sidebar footer draws, which settings pages
// Settings lists, what the person's picker shows, and the ticker that looks at a status surface. state/surfaces.ts wires it.
import type { AppSurfaces, StatusData, StatusPlacement, SurfaceInfo } from "@mini/types";

export interface Placed { appId: string; appName: string; surface: SurfaceInfo }

/** The Settings section a settings-page surface takes the place of (`section`), if the shell has such a section. */
export const REPLACEABLE_SECTIONS = ["diagnostics"] as const;

const flat = (list: readonly AppSurfaces[]): Placed[] => list.flatMap((a) => a.surfaces.map((surface) => ({ appId: a.appId, appName: a.name, surface })));

/** Status surfaces the person has on and that sit at `placement`, in the order the apps were listed. */
export function statusAt(list: readonly AppSurfaces[], placement: StatusPlacement): Placed[] {
  return flat(list).filter((p) => p.surface.type === "status" && p.surface.on && p.surface.placement === placement);
}

/** Settings pages that are on and do not replace a core section: they get their own entry in Settings. */
export function settingsPages(list: readonly AppSurfaces[]): Placed[] {
  return flat(list).filter((p) => p.surface.type === "settings-page" && p.surface.on && !replaces(p.surface.section));
}

/** The page (if any) that takes the place of the core Settings section `section`. */
export function replacement(list: readonly AppSurfaces[], section: string): Placed | undefined {
  return flat(list).find((p) => p.surface.type === "settings-page" && p.surface.on && p.surface.section === section);
}

const replaces = (s: string | undefined): boolean => !!s && (REPLACEABLE_SECTIONS as readonly string[]).includes(s);

/** The Settings navigation value of an app's page, and back. */
export const PAGE_PREFIX = "page:";
export const pageValue = (p: { appId: string; surface: { id: string } }) => `${PAGE_PREFIX}${p.appId}/${p.surface.id}`;
export function parsePageValue(v: unknown): { appId: string; surface: string } | null {
  if (typeof v !== "string" || !v.startsWith(PAGE_PREFIX)) return null;
  const rest = v.slice(PAGE_PREFIX.length);
  const i = rest.lastIndexOf("/");
  return i > 0 && i < rest.length - 1 ? { appId: rest.slice(0, i), surface: rest.slice(i + 1) } : null;
}

/** What the picker shows for one app: the surfaces the shell draws (the others are the app's business), with plain wording. */
export interface PickerRow {
  id: string;
  title: string;
  description?: string;
  kind: string;
  on: boolean;
  /** The places a status line can be drawn; empty for other types. */
  placements: StatusPlacement[];
  placement: StatusPlacement | null;
  /** "Shown in the sidebar footer" style summary of where it appears now. */
  where: string;
}

const PLACE_LABEL: Record<string, string> = { "sidebar-footer": "Sidebar footer", topbar: "Top bar" };
export const placementLabel = (p: string): string => PLACE_LABEL[p] ?? p;

export function pickerRows(app: AppSurfaces | undefined): PickerRow[] {
  return (app?.surfaces ?? []).filter((s) => s.placed).map((s) => ({
    id: s.id, title: s.title, description: s.description, kind: s.type, on: s.on,
    placements: s.type === "status" ? s.placements : [], placement: s.placement,
    where: !s.on ? "Off" : s.type === "status" ? (s.placement ? placementLabel(s.placement) : "Sidebar footer") : s.type === "settings-page" ? (replaces(s.section) ? `Settings, in ${s.section}` : "Settings") : s.type,
  }));
}

/** The picker's entries for the app's context menu: one per surface the shell draws, a plain label with a tick when on. */
export function menuRows(app: AppSurfaces | undefined): { id: string; label: string; on: boolean }[] {
  return pickerRows(app).map((r) => ({ id: r.id, label: r.title, on: r.on }));
}

/** Apply a `surfaces.changed` event or a PUT answer to the list without asking the host again. Pure. */
export function applyChange(list: readonly AppSurfaces[], appId: string, next: SurfaceInfo): AppSurfaces[] {
  return list.map((a) => (a.appId === appId ? { ...a, surfaces: a.surfaces.map((s) => (s.id === next.id ? next : s)) } : a));
}

// ---------------------------------------------------------------- a status line

const TINTS = ["accent", "ok", "warn", "danger"];

/** Read the host's answer for a status surface; the host already checked it, this keeps a bad answer from breaking the footer. */
export function readStatus(v: unknown): StatusData | null {
  if (!v || typeof v !== "object" || Array.isArray(v)) return null;
  const o = v as Record<string, unknown>;
  if (typeof o.text !== "string" || !o.text) return null;
  const progress = typeof o.progress === "number" && o.progress >= 0 && o.progress <= 1 ? o.progress : undefined;
  const menu = Array.isArray(o.menu) ? o.menu.flatMap((m) => {
    const r = m as Record<string, unknown> | null;
    return r && typeof r.id === "string" && typeof r.label === "string" && typeof r.view === "string" ? [{ id: r.id, label: r.label, view: r.view }] : [];
  }).slice(0, 5) : undefined;
  return {
    text: o.text.slice(0, 24),
    icon: typeof o.icon === "string" && /^[a-z0-9-]{1,40}$/.test(o.icon) ? o.icon : undefined,
    tooltip: typeof o.tooltip === "string" ? o.tooltip.slice(0, 200) : undefined,
    progress, tint: TINTS.includes(o.tint as string) ? (o.tint as StatusData["tint"]) : undefined,
    menu: menu?.length ? menu : undefined,
  };
}

export const statusKey = (p: { appId: string; surface: { id: string } }) => `${p.appId}/${p.surface.id}`;

export interface TickerDeps {
  setTimer: (fn: () => void, ms: number) => unknown;
  clearTimer: (t: unknown) => void;
  /** False while the window is hidden or Mini is locked: no look is taken, and the next one waits for `resume()`. */
  active: () => boolean;
}

export interface Ticker {
  /** Take a look now, then every `refreshSec` seconds. */
  start(): void;
  /** The window shows again or Mini unlocked: look now if the ticker was paused. */
  resume(): void;
  /** The surface was turned off or removed: no more looks, no timer left. */
  stop(): void;
  readonly running: boolean;
}

/** Looks at one status surface on a timer. Never two looks in flight, never a timer after `stop()`, nothing while inactive. */
export function createTicker(look: () => Promise<unknown>, refreshSec: number, deps: TickerDeps): Ticker {
  const every = Math.max(2, Math.min(3600, Number.isFinite(refreshSec) ? Math.round(refreshSec) : 5)) * 1000;
  let timer: unknown;
  let alive = false;
  let busy = false;
  let paused = false;
  const clear = () => { if (timer !== undefined) { deps.clearTimer(timer); timer = undefined; } };
  const arm = () => { clear(); if (alive) timer = deps.setTimer(fire, every); };
  const fire = () => {
    timer = undefined;
    if (!alive) return;
    if (!deps.active()) { paused = true; return; }
    if (busy) { arm(); return; }
    busy = true;
    void look().catch(() => {}).finally(() => { busy = false; arm(); });
  };
  return {
    start() { if (alive) return; alive = true; paused = false; fire(); },
    resume() { if (alive && paused) { paused = false; fire(); } },
    stop() { alive = false; paused = false; clear(); },
    get running() { return alive; },
  };
}
