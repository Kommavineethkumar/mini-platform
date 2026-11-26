import type { ComponentType } from "preact";
import type { ViewItem } from "../../state/layout";
import type { PackFrame } from "../../state/themePack";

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

// Classic is absent: it is Frame.tsx's own path. Later frames are added here by editing this file.
export const FRAMES: Partial<Record<PackFrame, FrameDef>> = {};

/** The frame's def, or null for classic and for a frame that is not registered yet. */
export function frameDef(frame: PackFrame): FrameDef | null {
  return FRAMES[frame] ?? null;
}
