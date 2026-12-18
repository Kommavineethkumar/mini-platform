// The site colour on a selected pinned tile (frame/sidebar/Arc.tsx). A Browser publishes the colour its page paints
// (`accent` on the row); this module treats it as untrusted text, drops a colour that is no colour of its own (white, black, grey),
// and returns two colours that each hold the non-text bar against the sidebar surface of one scheme. CSS picks the scheme.
import { contrastRatio, type Rgb } from "@mini/kit";
import { readPageColor } from "./cardInk";

/** The sidebar surfaces the ring sits on (the `--sb-ring` fallbacks in sidebar.css), light and dark. */
const LIGHT_SURFACE: Rgb = [0xe9 / 255, 0xeb / 255, 0xf0 / 255];
const DARK_SURFACE: Rgb = [0x2a / 255, 0x2a / 255, 0x2f / 255];
/** WCAG 1.4.11 asks 3:1 for a boundary; the real surface is translucent, so a little more is asked here. */
const RING_RATIO = 3.2;
/** Spread between the strongest and weakest channel below which a colour counts as grey. */
const NEUTRAL_SPREAD = 0.08;
const STEP = 0.02;

const byte = (c: number) => Math.round(Math.min(1, Math.max(0, c)) * 255);
const snap = (c: Rgb): Rgb => [byte(c[0]) / 255, byte(c[1]) / 255, byte(c[2]) / 255];
const mix = (a: Rgb, b: Rgb, t: number): Rgb => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
const css = (c: Rgb) => `rgb(${byte(c[0])}, ${byte(c[1])}, ${byte(c[2])})`; // style-ok: writes a measured colour, not a literal

/** The colour moved toward `end` in small steps until it reads against `surface`. Black and white both clear the bar by far. */
function reading(color: Rgb, end: Rgb, surface: Rgb): Rgb {
  let c = snap(color);
  for (let t = STEP; contrastRatio(c, snap(surface)) < RING_RATIO && t <= 1 + STEP; t += STEP) c = snap(mix(color, end, Math.min(1, t)));
  return c;
}

/** The ring and tint colours for a published colour, or null when there is none worth showing. */
export function pinAccent(raw: unknown): { light: string; dark: string } | null {
  const color = readPageColor(raw);
  if (!color) return null;
  if (Math.max(...color) - Math.min(...color) < NEUTRAL_SPREAD) return null;
  return { light: css(reading(color, [0, 0, 0], LIGHT_SURFACE)), dark: css(reading(color, [1, 1, 1], DARK_SURFACE)) };
}
