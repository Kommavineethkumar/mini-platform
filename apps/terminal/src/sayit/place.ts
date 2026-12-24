// Labs: Say what you want done. Where the panel stands in its pane, so that the prompt, or the output it is about, stays readable.
// Pure: no DOM.

/** Less room than this and the panel lies over the line rather than being too low to read. */
export const PANEL_MIN = 190;
/** With this much room under the prompt, that is where it goes. */
const ENOUGH = 300;

/** A pane this wide has room for the panel beside what was printed, which mostly keeps to the left. */
export const WIDE = 720;

export interface Spot { side: "below" | "above" | "top" | "right"; /** From the top of the pane, or from its foot when `above`. */ at: number; max: number }

/**
 * `top` and `bottom`: the cursor's line in the pane, in pixels. `near`: the field for words stands at the prompt, under it or right
 * above it. Otherwise the panel is about the output over the prompt: it stands at the right of a wide pane, and in a narrow one with no
 * room below it goes to the top and leaves the output's last lines in sight.
 */
export function spotFor(pane: number, line: { top: number; bottom: number }, near: boolean, width = 0, gap = 6): Spot {
  if (!near && width >= WIDE) return { side: "right", at: gap, max: Math.max(0, pane - gap * 2) };
  const all = Math.max(0, pane - gap * 2), top = Math.min(Math.max(line.top, 0), pane), bottom = Math.min(Math.max(line.bottom, 0), pane);
  const under = pane - bottom - gap * 2, over = top - gap * 2;
  const max = (room: number) => Math.round(Math.min(all, Math.max(room, PANEL_MIN)));
  if (under >= ENOUGH || under >= over) return under >= PANEL_MIN ? { side: "below", at: Math.round(bottom + gap), max: max(under) } : { side: "above", at: gap, max: max(all) };
  if (near) return over >= PANEL_MIN ? { side: "above", at: Math.round(pane - top + gap), max: max(over) } : { side: "above", at: gap, max: max(all) };
  // The end of the output says why it failed: about four of its lines stay in sight.
  return { side: "top", at: gap, max: max(over - (line.bottom - line.top) * 4) };
}
