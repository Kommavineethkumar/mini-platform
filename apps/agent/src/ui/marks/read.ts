// The words of an answer as they stand on the page, the way back from a place in them, and the painting of highlights over them. The
// answer's own nodes are never changed: the engine paints over ranges (CSS highlights), and where it has none, small boxes lie over the
// words. As in Articles (apps/articles/src/ui/findText.ts, paint.ts).
import { MARK_COLORS, type MarkColor } from "../../core/marks";

/** Ends every paragraph, cell and list item. No text holds it. */
const END = "\ufffc";
const BLOCK = "p,li,h1,h2,h3,h4,h5,h6,th,td,pre,blockquote,.md-task-body,.md-math-block";
const NOT_TEXT = ".md-pre-tools,.md-table-copy,.pc-off,.visually-hidden,.sr-only,[aria-hidden='true'],.ag-live,textarea,select";

export interface PageText { text: string; rangeOf: (m: { from: number; to: number }) => Range | null; placeOf: (node: Node, offset: number) => number }

/** An answer's own words: what the agent said, not its steps, its cards or the row under it. */
export const wordsIn = (row: Element): Element[] => [...row.querySelectorAll(".msg-agent")].filter((x) => !x.parentElement?.closest(".msg-agent"));

const SORTED = ".md-table-box[data-sorted]";
/** The words of a table that the person put in order, back in the order of the answer: a highlight is found by what stands around it. */
function asWritten(nodes: Text[]): void {
  const rowOf = (n: Text): HTMLElement | null => n.parentElement?.closest<HTMLElement>(`${SORTED} tr[data-row]`) ?? null;
  for (let i = 0; i < nodes.length; i++) {
    const body = rowOf(nodes[i] as Text)?.parentElement;
    if (!body) continue;
    let end = i;
    while (end < nodes.length && rowOf(nodes[end] as Text)?.parentElement === body) end++;
    const part = nodes.slice(i, end).map((n) => ({ n, row: Number(rowOf(n)?.dataset.row) }));
    nodes.splice(i, part.length, ...part.sort((a, b) => a.row - b.row).map((p) => p.n));
    i = end - 1;
  }
}

export function readWords(roots: readonly Element[]): PageText {
  const nodes: Text[] = [], starts: number[] = [];
  let text = "", block: Element | null = null, moved = false;
  for (const root of roots) {
    const walk = document.createTreeWalker(root, 4 /* NodeFilter.SHOW_TEXT */), found: Text[] = [];
    for (let n = walk.nextNode() as Text | null; n; n = walk.nextNode() as Text | null) if (n.data && !n.parentElement?.closest(NOT_TEXT)) found.push(n);
    if (root.querySelector(SORTED)) { moved = true; asWritten(found); }
    for (const n of found) {
      const now = n.parentElement?.closest(BLOCK) ?? root;
      if (block && now !== block) text += END;
      block = now;
      nodes.push(n);
      starts.push(text.length);
      text += n.data;
    }
  }
  /** The first index for which `is` holds. */
  const first = (is: (i: number) => boolean): number => { let low = 0, high = nodes.length; while (low < high) { const mid = (low + high) >> 1; if (is(mid)) high = mid; else low = mid + 1; } return low; };
  const rangeOf = ({ from, to }: { from: number; to: number }): Range | null => {
    const a = first((i) => (starts[i] ?? 0) > from) - 1, b = first((i) => (starts[i] ?? 0) >= to) - 1, start = nodes[a], end = nodes[b];
    if (!start?.isConnected || !end?.isConnected) return null;
    const r = document.createRange();
    try { r.setStart(start, from - (starts[a] ?? 0)); r.setEnd(end, to - (starts[b] ?? 0)); } catch { return null; }
    // Over rows that were put in another order there is no one stretch to paint.
    return moved && r.toString().length !== nodes.slice(a, b + 1).reduce((n, x) => n + x.data.length, 0) - (from - (starts[a] ?? 0)) - (end.data.length - (to - (starts[b] ?? 0))) ? null : r;
  };
  const placeOf = (node: Node, offset: number): number => {
    const point = document.createRange();
    try { point.setStart(node, offset); } catch { return 0; }
    const own = moved ? nodes.indexOf(node as Text) : -1;
    if (own >= 0) return (starts[own] ?? 0) + offset;
    const i = first((k) => { const n = nodes[k]; return !!n && point.comparePoint(n, n.length) >= 0; }), n = nodes[i];
    return !n ? text.length : (starts[i] ?? 0) + (n === node ? offset : 0);
  };
  return { text, rangeOf, placeOf };
}

// ---------------------------------------------------------------- painting

export interface Drawn { id: string; item: string; color: MarkColor; range: Range; words: string; from: number; to: number }
export interface Box { left: number; top: number; width: number; height: number }

const nameOf = (c: MarkColor) => `ag-mark-${c}`, LIT = "ag-mark-lit";
const painter = (): HighlightRegistry | null => (typeof Highlight === "function" && typeof CSS !== "undefined" && CSS.highlights ? CSS.highlights : null);
export const paints = (): boolean => !!painter();

export function paint(all: readonly Drawn[]): void {
  const on = painter();
  if (!on) return;
  for (const c of MARK_COLORS) {
    const ranges = all.filter((d) => d.color === c).map((d) => d.range);
    if (!ranges.length) { on.delete(nameOf(c)); continue; }
    const h = new Highlight(...ranges);
    h.priority = -1; // what was looked for stands out on top of it
    on.set(nameOf(c), h);
  }
}
/** Shows for a moment which passage was asked for. */
export function light(range: Range | null): void {
  const on = painter();
  if (range && on) on.set(LIT, new Highlight(range)); else on?.delete(LIT);
}
export function unpaint(): void { for (const c of MARK_COLORS) painter()?.delete(nameOf(c)); light(null); }

export const rectsOf = (r: Range): DOMRect[] => [...(r.getClientRects?.() ?? [])].filter((b) => b.width > 0 && b.height > 0);
/** The passage under a point of the window: the shortest one, where two lie over each other. */
export function drawnAt(all: readonly Drawn[], x: number, y: number): Drawn | null {
  const hit = all.filter((d) => rectsOf(d.range).some((b) => x >= b.left && x <= b.right && y >= b.top && y <= b.bottom));
  return hit.sort((a, b) => a.words.length - b.words.length)[0] ?? null;
}
/** Where something in the window is inside `layer`, whose corner is the corner of the scrolled thread. */
export const inside = (b: DOMRect, layer: DOMRect): Box => ({ left: b.left - layer.left, top: b.top - layer.top, width: b.width, height: b.height });

/** Scrolls the thread (and a wide table around it) until the range is in sight, a third of the way down. */
export function bringIntoSight(scroller: HTMLElement, range: Range, smooth: boolean): void {
  for (let el = range.startContainer.parentElement; el && el !== scroller; el = el.parentElement) {
    const at = range.getBoundingClientRect?.(), box = el.getBoundingClientRect();
    if (at && el.scrollWidth > el.clientWidth + 1 && /auto|scroll/.test(getComputedStyle(el).overflowX) && (at.left < box.left || at.right > box.right)) el.scrollLeft += at.left - box.left - el.clientWidth / 4;
  }
  const at = range.getBoundingClientRect?.();
  if (!at) return;
  const top = scroller.scrollTop + at.top - scroller.getBoundingClientRect().top - scroller.clientHeight * 0.3;
  if (typeof scroller.scrollTo === "function") scroller.scrollTo({ top, behavior: smooth ? "smooth" : "auto" }); else scroller.scrollTop = top;
}
