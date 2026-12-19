// Rooms on a tablet (Labs, `labs.tabletrooms`), the live part: whether the Rooms sheet and the slide-over are open, pinning
// the slide-over in, and the swipes that move between rooms. The pure part is state/tabletRooms.ts; the views are
// frame/TabletRooms.tsx and the slide-over in frame/Panes.tsx. `tabletMode` (store.ts) is false with the lab off, so none of
// this does anything then, at any width.
import { effect, signal, untracked } from "@preact/signals";
import type { Context } from "@mini/types";
import { sameContext } from "./contextSwitch";
import { announce } from "./announce";
import { labTabletRooms } from "./labSignals";
import { columnSlots, dockOf } from "./layout";
import { enterRoom, roomEntriesApplied, rooms, stepRoom } from "./roomsStore";
import { clearStep, noteStep } from "./stepMotion";
import { appName } from "./sidebar";
import { activeContext, coarsePointer, dragging, focusView, focusedId, layout, phoneMode, swapItems, tabletMode } from "./store";
import { SIDE_BY_SIDE, classifySwipe, tabletSplit, type SwipeDir, type Track } from "./tabletRooms";

/** The Rooms sheet (room cards) is up. */
export const roomsSheetOpen = signal(false);
/** The slide-over is out. It shows only while the split has a third column (`slideView`). */
export const slideOpen = signal(false);

/** The view waiting as the slide-over now, or null (the mode is off, or the split has two columns or fewer). */
export function slideView() {
  const l = layout.value;
  const { slide } = tabletSplit(l.mode, tabletMode.value);
  return slide === null ? null : columnSlots(l, l.mode)[slide] ?? null;
}

/** The Rooms sheet is how Rooms show here: the tablet mode, or the shell at phone widths (labs.phoneshell). */
export const roomsSheetMode = (): boolean => tabletMode.value || phoneMode.value;

export function openRoomsSheet(): boolean {
  if (!tabletMode.peek() && !phoneMode.peek()) return false;
  dismissSlide();
  roomsSheetOpen.value = true;
  return true;
}
export function closeRoomsSheet() { roomsSheetOpen.value = false; }

/** Enter a room from its card: the sheet closes first, so focus goes back to the panes. */
export function enterFromSheet(id: string): boolean {
  closeRoomsSheet();
  return enterRoom(id);
}

// Moving keyboard focus back to the tab alone leaves pane commands targeting the hidden slide-over.
// Restore only on dismissal, never on pinning, and only if focus has not already moved to another pane.
let beforeSlide: { context: Context | undefined; slide: string; focus: string | null } | null = null;
function dismissSlide() {
  if (!slideOpen.peek()) return;
  const slide = slideView();
  const previous = beforeSlide?.focus;
  slideOpen.value = false;
  if (!slide || focusedId.peek() !== slide.id) return;
  const l = layout.peek();
  const visible = [...columnSlots(l).slice(0, SIDE_BY_SIDE), dockOf(l)];
  const target = visible.find((v) => v && v.id === previous) ?? visible.find(Boolean);
  if (target) focusView(target.id);
}

/** Show or hide the slide-over (`open` omitted: the other way). Showing it moves the focus to its pane. */
export function setSlide(open?: boolean): boolean {
  const v = slideView();
  const next = open ?? !slideOpen.peek();
  if (next) {
    if (!v) return false;
    if (!slideOpen.peek()) beforeSlide = { context: activeContext.peek(), slide: v.id, focus: focusedId.peek() };
    // The focus moves first: a side-by-side pane holding it would put the slide-over straight back (wireTabletRooms).
    focusView(v.id);
    slideOpen.value = true;
    announce(`${appName(v.appId)} slid over from the right. Pin it in or close it.`);
  } else {
    dismissSlide();
    if (v) announce(`${appName(v.appId)} slid away`);
  }
  return true;
}

/**
 * Pin the slide-over in: it takes column `at` (0 is the left pane, 1 the right) of the side-by-side pair, and the pane it
 * replaces waits in the slide-over instead, so two still stand side by side. One undo step.
 */
export function pinSlideIn(at: 0 | 1 = 1): boolean {
  const v = slideView();
  if (!v) return false;
  const slots = columnSlots(layout.peek(), layout.peek().mode);
  const out = slots[at];
  swapItems(SIDE_BY_SIDE, at);
  slideOpen.value = false;
  focusView(v.id);
  announce(`${appName(v.appId)} pinned in on the ${at === 0 ? "left" : "right"}${out ? `. ${appName(out.appId)} waits in the slide-over` : ""}`);
  return true;
}

/**
 * A room swipe: the next or previous room, or a word when there is nowhere to go. The room's panes that come on screen ease in
 * from the side the swipe came from (state/stepMotion.ts, frame/paneSettle.ts `swipeInPane`).
 */
export function swipeRooms(dir: SwipeDir): boolean {
  if (!rooms.peek().length) { announce("No rooms yet. Save the panes on screen as a room first."); return false; }
  noteStep(dir);
  const moved = stepRoom(dir === "next" ? 1 : -1);
  if (!moved) clearStep();
  return moved;
}

// ---------------------------------------------------------------- touches

/** Where a touch may not start a room swipe: a field, a dialog or menu, a resize grip, the slide-over or the sheet. */
const NOT_HERE = "input, textarea, select, [contenteditable], [role='dialog'], [role='menu'], [role='separator'], .tr-sheet, .pane[data-slide-over]";

