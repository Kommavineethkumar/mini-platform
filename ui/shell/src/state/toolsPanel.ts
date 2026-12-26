// The side panel on the right of the window: the place for tools (an inspector, the Agent, notes beside a design), the
// way a design tool keeps its properties on the right while the list of pages stays on the left.
//
// It is the layout's one "sidebar-panel" view. Where that view is drawn is a preference: on the right, as its own
// full-height column beside the stage (the default), or on the left inside the sidebar (how it was before). Nothing
// about the layout model changes, so every way of putting a view in the side panel keeps working: drag, the pane menu,
// `openView({slot: "sidebar-panel"})`, saved layouts.
//
// The right-hand column needs room. In a narrow window, on a phone, in a single-surface layout mode, in a runtime
// window and while one view fills the window, the panel is drawn in the sidebar instead (or not at all, as before), so
// the stage is never squeezed and the view is never lost.
//
// The pure parts (`toolsPlacement`, `clampToolsWidth`, `hideSidePanels`, `showSidePanels`) take everything they read as
// arguments and are unit-tested; the signals below persist the preference and feed them.
import { computed, signal } from "@preact/signals";

// Its own small store: the shell's `ls` helper lives in store.ts, which imports this file's signals.
const ls = {
  get<T>(key: string, fallback: T): T {
    try { const raw = localStorage.getItem(key); return raw === null ? fallback : (JSON.parse(raw) as T); } catch { return fallback; }
  },
  set(key: string, value: unknown): void {
    try { localStorage.setItem(key, JSON.stringify(value)); } catch { /* private mode or a full disk: the choice lasts for this window */ }
  },
};

export type ToolsSide = "left" | "right";
/** `right`: drawn as the right column. `collapsed`: it belongs on the right but is closed. `left`: drawn in the sidebar. */
export type ToolsPlacement = "right" | "collapsed" | "left";

export const TOOLS_MIN_W = 240;
export const TOOLS_MAX_W = 520;
export const TOOLS_DEFAULT_W = 300;
/** Narrower than this, the window has no room for a right column beside the stage. */
export const TOOLS_MIN_WINDOW = 900;
/** What the stage always keeps beside the right column. */
export const TOOLS_STAGE_MIN = 360;
export const TOOLS_KEY_STEP = 16;

export interface PlacementInput {
  side: ToolsSide;
  open: boolean;
  /** The layout mode is the ordinary shell (not a single-surface mode). */
  shell: boolean;
  /** The stage is the full shell (not the launcher strip, not one view filling the window). */
  fullStage: boolean;
  phone: boolean;
  runtimeWindow: boolean;
  winW: number;
}

/** Where the side panel is drawn. */
export function toolsPlacement(p: PlacementInput): ToolsPlacement {
  if (p.side !== "right") return "left";
  if (!p.shell || p.phone || p.runtimeWindow || p.winW < TOOLS_MIN_WINDOW) return "left";
  // One view filling the window hides every side surface; the panel comes back with the shell.
  if (!p.fullStage) return "collapsed";
  return p.open ? "right" : "collapsed";
}

/** A width the right column may have in a window `winW` wide whose sidebar takes `sidebarW`. */
export function clampToolsWidth(w: unknown, winW = Number.POSITIVE_INFINITY, sidebarW = 0): number {
  const n = typeof w === "number" && Number.isFinite(w) ? Math.round(w) : TOOLS_DEFAULT_W;
  const room = Math.floor(winW - sidebarW - TOOLS_STAGE_MIN);
  const max = Math.max(TOOLS_MIN_W, Math.min(TOOLS_MAX_W, room));
  return Math.max(TOOLS_MIN_W, Math.min(max, n));
}

export const isToolsSide = (v: unknown): v is ToolsSide => v === "left" || v === "right";

/** What both side surfaces looked like before "Hide side panels", so "Show side panels" gives back exactly that. */
export interface SidesMemo { sidebarHidden: boolean; toolsOpen: boolean }
export interface SidesState { sidebarHidden: boolean; toolsOpen: boolean; memo: SidesMemo | null }

/** Both side surfaces are out of the way (the stage has the whole window width). */
export const sidesHidden = (s: Pick<SidesState, "sidebarHidden" | "toolsOpen">): boolean => s.sidebarHidden && !s.toolsOpen;

/** Hide the sidebar and the side panel together, remembering what was showing. */
export function hideSidePanels(s: SidesState): SidesState {
  if (sidesHidden(s)) return s;
  return { sidebarHidden: true, toolsOpen: false, memo: { sidebarHidden: s.sidebarHidden, toolsOpen: s.toolsOpen } };
}

/** Bring back what "Hide side panels" hid. With nothing remembered (they were hidden one by one), both come back. */
export function showSidePanels(s: SidesState): SidesState {
  const memo = s.memo && !sidesHidden(s.memo) ? s.memo : { sidebarHidden: false, toolsOpen: true };
  return { sidebarHidden: memo.sidebarHidden, toolsOpen: memo.toolsOpen, memo: null };
}

// ---------------------------------------------------------------- the preference

const savedSide = ls.get<unknown>("mini.sidePanelSide", "right");
export const toolsSide = signal<ToolsSide>(isToolsSide(savedSide) ? savedSide : "right");
export const toolsOpen = signal<boolean>(ls.get<unknown>("mini.sidePanelOpen", true) !== false);
export const toolsWidth = signal<number>(clampToolsWidth(ls.get<unknown>("mini.sidePanelWidth", TOOLS_DEFAULT_W)));
export const sidesMemo = signal<SidesMemo | null>(null);
/** True while the right column's edge is being dragged (the stage stops animating and iframes stop taking the pointer). */
export const toolsResizing = signal(false);

export function setToolsSide(side: ToolsSide): void {
  if (!isToolsSide(side)) return;
  toolsSide.value = side;
  ls.set("mini.sidePanelSide", side);
}
export function setToolsOpen(open: boolean): void {
  toolsOpen.value = open;
  ls.set("mini.sidePanelOpen", open);
}
export function setToolsWidth(w: number, winW?: number, sidebarW?: number): void {
  const next = clampToolsWidth(w, winW, sidebarW);
  toolsWidth.value = next;
  ls.set("mini.sidePanelWidth", next);
}

/** Registered by the frame (it knows the layout mode, the stage and the window): what `toolsPlacement` reads. */
const env = signal<(() => Omit<PlacementInput, "side" | "open">) | null>(null);
export function registerToolsEnv(read: () => Omit<PlacementInput, "side" | "open">): void { env.value = read; }

/** Where the side panel is drawn now. Until the frame registers, it stays where it always was: in the sidebar. */
export const toolsPlace = computed<ToolsPlacement>(() => {
  const read = env.value;
  if (!read) return "left";
  return toolsPlacement({ side: toolsSide.value, open: toolsOpen.value, ...read() });
});
