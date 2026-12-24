// The Linux desktop's accent colour, as the System accent. WebKit's `AccentColor` is the person's own colour on macOS, but
// always the same blue on Linux, so there the desktop app reads the colour (the settings portal: GNOME 47, KDE Plasma) and
// tells the shell through `window.__MINI_SHELL__.desktopAccent("#rrggbb" | null)`. The shell shows the nearest of its own
// accents (state/appearance.ts ACCENTS), whose contrast is measured in both themes, and app frames get the same one.
import { signal } from "@preact/signals";
import type { Accent } from "./appearanceSettings";

/** The accent "System" stands for on this desktop; null for the kit's own blue (and everywhere but Linux). */
export const desktopAccent = signal<Accent | null>(null);

/** The shell's accent nearest to `#rrggbb` by hue. Blues (and teal) are the kit's own blue: null. */
export function nearestAccent(hex: string): Accent | null {
  const m = /^#([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i.exec(hex);
  if (!m) return null;
  const [r, g, b] = [m[1], m[2], m[3]].map((x) => parseInt(x!, 16) / 255) as [number, number, number];
  const max = Math.max(r, g, b);
  const d = max - Math.min(r, g, b);
  if (d < 0.17) return "graphite";
  const turn = max === r ? ((g - b) / d + 6) % 6 : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
  const hue = turn * 60;
  if (hue < 14 || hue >= 345) return "red";
  if (hue < 70) return "orange";
  if (hue < 175) return "green";
  if (hue < 255) return null;
  return hue < 300 ? "violet" : "pink";
}

/** Called by the desktop. Exposed as `window.__MINI_SHELL__.desktopAccent`. */
export function receiveDesktopAccent(raw: unknown): boolean {
  if (raw !== null && typeof raw !== "string") return false;
  desktopAccent.value = raw === null ? null : nearestAccent(raw);
  return true;
}
