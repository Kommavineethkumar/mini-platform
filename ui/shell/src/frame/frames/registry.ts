import type { ComponentType } from "preact";
import type { ViewItem } from "../../state/layout";
import type { PackFrame } from "../../state/themePack";
import { lamp } from "./lamp/LampFrame";
import { leaf } from "./leaf/LeafFrame";
import { ruler } from "./ruler/RulerFrame";
import { wall } from "./wall/WallFrame";
import { poster } from "./poster/PosterFrame";
import { island } from "./island/IslandFrame";
import { dial } from "./dial/DialFrame";
import { sheet } from "./sheet/SheetFrame";
import { tint } from "./tint/TintFrame";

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
// A new frame provides frames/<name>/<Name>Frame.tsx (Chrome, PaneHead, the FrameDef, registered below) and <name>.css, every
// rule under :root[data-frame="<name>"], pack tokens only. It builds on the shared pieces rather than re-writing them:
//   ../model         what is open, current, busy; the focused app's rows, each row's state, a view's title, the "new" action
//   ../actions       what its controls press: app buttons (open, drag, context menu), close, palette, account menu, "new",
//                    split, and DragRegion for the chrome that drags the window
//   ../useCurrent    the current row with a press shown at once and undone when the app does not follow
//   ../indicator     the sliding mark beside the current item on either axis (--i-pos/--i-size), scrolled into view only when the current changes
//   ../FrameField    Browser's band inside a pane head ("bare" for a field drawn as a line)
//   ../frames.css    the stage inset (it sets --frame-left/--frame-top), flat panes under any material, the seam
//                    (--frame-seam*), and the hit box/drawn shape pattern (.frame-hit with --hit/--draw)
// and a case in ../frames.browser.mjs (CASES) checked against its mock at 1280 and 390.
//
// Frame.tsx and Panes.tsx import this file, so a frame's module must never reach them: it imports state/ modules and leaf
// pieces (the ones above, ../../WindowCaption, ../../windowDrag, ../../sidebar/*), never ../../commands, ../../paneCommands,
// ../../TopBand, ../../ViewActions, ../../Frame or ../../Panes. ../../commands imports paneCommands, which imports Panes,
// which imports this file: a module loaded first then reads a half-initialised export (src/importOrder.ui.test.ts catches it).
export const FRAMES: Partial<Record<PackFrame, FrameDef>> = { lamp, ruler, leaf, wall, poster, island, dial, sheet, tint };

/** The frame's def, or null for classic and for a frame that is not registered yet. */
export function frameDef(frame: PackFrame): FrameDef | null {
  return FRAMES[frame] ?? null;
}
