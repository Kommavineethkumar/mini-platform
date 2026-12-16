// Which way the last pane or room step went, for the motion only. A swipe (on the shell's own surfaces or over an app frame,
// frame/frameSwipes.ts) or the phone strip's arrows step to the next or previous pane or room; the panes that come on screen
// for that step then ease in from that side (frame/paneSettle.ts `swipeInPane`) instead of growing in place, so the switch
// reads as a turn of the page. Nothing here changes what is shown or where: the step itself is already done when a pane reads
// this, and a pane that mounts for any other reason a moment later sees nothing (the note is only good for STEP_MOTION_MS).
import type { SwipeDir } from "./tabletRooms";

/** How long after a step a pane that comes on screen still counts as brought by it (ms): one render, with room to spare. */
export const STEP_MOTION_MS = 400;

let last: { dir: SwipeDir; at: number } | null = null;

/** A step to the next or previous pane or room is about to happen. */
export function noteStep(dir: SwipeDir, now: number = Date.now()): void { last = { dir, at: now }; }
/** The step did not happen after all (an edge, no rooms, a switch already under way): nothing should slide. */
export function clearStep(): void { last = null; }
/** The way the step that is bringing panes on screen went, or null when there was none just now. */
export function stepDir(now: number = Date.now()): SwipeDir | null {
  if (!last) return null;
  if (now - last.at > STEP_MOTION_MS || now < last.at) { last = null; return null; }
  return last.dir;
}
