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

/** One finger's path: where it went down and where it is now (client px). */
export interface Track { x0: number; y0: number; x1: number; y1: number }

/** How far a swipe must travel along its axis, px. */
export const SWIPE_MIN = 80;
/** An edge swipe starts this close to the bottom of the window, px (the band where iPadOS switches apps). */
export const EDGE = 24;
/** Horizontal travel must be at least this many times the vertical, so a scroll is never a swipe. */
export const STRAIGHT = 2;

/** "next" (fingers moved left, as turning a page), "prev" (moved right), or null when this was not a room swipe. */
export type SwipeDir = "next" | "prev";

const dx = (t: Track) => t.x1 - t.x0;
const dy = (t: Track) => t.y1 - t.y0;
const level = (t: Track) => Math.abs(dx(t)) >= SWIPE_MIN && Math.abs(dx(t)) >= STRAIGHT * Math.abs(dy(t));

/**
 * What a finished touch was. Two fingers that both travelled level and the same way are a room swipe anywhere; one finger
 * is a room swipe only when it went down within EDGE of the bottom of a window `height` px tall. Three or more fingers,
 * a pinch (fingers apart) or a diagonal are nothing.
 */
export function classifySwipe(tracks: readonly Track[], height: number): SwipeDir | null {
  if (tracks.length === 2) {
    const [a, b] = tracks as [Track, Track];
    if (!level(a) || !level(b) || Math.sign(dx(a)) !== Math.sign(dx(b))) return null;
    return dx(a) + dx(b) < 0 ? "next" : "prev";
  }
  const t = tracks[0];
  if (tracks.length === 1 && t) {
    if (height - t.y0 > EDGE || !level(t)) return null;
    return dx(t) < 0 ? "next" : "prev";
  }
  return null;
}
