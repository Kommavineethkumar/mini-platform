// Zoom out to the desk in the palette (labs.zoomout, state/labs.ts). Spread into frame/commands.ts. Listed only while the
// lab is on; run by name while it is off (a stale menu or shortcut), each does nothing.
import { labZoomOut } from "../state/labs";
import { canUndoDeskMove, closeDesk, toggleDesk, undoDeskMove } from "../state/zoomDeskStore";
import { paletteOpen } from "../state/store";

export const ZOOM_TOGGLE = "zoomout.toggle";
export const ZOOM_UNDO = "zoomout.undoMove";
/** The desk's key: ⌘⇧D on a Mac, Ctrl+Shift+D elsewhere (state/shortcutsModel.ts DEFAULT_KEYS). */
export const ZOOM_SHORTCUT = "Mod+Shift+D";

const run = (fn: () => void) => () => { if (!labZoomOut.peek()) return; paletteOpen.value = false; fn(); };

export const ZOOM_COMMANDS: Record<string, () => void> = {
  [ZOOM_TOGGLE]: run(toggleDesk),
  [ZOOM_UNDO]: run(() => { undoDeskMove(); }),
  "zoomout.close": run(closeDesk),
};

export const ZOOM_PALETTE_COMMANDS: { name: string; title: string; sub: string; keywords: string[]; icon: string; available: () => boolean; shortcut?: string }[] = [
  { name: ZOOM_TOGGLE, title: "Zoom out to the desk", sub: "See every room at once, drag a pane from one room to another, zoom into any room", keywords: ["zoom", "zoom out", "desk", "overview", "rooms", "all rooms", "mission control", "expose", "move pane", "labs"], icon: "columns", available: () => labZoomOut.value, shortcut: ZOOM_SHORTCUT },
  { name: ZOOM_UNDO, title: "Undo the last desk move", sub: "Put the pane you moved between rooms back where it was", keywords: ["undo", "desk", "move", "pane", "room", "zoom out"], icon: "refresh", available: () => labZoomOut.value && canUndoDeskMove.value },
];
