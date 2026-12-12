// "The bar knows the pane" (Labs: `labs.bar`, design hub command.html#bar), the next step: the bar as a lens on one pane
// among several. While it is open over a pane only the other panes dim; Tab with nothing typed moves it to the next pane
// (Shift+Tab to the one before) so that pane's commands lead; ⇧⌘K (Ctrl+Shift+K elsewhere) inside the window opens it
// for the whole window instead of a pane. The palette uses these only while the lab is on.
import { effect, signal } from "@preact/signals";
import { labBar } from "../../state/labs";
import { paletteOpen } from "../../state/store";
import { BAR_MIN_PANE } from "./bar";

export interface PaneBox { id: string; left: number; top: number; width: number; height: number }

/** Panes whose tops differ by less than this read as one row (columns side by side), so left to right decides. */
const ROW_SLOP = 8;

/** The panes in reading order: row by row from the top (columns, then the dock under them), left to right in a row. */
export function paneReadingOrder(boxes: readonly PaneBox[]): PaneBox[] {
  return [...boxes].sort((a, b) => (Math.abs(a.top - b.top) < ROW_SLOP ? a.left - b.left : a.top - b.top) || a.left - b.left);
}

/** Can the bar open over this pane (the same test as `barPlacement`). */
export const holdsBar = (b: PaneBox): boolean => b.width >= BAR_MIN_PANE && b.height > 0;

/**
 * Where Tab (dir 1) or Shift+Tab (dir -1) moves the bar from the pane `from`: the next pane in reading order that can hold
 * the bar, wrapping. Null when no other pane can (Tab then keeps its usual job). A pane too narrow for the bar is skipped,
 * since the bar could not point at it.
 */
export function nextBarPane(boxes: readonly PaneBox[], from: string | null | undefined, dir: 1 | -1): string | null {
  const order = paneReadingOrder(boxes);
  const n = order.length;
  if (!n) return null;
  const at = order.findIndex((b) => b.id === from);
  // From no pane (or one not on screen), Tab starts at the first pane and Shift+Tab at the last.
  const start = at < 0 ? (dir === 1 ? -1 : n) : at;
  for (let step = 1; step <= n; step++) {
    const b = order[(((start + dir * step) % n) + n) % n]!;
    if (b.id !== from && holdsBar(b)) return b.id;
  }
  return null;
}

/** The boxes to dim while the bar is open over `anchor`: every other pane on screen. */
export const dimBoxes = (boxes: readonly PaneBox[], anchor: string): PaneBox[] => boxes.filter((b) => b.id !== anchor);

/** The panes on screen, as Panes.tsx draws them (`section.pane[data-pane]`), in window px. Hidden ones have no box. */
export function readPaneBoxes(doc: Document = document): PaneBox[] {
  const out: PaneBox[] = [];
  for (const el of doc.querySelectorAll<HTMLElement>("section.pane[data-pane]")) {
    const r = el.getBoundingClientRect();
    if (r.width > 0 && r.height > 0 && el.dataset.pane) out.push({ id: el.dataset.pane, left: r.left, top: r.top, width: r.width, height: r.height });
  }
  return out;
}

/** The bar is open for the whole window (in-window ⇧⌘K), not for a pane. Reset when the bar closes. */
export const barWholeWindow = signal(false);
// However the bar closes (Escape, ⌘K, a command), the next ⌘K opens over the pane again.
effect(() => { if (!paletteOpen.value) barWholeWindow.value = false; });

/**
 * In-window ⇧⌘K (Ctrl+Shift+K elsewhere). With the lab on: opens the bar for the whole window; pressed while the bar is
 * open over a pane, it widens to the window; pressed again, it closes. With the lab off it is ⌘K, as before.
 */
export function windowBarKey(): void {
  if (!labBar.peek()) { paletteOpen.value = !paletteOpen.peek(); return; }
  if (paletteOpen.peek() && barWholeWindow.peek()) { paletteOpen.value = false; return; }
  barWholeWindow.value = true;
  paletteOpen.value = true;
}
