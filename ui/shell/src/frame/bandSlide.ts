// The top bar's right group ends at the window's edge, so a chip that comes or goes in it moves everything to its left in one frame.
// After a press (a widget taken off the bar, an app with other buttons) what stands there slides the distance it was pushed instead.
// The layout is final first; only a transform plays on top, and another change half way carries on from where things are drawn.
// Something that comes by itself (a lost connection) moves nothing by sliding, as everywhere in Mini (motion.md § 1).
import type { RefObject } from "preact";
import { useLayoutEffect } from "preact/hooks";
import { motionLevel, personActed } from "@mini/kit";

/** Farther than this it is another arrangement of the bar, not something that made room. */
const FAR = 240;

/** How far the right edge of each thing in `group` stands from the group's own, by layout: a transform under way does not count. */
export function rightEdges(group: HTMLElement): Map<HTMLElement, number> {
  const out = new Map<HTMLElement, number>();
  for (const el of group.children) {
    if (!(el instanceof HTMLElement) || !el.offsetWidth) continue;
    const end = el.offsetParent === group ? group.offsetWidth : group.offsetLeft + group.offsetWidth;
    out.set(el, end - (el.offsetLeft + el.offsetWidth));
  }
  return out;
}

/** What moved between two readings, and from how far to the right (negative: from the left) it comes. */
export function pushed(before: ReadonlyMap<HTMLElement, number>, after: ReadonlyMap<HTMLElement, number>): [HTMLElement, number][] {
  return [...after].flatMap(([el, now]): [HTMLElement, number][] => {
    const was = before.get(el), by = was === undefined ? 0 : now - was;
    return Math.abs(by) >= 1 && Math.abs(by) <= FAR ? [[el, by]] : [];
  });
}

export function useBandSlide(ref: RefObject<HTMLElement>): void {
  useLayoutEffect(() => {
    const group = ref.current;
    if (!group || typeof ResizeObserver === "undefined") return;
    let was = rightEdges(group);
    const ro = new ResizeObserver(() => {
      const before = was;
      was = rightEdges(group);
      if (!personActed() || motionLevel() !== "full" || document.visibilityState === "hidden") return;
      const cs = getComputedStyle(group);
      if (cs.direction === "rtl") return; // there it ends at the other edge
      const duration = (cs.getPropertyValue("--dur-settle").trim().endsWith("ms") ? 1 : 1000) * Number.parseFloat(cs.getPropertyValue("--dur-settle")) || 320;
      for (const [el, by] of pushed(before, was)) {
        el.animate?.([{ transform: `translateX(${by}px)` }, { transform: "none" }], { duration, easing: cs.getPropertyValue("--ease-settle").trim() || "ease-out", composite: "add" });
      }
    });
    ro.observe(group);
    return () => ro.disconnect();
  }, []);
}
