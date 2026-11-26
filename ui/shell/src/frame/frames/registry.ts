import type { ComponentType } from "preact";
import type { ViewItem } from "../../state/layout";
import type { PackFrame } from "../../state/themePack";
import { lamp } from "./lamp/LampFrame";

export interface PaneHeadProps {
  item: ViewItem;
  focusedPane: boolean;
  multi: boolean;
  pos?: "first" | "mid" | "last";
  /** A head puts this on the part that drags the pane. */
  onPointerDown?: (e: PointerEvent) => void;
}

export interface FrameDef {
  id: PackFrame;
  /** Everything outside the panes: switcher, lists, island, strip. Rendered where Sidebar and TopBand are today. */
  Chrome: ComponentType;
  /** Replaces PaneHeader inside each pane. Absent: the pane has no head. */
  PaneHead?: ComponentType<PaneHeadProps>;
  /** Where Browser's hosted toolbar goes: one per pane, one for the focused pane, or none. */
  field: "pane" | "focused" | "none";
}

// Classic is absent: it is Frame.tsx's own path. Each frame lives in frames/<name>/ and is added here by editing this file.
//
// Frame.tsx and Panes.tsx import this file, so a frame's module must never reach them: it imports state/ modules and leaf
// pieces (../FrameField, ../model, ../../WindowCaption, ../../windowDrag, ../../sidebar/commands), never ../../commands,
// ../../paneCommands, ../../TopBand, ../../Frame or ../../Panes. ../../commands imports paneCommands, which imports Panes,
// which imports this file: a module loaded first then reads a half-initialised export (src/importOrder.ui.test.ts catches it).
// The palette opens with `paletteOpen.value = true`, as Sidebar.tsx does.
export const FRAMES: Partial<Record<PackFrame, FrameDef>> = { lamp };

/** The frame's def, or null for classic and for a frame that is not registered yet. */
export function frameDef(frame: PackFrame): FrameDef | null {
  return FRAMES[frame] ?? null;
}
