// Stage modes (docs/design/continuous-sidebar-and-modular-surfaces.md § 3): a second axis beside `layout.mode`.
//   launcher-strip  only the sidebar shows; opening anything attaches the stage to its right
//   full-shell      sidebar, top band and panes
//   full-skin       chrome shrinks away and one surface (a view, the sidebar or the island) fills the window
// Pure apart from the two signals, so the store can read them without an import cycle (as layoutModeModel.ts does).
import { signal } from "@preact/signals";
import type { LayoutMode } from "./layoutModeModel";

export type ShellStageMode = "launcher-strip" | "full-shell" | "full-skin";
export type SkinTarget =
  | { kind: "view"; id: string }   // one pane fills the window
  | { kind: "panes" }              // every pane fills the window, side by side as they are (state/bars.ts)
  | { kind: "sidebar" }            // the sidebar fills the window
  | { kind: "island" };            // the top island fills the window

export const STAGE_KEY = "mini.stageMode";
export const START_IN_STRIP_KEY = "shell.startInStrip";
/** The strip is the comfortable detent wide. */
export const STRIP_WIDTH = 300;
/** Below this the strip is the whole window anyway, and the sidebar is a sheet. */
export const STAGE_MIN_WIDTH = 800;

const MODES: readonly ShellStageMode[] = ["launcher-strip", "full-shell", "full-skin"];
/** Anything unknown is the full shell. */
export const parseStageMode = (v: unknown): ShellStageMode => (MODES.includes(v as ShellStageMode) ? (v as ShellStageMode) : "full-shell");

/** What the person chose for this window. */
export const stageRequested = signal<ShellStageMode>("full-shell");
/** What fills the window in full-skin. */
export const skinTarget = signal<SkinTarget | null>(null);

export interface StageInputs {
  requested: ShellStageMode;
  layoutMode: LayoutMode;
  paneCount: number;
  /** The core setting `shell.startInStrip`. */
  startInStrip: boolean;
  winW: number;
  /** The desktop resized the window to the strip, so a narrow window is the strip and not a phone. */
  hostResize?: boolean;
}

/** The mode the frame draws. */
export function resolveStage(i: StageInputs): ShellStageMode {
  if (i.layoutMode !== "shell") return "full-skin"; // the single-surface modes are full-skin with a named surface
  if (i.requested === "full-skin") return "full-skin";
  if (i.winW < STAGE_MIN_WIDTH && !i.hostResize) return "full-shell";
  if (i.requested === "launcher-strip") return "launcher-strip";
  if (i.paneCount === 0 && i.startInStrip) return "launcher-strip";
  return "full-shell";
}

export type StageSidebar = "full" | "rail" | "hidden";
/** The sidebar mode a stage wants, given what the window alone would pick (`base`, the store's `sidebarMode`). */
export function stageSidebarMode(stage: ShellStageMode, skin: SkinTarget | null, layoutMode: LayoutMode, base: StageSidebar): StageSidebar {
  if (layoutMode !== "shell") return base;
  if (stage === "launcher-strip") return "full";
  if (stage === "full-skin") return skin?.kind === "sidebar" ? "full" : "hidden";
  return base;
}

/** `data-skin` on the shell: only in full-skin of the workspace layout, so focus modes keep their top band. */
export function skinAttr(stage: ShellStageMode, skin: SkinTarget | null, layoutMode: LayoutMode): SkinTarget["kind"] | undefined {
  return stage === "full-skin" && layoutMode === "shell" ? skin?.kind : undefined;
}
