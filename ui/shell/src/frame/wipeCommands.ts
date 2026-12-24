// Theme wipe in the palette (labs.wipe, state/themeWipe.ts). Spread into frame/commands.ts. Listed only while the lab is on;
// run by name while it is off (a stale menu or shortcut), it does nothing.
import { labWipe } from "../state/labSignals";
import { paletteOpen, resolvedTheme } from "../state/store";
import { flipThemeWithWipe } from "../state/themeWipeShell";

export const WIPE_FLIP = "theme.wipe";

export const WIPE_COMMANDS: Record<string, () => void> = {
  [WIPE_FLIP]: () => {
    if (!labWipe.peek()) return;
    paletteOpen.value = false;
    // After the palette has closed, so the picture the line sweeps over is the window without it.
    requestAnimationFrame(() => flipThemeWithWipe());
  },
};

export const WIPE_PALETTE_COMMANDS: { name: string; title: string; sub: string; keywords: string[]; icon: string; available: () => boolean }[] = [
  {
    name: WIPE_FLIP,
    get title() { return resolvedTheme.value === "dark" ? "Sweep to light theme" : "Sweep to dark theme"; },
    sub: "A line sweeps across the window and brings in the other theme. Hold both Shift keys to do it by hand",
    keywords: ["theme", "wipe", "dark", "light", "switch", "flip", "toggle", "mode", "appearance", "sweep", "labs"],
    icon: "wand",
    available: () => labWipe.value,
  },
];
