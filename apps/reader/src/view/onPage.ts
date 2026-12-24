// What already stands on a drawn page and takes a press, for a tool that has a choice where to put its own: Study's dots and the
// markers of review notes, which belong beside their passage. The Labs tools that hang something on a page (paper/, passon/) keep
// clear of these, so that with several switches on nothing lies on top of what the person wants to press.
import { useLayoutEffect, useState } from "preact/hooks";

export interface Rect { x: number; y: number; w: number; h: number }
export const meets = (a: Rect, b: Rect): boolean => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;

const FIXED = ".studyDot, .note-marks .note-marker";
/** The room round each, as large as the place to press it (styles.css, labs.css). */
const ROUND = 8;
const NONE: readonly Rect[] = [];

/** Their boxes in px from the page's corner, in whole px. `also` adds a selector. */
export function marksOn(page: HTMLElement, also = ""): Rect[] {
  const b = page.getBoundingClientRect(), whole = { x: 0, y: 0, w: b.width, h: b.height };
  return [...(page.closest(".pages") ?? page).querySelectorAll(also ? `${FIXED}, ${also}` : FIXED)].map((el) => el.getBoundingClientRect())
    .filter((r) => r.width > 0 && r.height > 0)
    .map((r) => ({ x: Math.round(r.left - b.left) - ROUND, y: Math.round(r.top - b.top) - ROUND, w: Math.round(r.width) + 2 * ROUND, h: Math.round(r.height) + 2 * ROUND }))
    .filter((r) => meets(r, whole));
}

/** The same, followed as marks come, go and move. The same list while nothing changed. */
export function useMarksOn(page: () => HTMLElement | null, also = ""): readonly Rect[] {
  const [at, setAt] = useState(NONE);
  useLayoutEffect(() => {
    const el = page(), pages = el?.closest(".pages") ?? el;
    if (!el || !pages) return;
    let frame = 0;
    const look = () => { const next = marksOn(el, also); setAt((was) => (JSON.stringify(was) === JSON.stringify(next) ? was : next)); };
    look();
    // Another tool's marks are drawn after this one, and a page's text arrives in many small steps: one look a frame.
    const seen = new MutationObserver(() => { frame ||= requestAnimationFrame(() => { frame = 0; look(); }); });
    seen.observe(pages, { childList: true, subtree: true, attributes: true, attributeFilter: ["style", "data-as"] });
    return () => { seen.disconnect(); cancelAnimationFrame(frame); };
  }, []);
  return at;
}
