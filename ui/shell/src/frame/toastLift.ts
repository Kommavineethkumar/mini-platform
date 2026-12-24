// Keeps the shell's toasts off what an app asked to keep clear (state/keepClear.ts): measures where the stack rests and how tall
// its front card is, and moves it up by `--toast-lift` when it would cover a message box. It is measured folded, so pointing at
// the stack or tabbing into it, which fans it out upward, never moves it away from under the pointer.
import type { RefObject } from "preact";
import { useEffect, useLayoutEffect } from "preact/hooks";
import { keepClearBoxes, keepClearFrames, keepClearRev, toastLift } from "../state/keepClear";
import { layout, sidebarMode, sidebarWidth, winH, winW } from "../state/store";

/** A folded stack shows this many cards behind the front one, each this much higher (kit `.mini-toasts > .mini-toast`). */
const PEEK = 2, PEEK_STEP = 10;
/** "2 more", over a stack with more cards than it shows. */
const MORE = 22;
/** Panes glide to their place for about this long after the layout changes. */
const SETTLE_MS = 400;

export function placeToasts(root: HTMLElement): void {
  const stack = root.querySelector<HTMLElement>(".mini-toasts");
  const cards = stack ? stack.querySelectorAll<HTMLElement>(".mini-toast:not(.leaving)") : [];
  const front = [...cards].find((c) => !c.inert) ?? cards[0];
  if (!stack || !front) { root.style.removeProperty("--toast-lift"); return; }
  const box = stack.getBoundingClientRect();
  const scale = stack.offsetWidth > 0 && box.width > 0 ? box.width / stack.offsetWidth : 1; // window zoom
  const lifted = (Number.parseFloat(root.style.getPropertyValue("--toast-lift")) || 0) * scale;
  const behind = Math.min(cards.length - 1, PEEK) * PEEK_STEP + (stack.querySelector(".more") ? MORE : 0);
  const lift = Math.round(toastLift({ x: box.left, w: box.width, bottom: box.bottom + lifted, h: (front.offsetHeight + behind) * scale }, keepClearBoxes()) / scale);
  if (lift) root.style.setProperty("--toast-lift", `${lift}px`); else root.style.removeProperty("--toast-lift");
}

/** `ids`: which toasts show, so the stack is placed again when one comes or goes. */
export function useToastLift(ref: RefObject<HTMLElement>, ids: string): void {
  const rev = keepClearRev.value;
  void winW.value; void winH.value;
  const place = () => { if (ref.current) placeToasts(ref.current); };
  useLayoutEffect(place);
  // A card that grows (its text wraps, larger text) and a pane that is dragged wider move nothing in the shell's state.
  useEffect(() => {
    const root = ref.current;
    if (!ids || !root || typeof ResizeObserver !== "function") return;
    let raf = 0;
    const sizes = new ResizeObserver(() => { cancelAnimationFrame(raf); raf = requestAnimationFrame(place); });
    for (const el of [...root.querySelectorAll<HTMLElement>(".mini-toast"), ...keepClearFrames()]) sizes.observe(el);
    return () => { cancelAnimationFrame(raf); sizes.disconnect(); };
  }, [ids, rev]);
  const moved = [layout.value, sidebarMode.value, sidebarWidth.value];
  useEffect(() => {
    if (!ids || !keepClearFrames().length) return;
    const h = setTimeout(place, SETTLE_MS);
    return () => clearTimeout(h);
  }, [ids, ...moved]);
}
