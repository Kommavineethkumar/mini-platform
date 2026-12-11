// Narrow window (flow SHL-30). Under 800 px (state/packLayout.ts `NARROW_W`) the sidebar leaves the page's side and the top
// band's sidebar button, Mod+\ and the palette open it as a sheet over the panes (Frame.tsx): Escape or a press outside closes
// it and focus goes back to where it was (Sidebar.tsx `useFocusScope`). When the window widens past 800 px the sidebar is
// back at the side, so a sheet left open from the narrow window is put away rather than floating over it.
import { effect } from "@preact/signals";
import { narrowHides } from "../state/packLayout";
import { sidebarSheet, winW } from "../state/store";
import { sidebarPeeking } from "../state/sidebarPeek";
import { packNarrowRule } from "../state/themePack";

/** Did the window just stop being narrow (the sidebar comes back to the side)? */
export const leavesNarrow = (wasNarrow: boolean, isNarrow: boolean): boolean => wasNarrow && !isNarrow;

/** Follow the window's width; returns the stop function. */
export function wireNarrowSheet(): () => void {
  let was = narrowHides(winW.peek(), packNarrowRule.peek());
  return effect(() => {
    const now = narrowHides(winW.value, packNarrowRule.value);
    const left = leavesNarrow(was, now);
    was = now;
    // A pointer peek (flow TAB-27) keeps its own rules: it goes when the pointer leaves.
    if (left && sidebarSheet.peek() && !sidebarPeeking.peek()) sidebarSheet.value = false;
  });
}
