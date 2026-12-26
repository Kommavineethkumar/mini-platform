// The gestures Mini hears on its own parts of the window (state/gesturesModel.ts says which, and what each is set to). A
// surface spreads the handlers `useSwipe` returns, and calls `usePinch` with its element. A gesture that is set to do nothing
// takes nothing: the wheel is left to whatever would have had it.
import { useEffect, useRef } from "preact/hooks";
import type { RefObject } from "preact";
import { listenForPinch } from "@mini/kit";
import { pressOf, swipeOf, swipeStart, swipeTouch, swipeWheel, type SwipeGesture } from "../state/gesturesModel";
import { gesturePrefs, runPress, runSwipe, swipeHold } from "../state/gestures";

/** Does `target`, or something around it inside `root`, scroll sideways itself? Then a sideways swipe is its own. */
export function scrollsSideways(target: EventTarget | null, root: Element | null): boolean {
  for (let el = target instanceof Element ? target : null; el && el !== root; el = el.parentElement) {
    if (el.scrollWidth > el.clientWidth + 2 && /^(auto|scroll)$/.test(getComputedStyle(el).overflowX)) return true;
  }
  return false;
}

export function useSwipe(root: RefObject<HTMLElement>, id: SwipeGesture) {
  const wheel = useRef(swipeStart());
  const touch = useRef<{ id: number; x: number; y: number } | null>(null);
  const off = () => !swipeOf(gesturePrefs.peek(), id);
  return {
    onWheel: (ev: WheelEvent) => {
      if (off()) return;
      const r = swipeWheel(wheel.current, ev, { now: Date.now(), target: ev.target, width: root.current?.clientWidth ?? 0, scrolls: () => scrollsSideways(ev.target, root.current) });
      wheel.current = r.state;
      // Taken from the start, so the browser cannot read the same swipe as going back a page.
      if (r.take) ev.preventDefault();
      if (r.step) runSwipe(id, r.step);
    },
    onTouchStart: (ev: TouchEvent) => {
      const t = ev.touches.length === 1 ? ev.touches[0] : undefined;
      touch.current = !t || off() || scrollsSideways(ev.target, root.current) ? null : { id: t.identifier, x: t.clientX, y: t.clientY };
    },
    onTouchEnd: (ev: TouchEvent) => {
      const from = touch.current;
      touch.current = null;
      const t = from && Array.from(ev.changedTouches).find((x) => x.identifier === from.id);
      const step = from && t ? swipeTouch(t.clientX - from.x, t.clientY - from.y) : 0;
      if (step && Date.now() >= swipeHold.until) runSwipe(id, step);
    },
    onTouchCancel: () => { touch.current = null; },
  };
}

/** Hear a pinch on `root` while one is assigned. */
export function usePinch(root: RefObject<HTMLElement>): void {
  const on = !!pressOf(gesturePrefs.value, "shell.pinch");
  useEffect(() => {
    const el = root.current;
    return on && el ? listenForPinch(el, () => { runPress("shell.pinch"); }, { keys: false }) : undefined;
  }, [on]);
}

/** Handlers for a pane's name: a double click or a middle click on it, but never on a control beside it. */
export function paneNameGestures(itemId: string) {
  const onControl = (e: Event) => e.target instanceof Element && !!e.target.closest("button, input, select, textarea, a, [role='button'], [role='menuitem']");
  return {
    onDblClick: (e: MouseEvent) => { if (!onControl(e) && runPress("pane.double", itemId)) e.preventDefault(); },
    onAuxClick: (e: MouseEvent) => { if (e.button === 1 && !onControl(e) && runPress("pane.middle", itemId)) e.preventDefault(); },
    // The middle button would start the browser's own scrolling on Windows and Linux.
    onMouseDown: (e: MouseEvent) => { if (e.button === 1 && !onControl(e) && pressOf(gesturePrefs.peek(), "pane.middle")) e.preventDefault(); },
  };
}
