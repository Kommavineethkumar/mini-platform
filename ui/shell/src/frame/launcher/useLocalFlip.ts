// A local FLIP for the launcher's pinned grid (the kit's `useFlip` is a later addition; this keeps the launcher off it).
// After every render it measures the keyed elements; when the order of `keys` changed, each element that moved is put
// back where it was with a transform and released on the next frame, so the stylesheet's transform transition carries
// it to its new place. Does nothing under reduced motion.
import { useLayoutEffect, useRef } from "preact/hooks";
import type { RefObject } from "preact";
import { reducedMotion } from "@mini/kit";

interface Spot { left: number; top: number }

export function useLocalFlip<T extends HTMLElement>(keys: readonly string[], container: RefObject<T>, opts: { selector: string; keyOf?: (el: HTMLElement) => string | undefined }): void {
  const before = useRef(new Map<string, Spot>());
  const order = useRef("");
  const keyOf = opts.keyOf ?? ((el: HTMLElement) => el.dataset.app);
  useLayoutEffect(() => {
    const root = container.current;
    if (!root) return;
    const base = root.getBoundingClientRect();
    const now = new Map<string, Spot>();
    const els = new Map<string, HTMLElement>();
    for (const el of root.querySelectorAll<HTMLElement>(opts.selector)) {
      const k = keyOf(el);
      if (!k || el.hasAttribute("data-lift")) continue;
      el.style.transition = ""; el.style.transform = ""; // measure the resting place, not a flight in progress
      const r = el.getBoundingClientRect();
      now.set(k, { left: r.left - base.left + root.scrollLeft, top: r.top - base.top + root.scrollTop });
      els.set(k, el);
    }
    const sig = keys.join("\n");
    const reordered = order.current !== "" && order.current !== sig;
    order.current = sig;
    const was = before.current;
    before.current = now;
    if (!reordered || reducedMotion()) return;
    const moved: HTMLElement[] = [];
    for (const [k, to] of now) {
      const from = was.get(k), el = els.get(k)!;
      if (!from) continue;
      const dx = from.left - to.left, dy = from.top - to.top;
      if (!dx && !dy) continue;
      el.style.transition = "none";
      el.style.transform = `translate(${dx}px, ${dy}px)`;
      moved.push(el);
    }
    if (!moved.length) return;
    void root.offsetWidth; // commit the starting place before releasing
    const raf = typeof requestAnimationFrame === "function" ? requestAnimationFrame : (fn: () => void) => setTimeout(fn, 16) as unknown as number;
    raf(() => { for (const el of moved) { el.style.transition = ""; el.style.transform = ""; } });
  });
}
