// The Lasso area picker as a palette command and a shortcut (docs/superpowers/specs/2026-11-26-lasso-design.md, part 5), spread into frame/commands.ts.
import { lassoPrefs } from "../state/lasso";
import { startLassoCapture } from "../state/lassoCapture";
import { paletteOpen, toast } from "../state/store";

/** ⌘⇧2 / Ctrl+Shift+2. Only while focus is in the shell itself: a key pressed inside an app or a native page does not reach it. */
export const LASSO_CAPTURE_SHORTCUT = "Mod+Shift+2";

/** Pick an area and ask the app under it for a picture; the palette is closed first so it is not in the way. */
export function captureWithLasso(): void {
  paletteOpen.value = false;
  if (!startLassoCapture()) toast("Selection shortcuts are off. Turn them on in Settings › Agent › Selection shortcuts to capture an area.", { icon: "warn" });
}

export const LASSO_COMMANDS: Record<string, () => void> = { "lasso.capture": captureWithLasso };

export const LASSO_PALETTE_COMMANDS: { name: string; title: string; sub: string; keywords: string[]; icon: string; available: () => boolean; shortcut?: string }[] = [
  { name: "lasso.capture", title: "Capture an area of the screen", sub: "Choose a rectangle, then ask about the picture", keywords: ["lasso", "capture", "screenshot", "area", "region", "select", "picture", "image", "snip"], icon: "window", available: () => lassoPrefs.value.enabled, shortcut: LASSO_CAPTURE_SHORTCUT },
];
