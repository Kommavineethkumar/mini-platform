// Draws the highlights of the open article, under what "Find" marks. The article's own nodes are never changed: the engine paints over
// ranges (CSS highlights), or boxes lie behind the text.
import { COLORS, type HighlightColor } from "../core/highlights";

export interface Drawn { id: string; color: HighlightColor; range: Range; /** What the passage reads as, for a screen reader. */ words: string }
export interface Box { left: number; top: number; width: number; height: number }

const nameOf = (c: HighlightColor) => `article-mark-${c}`;
const painter = (): HighlightRegistry | null => (typeof Highlight === "function" && typeof CSS !== "undefined" && CSS.highlights ? CSS.highlights : null);
export const paints = (): boolean => !!painter();

export function paint(all: readonly Drawn[]): void {
  const on = painter();
  if (!on) return;
  for (const c of COLORS) {
    const ranges = all.filter((d) => d.color === c).map((d) => d.range);
    if (!ranges.length) { on.delete(nameOf(c)); continue; }
    const h = new Highlight(...ranges);
    h.priority = -1; // what was looked for stands out on top of it
    on.set(nameOf(c), h);
  }
}
export function unpaint(): void { for (const c of COLORS) painter()?.delete(nameOf(c)); light(null); }
const LIT = "article-mark-lit";
/** Shows for a moment which passage was asked for. */
export function light(range: Range | null): void {
  const on = painter();
  if (range && on) on.set(LIT, new Highlight(range)); else on?.delete(LIT);
}

export const rectsOf = (r: Range): DOMRect[] => [...(r.getClientRects?.() ?? [])].filter((b) => b.width > 0 && b.height > 0);
/** The passage under a point of the window: the shortest one, where two lie over each other. */
export function drawnAt(all: readonly Drawn[], x: number, y: number): Drawn | null {
  const hit = all.filter((d) => rectsOf(d.range).some((b) => x >= b.left && x <= b.right && y >= b.top && y <= b.bottom));
  return hit.sort((a, b) => a.words.length - b.words.length)[0] ?? null;
}
/** Where something in the window is inside `layer`, whose corner is the corner of the scrolled text. */
export const inside = (b: DOMRect, layer: DOMRect): Box => ({ left: b.left - layer.left, top: b.top - layer.top, width: b.width, height: b.height });

/** Scrolls the text (and a wide table around it) until the range is in sight, a third of the way down. */
export function bringIntoSight(scroller: HTMLElement, range: Range, smooth = false): void {
  for (let el = range.startContainer.parentElement; el && el !== scroller; el = el.parentElement) {
    const at = range.getBoundingClientRect?.(), box = el.getBoundingClientRect();
    if (at && el.scrollWidth > el.clientWidth + 1 && /auto|scroll/.test(getComputedStyle(el).overflowX) && (at.left < box.left || at.right > box.right)) el.scrollLeft += at.left - box.left - el.clientWidth / 4;
  }
  const at = range.getBoundingClientRect?.();
  if (!at) return;
  const top = scroller.scrollTop + at.top - scroller.getBoundingClientRect().top - scroller.clientHeight * 0.3;
  if (smooth && typeof scroller.scrollTo === "function") scroller.scrollTo({ top, behavior: "smooth" }); else scroller.scrollTop = top;
}
