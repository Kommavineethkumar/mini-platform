// Rooms on a tablet (Labs, `labs.tabletrooms`; mobile.html#tablet-rooms): the pure part. When the window is tablet-sized
// (640 to 1024 px) or the screen is touch-first (pointer: coarse) and wide enough for two panes, Rooms work by touch:
//
// - the Rooms list opens as a bottom sheet of room cards, each drawn as the screen it makes (the Rooms miniature);
// - a two-finger swipe, or one finger along the bottom edge, moves to the next or previous room;
// - two panes stand side by side and a third waits on the trailing edge as a slide-over that can be pinned in;
// - controls are at least 44 px.
//
// Nothing here touches the DOM or a signal: when the mode is on, how a split shows, the words the sheet and the slide-over
// say, and what a swipe was. state/tabletRoomsStore.ts and frame/TabletRooms.tsx are the live parts; store.ts reads
// `tabletModeFor` for `tabletMode` and `maxPanes`.

/** The narrowest window that is a tablet: two panes of MIN_PANE (280 px) and the 68 px rail fit from here. */
export const TABLET_MIN = 640;
/** The widest window that is a tablet with a mouse. A touch-first screen stays in the mode at any width from TABLET_MIN. */
export const TABLET_MAX = 1024;
/** Panes side by side in the mode; a third waits as the slide-over. */
export const SIDE_BY_SIDE = 2;
/** The columns a split may hold in the mode: two side by side and the slide-over. */
export const TABLET_COLS = 3;
/** The smallest hit target in the mode, px. */
export const HIT = 44;

export interface TabletEnv {
  /** The lab's switch. */
  on: boolean;
  /** The window's inner width, CSS px. */
  width: number;
  /** The main pointer is a finger (`(pointer: coarse)`). */
  coarse: boolean;
}

/** Is the window in the tablet mode? Never with the lab off, never below 640 px (a phone), and above 1024 px only by touch. */
export function tabletModeFor(e: TabletEnv): boolean {
  if (!e.on || !(e.width >= TABLET_MIN)) return false;
  return e.width <= TABLET_MAX || e.coarse;
}

/** How a split of `n` columns shows: `shown` stand side by side; `slide` is the column index that waits as the slide-over. */
export interface TabletSplit { shown: number; slide: number | null }
export function tabletSplit(n: number, tablet: boolean): TabletSplit {
  if (!tablet || n <= SIDE_BY_SIDE) return { shown: n, slide: null };
  return { shown: SIDE_BY_SIDE, slide: SIDE_BY_SIDE };
}

/** "3 panes" off the mode; in it a three-pane room says it folds: "2 panes side by side and Notes in the slide-over". */
export function paneCountWords(n: number, tablet: boolean, slideName?: string): string {
  if (tablet && n > SIDE_BY_SIDE) return `${SIDE_BY_SIDE} panes side by side and ${slideName ?? "1 more"} in the slide-over`;
  return `${n} ${n === 1 ? "pane" : "panes"}`;
}

/** A room card's accessible name: its name, what it makes, and whether you are in it. */
export function roomCardLabel(o: { name: string; panes: readonly string[]; current: boolean; tablet: boolean }): string {
  const n = o.panes.length;
  const what = n === 0 ? "empty" : o.tablet && n > SIDE_BY_SIDE ? `${o.panes.slice(0, SIDE_BY_SIDE).join(" beside ")}, ${o.panes[SIDE_BY_SIDE]} in the slide-over` : o.panes.join(" beside ");
  return `${o.name}: ${what}${o.current ? ", you are here" : ""}`;
}

/** The card a key moves to in a sheet of `count` cards laid out `cols` to a row, or null when the key is not a move. */
export function stepCard(at: number, count: number, cols: number, key: string): number | null {
  if (count <= 0) return null;
  const c = Math.max(1, cols);
  switch (key) {
    case "ArrowRight": return Math.min(count - 1, at + 1);
    case "ArrowLeft": return Math.max(0, at - 1);
    case "ArrowDown": return Math.min(count - 1, at + c);
    case "ArrowUp": return Math.max(0, at - c);
    case "Home": return 0;
    case "End": return count - 1;
    default: return null;
  }
}

// ---------------------------------------------------------------- swipes

// The rule for what a finished touch was lives in @mini/types/swipes, so an app frame's SDK runtime classifies touches on the
// app's page exactly as the shell classifies touches on its own surfaces (frame/frameSwipes.ts).
export { EDGE, STRAIGHT, SWIPE_MIN, classifySwipe, type SwipeDir, type Track } from "@mini/types/swipes";
