// The Terminal's own chrome by keyboard: the row of tabs, and the dividers between split panes. Pure key tables; App.tsx
// moves the focus and the panes.
import { RATIO_MIN, type SplitDir } from "./layout";

/** Where an arrow, Home or End moves in the row of `count` tabs, wrapping at the ends; null for any other key. */
export function tabStep(key: string, at: number, count: number): number | null {
  if (count <= 0 || at < 0) return null;
  switch (key) {
    case "ArrowRight": return (at + 1) % count;
    case "ArrowLeft": return (at - 1 + count) % count;
    case "Home": return 0;
    case "End": return count - 1;
    default: return null;
  }
}

/** One arrow press moves a divider by this share of the split. */
export const DIVIDER_STEP = 0.05;

/** The ratio a key gives a divider: the arrows across it, Home and End to its limits, Enter evens the two sides out. */
export function dividerKey(key: string, dir: SplitDir, ratio: number): number | null {
  const [less, more] = dir === "row" ? ["ArrowLeft", "ArrowRight"] : ["ArrowUp", "ArrowDown"];
  const to = key === less ? ratio - DIVIDER_STEP : key === more ? ratio + DIVIDER_STEP
    : key === "Home" ? RATIO_MIN : key === "End" ? 1 - RATIO_MIN : key === "Enter" ? 0.5 : null;
  return to === null ? null : Math.min(1 - RATIO_MIN, Math.max(RATIO_MIN, to));
}
