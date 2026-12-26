// Within thumb reach (Labs): on a phone held in one hand, the top of the screen is the hardest place to reach, and that
// is where a narrow session keeps its lane tabs, its live bar and (at the end of a long lane) its add field. With the
// switch on, a small dock rests at the bottom of the screen with what a thumb needs most:
//   - the lane before and the lane after, one press each (the tabs stay at the top for reading),
//   - a row of dots, one per lane, the shown lane drawn long, a lane with cards new to you lit,
//   - "Add a card" for the lane shown, which takes you to its add field, and
//   - Raise hand, once the live session has started.
// These are the plain rules; ThumbDock.tsx draws them.

/** The lab is on only when the setting is exactly `true`. */
export const THUMB_REACH_SETTING = "labsThumbReach";
export function thumbReachLab(settings: Record<string, unknown> | undefined): boolean {
  return settings?.[THUMB_REACH_SETTING] === true;
}

export interface DockLane { id: string; title: string; add: string }

/** One press to the lane next door: where it goes and what its button says. */
export interface Step { at: number; label: string }

export interface Dock {
  prev: Step | null;
  next: Step | null;
  /** What the add button says for the lane shown (the lane's own wording, "Add an idea"). */
  add: string;
  /** The lane shown, for the line under the add button. */
  title: string;
}

/** What the dock offers with lane `at` shown. No wrapping: at the first lane there is no "before". */
export function dockOf(lanes: readonly DockLane[], at: number): Dock | null {
  const here = lanes[at];
  if (!here) return null;
  const before = at > 0 ? lanes[at - 1] : undefined;
  const after = lanes[at + 1];
  return {
    prev: before ? { at: at - 1, label: `Back to ${before.title}` } : null,
    next: after ? { at: at + 1, label: `On to ${after.title}` } : null,
    add: here.add,
    title: here.title,
  };
}

/** One dot per lane: the lane shown, and whether a hidden lane has cards new to you. */
export interface Dot { id: string; on: boolean; fresh: boolean }
export function dotsOf(lanes: readonly DockLane[], at: number, fresh: (lane: string) => boolean = () => false): Dot[] {
  return lanes.map((l, i) => ({ id: l.id, on: i === at, fresh: i !== at && fresh(l.id) }));
}

/** Where the lane came from, so the name in the dock slides in from the same side as the lane above it. */
export function slideFrom(before: number, now: number): "next" | "prev" | null {
  if (before === now) return null;
  return now > before ? "next" : "prev";
}
