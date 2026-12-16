// Pane and room swipes that start over an app's frame. Touches in an app frame never reach the shell's window, so a two-finger
// swipe (or one along the bottom edge) over an app did nothing: only the shell's own surfaces stepped (state/tabletRoomsStore.ts
// `installSwipes`). While the shell at phone widths (labs.phoneshell, `phoneMode`) or Rooms on a tablet (labs.tabletrooms,
// `tabletMode`) is on at its widths, the shell tells every frame to watch (`shell.swipes {watch: true}`, right behind each new
// document's `init` through `onFrameReady`, and to every ready frame when that changes), and the frame's SDK runtime
// (sdk/js/src/swipes.ts `installSwipeWatch`) says only the direction of a swipe the app did not take for itself (`shell.swipe
// {dir}`, checked in state/bridgeMsg.ts). Lab keys are forwarded the same way (frame/labKeys.ts).
//
// The shell then does what the same swipe on its own surfaces does, under the same rules, and only from a frame of a pane that
// is on screen: in the phone mode the pane in front steps to its neighbour (`phoneSwipe`: not while the fan or the home screen
// is up); in the tablet mode a pane side by side or the dock moves to the next or previous room (not while the Rooms sheet is
// up or a pane is being dragged; the slide-over keeps its touches, as on the shell's own surfaces). A frame that is not on
// screen, one never asked, or one that sends swipes faster than a person can is not listened to.
//
// Nothing here sends anything off the device or lets anything do more: a swipe only steps between panes or rooms, as the arrows
// beside the strip and the Rooms sheet already do.
//
// Motion: a frame's swipe is only a direction (no finger to follow), so the switch is drawn as a short page turn once the step
// is done: the panes that come on screen ease in from the side the swipe came from (frame/paneSettle.ts `swipeInPane`, over
// `--dur-slow` on `--ease`), and nothing moves under reduced motion or off. Swipes closer than FRAME_SWIPE_GAP_MS are dropped
// here, and a new step lands the last one's flight first, so quick swipes never stack.
import { computed, effect } from "@preact/signals";
import type { SwipeDir } from "@mini/types/swipes";
import { columnSlots, dockOf } from "../state/layout";
import { phonePanes, phoneSwipe } from "../state/phoneShellStore";
import { dragging, layout, phoneMode, tabletMode } from "../state/store";
import { SIDE_BY_SIDE } from "../state/tabletRooms";
import { roomsSheetOpen, swipeRooms } from "../state/tabletRoomsStore";
import { allFrames, handleCentrally, onFrameReady, post, type FrameCtx } from "./bridge";
import { setPaneMotionTouched } from "./paneSettle";

/** Frames are asked to watch while either touch shell is on at its widths (both are false with their labs off). */
export const swipesWatched = computed(() => phoneMode.value || tabletMode.value);

/** Swipes from frames closer together than this are one too many: a person's two swipes are never this close. */
export const FRAME_SWIPE_GAP_MS = 300;

/** Tell a frame that just got its `init` (every new document) to watch; nothing is sent while neither mode is on. */
export function postSwipesTo(ctx: FrameCtx): void {
  if (swipesWatched.peek()) post(ctx, { type: "shell.swipes", watch: true });
}

/**
 * Is the frame of layout item `itemId` one a swipe may start over? In the phone mode the pane in front; in the tablet mode a pane
 * side by side or the dock (not the slide-over, which keeps its touches). Never a sidebar panel or a frame of another window.
 */
export function swipeFromHere(itemId: string): boolean {
  if (phoneMode.peek()) return phonePanes().shown?.id === itemId;
  if (!tabletMode.peek()) return false;
  const l = layout.peek();
  const side = columnSlots(l, l.mode).slice(0, SIDE_BY_SIDE);
  return side.some((c) => c?.id === itemId) || dockOf(l)?.id === itemId;
}

let lastAt = -Infinity;
/**
 * A swipe a frame of item `itemId` reported: what the same swipe on the shell's own surfaces does. False when nothing moved, the
 * frame is not one a swipe may start over, neither mode is on, or it came too soon after the last one.
 */
export function runFrameSwipe(itemId: string, dir: SwipeDir, now: number = Date.now()): boolean {
  if (!swipesWatched.peek() || !swipeFromHere(itemId)) return false;
  if (now - lastAt < FRAME_SWIPE_GAP_MS) return false;
  lastAt = now;
  // A person's fingers did this, even though the shell's window never saw them: panes may move now (paneSettle.ts), so the
  // pane or room that comes on screen eases in from the side of the swipe (state/stepMotion.ts) instead of popping in.
  setPaneMotionTouched(true);
  if (phoneMode.peek()) return phoneSwipe(dir);
  // The Rooms sheet is modal, and a pane in mid-drag is not a swipe (as `installSwipes` has it).
  if (roomsSheetOpen.peek() || dragging.peek() !== null) return false;
  return swipeRooms(dir);
}

let dispose: (() => void) | null = null;
/** Hear frames' swipes and keep every frame told whether to watch. Idempotent; called once by Frame.tsx. */
export function wireFrameSwipes(): () => void {
  if (dispose) return dispose;
  handleCentrally("shell.swipe", (ctx, msg) => { runFrameSwipe(ctx.itemId, msg.dir); });
  // Every new document starts with no listener: it hears whether to watch right behind its `init`.
  const offReady = onFrameReady(postSwipesTo);
  let before = false;
  const off = effect(() => {
    const on = swipesWatched.value;
    const was = before;
    before = on;
    if (on === was) return;
    for (const c of allFrames()) if (c.ready) post(c, { type: "shell.swipes", watch: on });
  });
  dispose = () => { off(); offReady(); lastAt = -Infinity; dispose = null; };
  return dispose;
}
