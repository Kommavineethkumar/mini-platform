// What a finished touch was, for the shell's room and pane swipes: Rooms on a tablet (`labs.tabletrooms`) moves to the next or
// previous room, the shell at phone widths (`labs.phoneshell`) steps to the next or previous pane. One rule for both ends: the
// shell classifies touches on its own surfaces with it (ui/shell/src/state/tabletRoomsStore.ts `installSwipes`), and an app
// frame's SDK runtime classifies touches on the app's page with it (sdk/js/src/swipes.ts `installSwipeWatch`) and says only the
// direction, `shell.swipe {dir}`, and only while the shell asked (`shell.swipes {watch: true}`).

/** One finger's path: where it went down and where it is now (client px). */
export interface Track { x0: number; y0: number; x1: number; y1: number }

/** How far a swipe must travel along its axis, px. */
export const SWIPE_MIN = 80;
/** An edge swipe starts this close to the bottom of the window, px (the band where iPadOS switches apps). */
export const EDGE = 24;
/** Horizontal travel must be at least this many times the vertical, so a scroll is never a swipe. */
export const STRAIGHT = 2;

/** "next" (fingers moved left, as turning a page), "prev" (moved right). */
export const SWIPE_DIRS = ["next", "prev"] as const;
export type SwipeDir = (typeof SWIPE_DIRS)[number];
export const isSwipeDir = (v: unknown): v is SwipeDir => typeof v === "string" && (SWIPE_DIRS as readonly string[]).includes(v);

const dx = (t: Track) => t.x1 - t.x0;
const dy = (t: Track) => t.y1 - t.y0;
const level = (t: Track) => Math.abs(dx(t)) >= SWIPE_MIN && Math.abs(dx(t)) >= STRAIGHT * Math.abs(dy(t));

/**
 * What a finished touch was. Two fingers that both travelled level and the same way are a swipe anywhere; one finger is a
 * swipe only when it went down within EDGE of the bottom of a window `height` px tall. Three or more fingers, a pinch
 * (fingers apart) or a diagonal are nothing.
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