/** Follow touches on the shell's own surfaces (an app's frame keeps its own) and turn finished room swipes into steps. */
export function installSwipes(win: Window = window, onSwipe: (dir: SwipeDir) => void = (d) => { swipeRooms(d); }): () => void {
  const live = new Map<number, Track>();
  let all: Track[] = [];
  let spoilt = false;
  const watchSheet = effect(() => {
    // Opening the modal invalidates a touch sequence already underway, even if it closes before release.
    if (roomsSheetOpen.value && live.size) spoilt = true;
  });
  const down = (e: PointerEvent) => {
    if (e.pointerType !== "touch") return;
    if (!live.size) { all = []; spoilt = false; }
    const t = e.target;
    if (t instanceof Element && t.closest(NOT_HERE)) spoilt = true;
    // The Rooms sheet is modal: a swipe on the dimmed screen behind it must not change the room underneath.
    if (dragging.peek() !== null || roomsSheetOpen.peek()) spoilt = true;
    const track = { x0: e.clientX, y0: e.clientY, x1: e.clientX, y1: e.clientY };
    live.set(e.pointerId, track);
    all.push(track);
  };
  const move = (e: PointerEvent) => {
    const t = live.get(e.pointerId);
    if (!t) return;
    t.x1 = e.clientX;
    t.y1 = e.clientY;
  };
  const up = (e: PointerEvent) => {
    const t = live.get(e.pointerId);
    if (!t) return;
    if (e.type === "pointercancel") spoilt = true;
    else { t.x1 = e.clientX; t.y1 = e.clientY; }
    live.delete(e.pointerId);
    if (live.size) return;
    const dir = spoilt ? null : classifySwipe(all, win.innerHeight);
    all = [];
    if (dir) onSwipe(dir);
  };
  win.addEventListener("pointerdown", down, true);
  win.addEventListener("pointermove", move, true);
  win.addEventListener("pointerup", up, true);
  win.addEventListener("pointercancel", up, true);
  return () => {
    watchSheet();
    win.removeEventListener("pointerdown", down, true);
    win.removeEventListener("pointermove", move, true);
    win.removeEventListener("pointerup", up, true);
    win.removeEventListener("pointercancel", up, true);
    live.clear();
  };
}

let wired: (() => void) | null = null;
/**
 * Follow the mode (Frame.tsx calls this once): while it is on, `html[data-tablet-rooms]` raises the hit targets to 44 px
 * (frame/tabletRooms.css) and touches are followed for room swipes. When it goes off the sheet and the slide-over close and
 * everything is taken away again. Returns the function that stops it.
 */
export function wireTabletRooms(win: Window | undefined = typeof window === "undefined" ? undefined : window): () => void {
  if (wired) return wired;
  // Touch-first or not, read again whenever the main pointer changes (a convertible folding into a tablet). Only while
  // the lab is on: with it off nothing listens.
  const watch = effect(() => {
    if (!labTabletRooms.value) return;
    const mq = win?.matchMedia?.("(pointer: coarse)");
    if (!mq) return;
    const pointer = () => { coarsePointer.value = mq.matches; };
    pointer();
    mq.addEventListener?.("change", pointer);
    return () => mq.removeEventListener?.("change", pointer);
  });
  const stop = effect(() => {
    const on = tabletMode.value;
    const root = typeof document !== "undefined" ? document.documentElement : null;
    if (!on) {
      root?.removeAttribute("data-tablet-rooms");
      // The shell at phone widths (labs.phoneshell) shows the same sheet; it closes it itself when its mode goes.
      if (!phoneMode.peek()) roomsSheetOpen.value = false;
      slideOpen.value = false;
      return;
    }
    root?.setAttribute("data-tablet-rooms", "");
    return win ? installSwipes(win) : undefined;
  });
  // The slide-over goes back in when its view is no longer the third column (closed, pinned, another room entered) or
  // the focus leaves it for one of the side-by-side panes.
  const tidy = effect(() => {
    if (!slideOpen.value) { beforeSlide = null; return; }
    const v = slideView();
    // A different workspace may reuse the same pane ids. Never carry its predecessor's focus across.
    const ctx = activeContext.value;
    if (beforeSlide && (v?.id !== beforeSlide.slide || (ctx !== beforeSlide.context && !sameContext(ctx, beforeSlide.context)))) beforeSlide = null;
    const f = focusedId.value;
    if (!v || (f && f !== v.id && columnSlots(layout.peek(), layout.peek().mode).slice(0, SIDE_BY_SIDE).some((c) => c?.id === f))) slideOpen.value = false;
  });
  // A Room may remember its third pane as focused. Reveal it on entry so room focus never points behind the fold.
  // Entering via the sheet, palette, sidebar or a swipe all apply the same saved arrangement.
  let applied = roomEntriesApplied.peek();
  const followRoomEntry = effect(() => {
    const next = roomEntriesApplied.value;
    if (next === applied) return;
    applied = next;
    const v = untracked(slideView);
    const open = !!v && focusedId.peek() === v.id;
    beforeSlide = open ? { context: activeContext.peek(), slide: v.id, focus: null } : null;
    slideOpen.value = open;
  });
  wired = () => { stop(); tidy(); watch(); followRoomEntry(); wired = null; };
  return wired;
}
