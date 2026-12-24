// Motion for the Browser's own lists and folds, on the kit's blocks (docs/design/design-system/motion.md). Nothing here touches a
// web page, delays one, or runs while the person types: every form answers a press and nothing else.
import type { RefObject } from "preact";
import { useLayoutEffect, useRef, useState } from "preact/hooks";
import { SETTLE_SM, afterUnfold, beforeUnfold, motionLevel, personActed, settle, useListMotion, type ListMotionOptions, type Unfold } from "@mini/kit";

/** A little longer than anything here is on its way (`--dur-settle`). */
const UNDERWAY_MS = 400;

/** The box that scrolls what is in `el`: itself, or the nearest one around it. */
function scroller(el: HTMLElement): HTMLElement | null {
  for (let n: HTMLElement | null = el; n && n !== document.body; n = n.parentElement) if (/auto|scroll/.test(getComputedStyle(n).overflowY)) return n;
  return null;
}

/**
 * Rows that come up from below start outside a box that has already become shorter, and it would show a scroll bar for as long as they
 * are under way. A box whose rows all fit has nothing to scroll, so it takes no bar in that time. `sig` names the change.
 */
function useNoPassingBar(ref: RefObject<HTMLElement | null>, sig: string): void {
  const last = useRef(sig);
  const held = useRef<{ box: HTMLElement; was: string; timer: ReturnType<typeof setTimeout> }>();
  const free = () => {
    if (!held.current) return;
    clearTimeout(held.current.timer);
    held.current.box.style.overflowY = held.current.was;
    held.current = undefined;
  };
  useLayoutEffect(() => {
    if (last.current === sig) return;
    last.current = sig;
    if (!ref.current || !personActed() || motionLevel() !== "full") return;
    free();
    const box = scroller(ref.current);
    if (!box || box.scrollHeight > box.clientHeight + 1) return;
    const was = box.style.overflowY;
    box.style.overflowY = "hidden";
    held.current = { box, was, timer: setTimeout(free, UNDERWAY_MS) };
  }, [sig]);
  useLayoutEffect(() => free, []);
}

/**
 * The kit's `useListMotion` for a list that is read after its page opened. A page opens on a press, so its first rows would
 * arrive as if the person had just added them: until `ready` has been drawn once, rows are simply there. Not `ready` also
 * keeps one change still.
 */
export function useRowMotion(ref: RefObject<HTMLElement | null>, keys: readonly string[], opts: ListMotionOptions & { ready?: boolean } = {}): void {
  const { ready = true, ...motion } = opts;
  const drawn = useRef(false), now = useRef(ready);
  now.current = ready;
  const [box] = useState<RefObject<HTMLElement | null>>(() => ({ get current() { return drawn.current && now.current ? ref.current : null; } }));
  useNoPassingBar(box, [motion.view ?? "", motion.layout ?? "", ...keys].join("\u0001"));
  useListMotion(box, keys, motion);
  useLayoutEffect(() => { drawn.current = ready; });
}

/**
 * For a panel that opens under something and is not on the page while closed. `above` is what stands before it, and `panel` finds
 * the open panel. Call what this returns on the press, before the state changes: the panel then drops in and what stands under
 * it slides, as with every other fold (`unfold.ts`).
 */
export function useOpens(above: RefObject<HTMLElement | null>, open: boolean, panel: () => HTMLElement | null | undefined): () => void {
  const was = useRef<Unfold | null>(null);
  const last = useRef(open);
  useLayoutEffect(() => {
    if (last.current === open) return;
    last.current = open;
    const from = was.current;
    was.current = null;
    const shown = open ? panel() : null;
    if (from && from.open !== open) afterUnfold({ ...from, open }, shown ? [shown] : []);
  }, [open]);
  return () => { was.current = above.current ? beforeUnfold(above.current, last.current) : null; };
}

/** What stands in one small place was replaced by a press (a question's next step): the new content settles there. `find` names it. */
export function useStepSettle(step: string, find: () => Iterable<Element> | null | undefined): void {
  const last = useRef(step);
  useLayoutEffect(() => {
    if (last.current === step) return;
    last.current = step;
    if (!personActed()) return;
    for (const el of find() ?? []) if (el instanceof HTMLElement) settle(el, SETTLE_SM);
  }, [step]);
}

/** The widest a tab gets in the strip, with the gap beside it (styles.css, .br-chip). */
const TAB_ROOM = 192;

/**
 * The tab strip is only as wide as its tabs and cuts off what is outside it, so after a tab closed, the ones coming in from the right
 * would be cut in half on their way. For that moment the strip reaches further under what follows it; nothing else moves. Then
 * it looks at its edges again, which were measured with tabs still under way. Call it before the tabs' own `useRowMotion`.
 */
export function useStripRoom(strip: RefObject<HTMLElement | null>, count: number): void {
  const last = useRef(count);
  const timer = useRef<ReturnType<typeof setTimeout>>();
  useLayoutEffect(() => {
    const closed = last.current - count, el = strip.current;
    last.current = count;
    if (closed <= 0 || !el || motionLevel() !== "full" || !personActed()) return;
    // A strip with more tabs than fit keeps its width: its tabs come from under its own edge.
    if (el.scrollWidth <= el.clientWidth + 1) {
      const room = Math.min(closed, 6) * TAB_ROOM;
      el.style.paddingInlineEnd = `calc(var(--sp-15) + ${room}px)`;
      el.style.marginInlineEnd = `-${room}px`;
    }
    clearTimeout(timer.current);
    timer.current = setTimeout(() => {
      el.style.paddingInlineEnd = el.style.marginInlineEnd = "";
      el.dispatchEvent(new Event("scroll"));
    }, UNDERWAY_MS);
  }, [count]);
  useLayoutEffect(() => () => clearTimeout(timer.current), []);
}
