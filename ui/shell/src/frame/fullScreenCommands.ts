// Full screen as a palette command (and F11 on Windows and Linux, Frame.tsx), spread into frame/commands.ts. One command whose
// row says what it does now. The desktop does the work and reports back (state/fullScreen.ts), so the row follows the window.
import { f11IsFullScreen, fullScreen, fullScreenAvailable, requestFullScreen } from "../state/fullScreen";
import { shellStageMode } from "../state/stageMode";
import { paletteOpen } from "../state/store";

export const FULL_SCREEN_SHORTCUT = "F11";

/** Go full screen, or leave it. The palette is closed first so it does not come along. */
export function toggleFullScreen(): void {
  paletteOpen.value = false;
  requestFullScreen(!fullScreen.peek());
}

export const FULL_SCREEN_COMMANDS: Record<string, () => void> = { toggleFullScreen };

export const FULL_SCREEN_PALETTE_COMMANDS: { name: string; title: string; sub: string; keywords: string[]; icon: string; available: () => boolean; readonly shortcut?: string }[] = [
  {
    name: "toggleFullScreen", title: "Full screen", sub: "Hide the title bar and fill the screen", keywords: ["full screen", "fullscreen", "f11", "maximize", "maximise", "presentation", "present"], icon: "window",
    // Not in the launcher strip: the strip is a narrow window, which native full screen does not take.
    available: () => !fullScreen.value && fullScreenAvailable(shellStageMode.value === "launcher-strip"),
    get shortcut() { return f11IsFullScreen() ? FULL_SCREEN_SHORTCUT : undefined; },
  },
  {
    name: "toggleFullScreen", title: "Exit full screen", sub: "Go back to a window", keywords: ["exit", "leave", "full screen", "fullscreen", "f11", "restore"], icon: "window",
    // Always the way out while in full screen, whatever the stage is.
    available: () => fullScreen.value,
    get shortcut() { return f11IsFullScreen() ? FULL_SCREEN_SHORTCUT : undefined; },
  },
];
