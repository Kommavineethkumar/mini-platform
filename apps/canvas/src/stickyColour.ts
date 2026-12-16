// The colour a person last gave a sticky note, kept on this device, so the next sticky they place looks like the ones
// before it. Read where a new sticky's colours are chosen (kinds.ts `DEFAULT_FILL`); written when the colour bar
// recolours a sticky (ColourBar.tsx). Nothing else reads it: imports, mind maps and agents keep their own colours.
import type { Fill } from "./model";

export const STICKY_COLOUR_KEY = "canvas.stickyColour";
const COLOURS: readonly Fill[] = ["neutral", "accent", "ok", "progress", "danger", "private"];

/** The sticky colour remembered on this device, or null when there is none (or storage cannot be read). */
export function recallStickyColour(): Fill | null {
  try {
    const v = globalThis.localStorage?.getItem(STICKY_COLOUR_KEY);
    return v && (COLOURS as readonly string[]).includes(v) ? (v as Fill) : null;
  } catch { return null; }
}

/** Remember `fill` as the colour for the next new sticky. */
export function rememberStickyColour(fill: Fill): void {
  if (!COLOURS.includes(fill)) return;
  try { globalThis.localStorage?.setItem(STICKY_COLOUR_KEY, fill); } catch { /* storage full or blocked: the default colour stays */ }
}
