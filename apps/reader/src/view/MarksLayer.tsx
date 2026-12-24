// A page's find hits as boxes over its picture. The layer sits between the canvas and the text layer, so selection and
// links stay above it, and it takes no pointer events. Only geometry is inline (it is data); the look is the stylesheet's.
import type { JSX } from "preact";
import { joinLines, locatePassage, type Passage } from "../labs/passage";
import type { PageItems } from "../pdf";
import type { ItemRange, PageMatch } from "./find";

/** A marked box in fractions of the page box; `current` for the match the reader is on. */
export interface MarkRect { x: number; y: number; w: number; h: number; current: boolean;
  /** A line of a whole passage lit by one of the Labs tools (labs/passage.ts), rather than a match. */
  passage?: true }

/** The most boxes one page draws. A page can hold far more matches than anyone reads, and every box is a DOM node. */
export const MAX_PAGE_MARKS = 2000;

const LAYER_STYLE = { position: "absolute", left: "0", top: "0", width: "100%", height: "100%", pointerEvents: "none" };

const markStyle = (r: MarkRect) =>
  ({ position: "absolute", left: `${r.x * 100}%`, top: `${r.y * 100}%`, width: `${r.w * 100}%`, height: `${r.h * 100}%` });

export function MarksLayer({ rects }: { rects: MarkRect[] }): JSX.Element | null {
  if (rects.length === 0) return null;
  return (
    <div class="marksLayer" aria-hidden="true" style={LAYER_STYLE}>
      {rects.map((r, i) => <div key={i} class={`mark${r.current ? " current" : ""}${r.passage ? " passage" : ""}`} style={markStyle(r)} />)}
    </div>
  );
}

const TEXT_NODE = 3;

/**
 * The on-screen boxes of `ranges` (offsets into the text of the layer's spans), in fractions of `pageEl`'s box. It
 * measures what is on screen, so a layer turned by CSS gives boxes already turned. A range whose span is missing (the
 * engine stops adding spans past its cap), is not in the document, has no text or is shorter than the range is
 * skipped; boxes are clipped to the page box, and one with no area left is dropped.
 */
export function rectsFor(textDivs: readonly HTMLElement[], ranges: readonly ItemRange[], pageEl: HTMLElement): Omit<MarkRect, "current">[] {
  const box = pageEl.getBoundingClientRect();
  if (!(box.width > 0) || !(box.height > 0)) return [];
  const out: Omit<MarkRect, "current">[] = [];
  /** One range for every match: moving it a short way is far cheaper than allocating and placing a fresh one per match. */
  let range: Range | null = null;
  for (const { item, start, end } of ranges) {
    const div = textDivs[item];
    if (!div || !div.isConnected) continue;
    const node = div.firstChild;
    if (!node || node.nodeType !== TEXT_NODE) continue;
    if (start < 0 || start > end || end > (node as Text).length) continue;
    range ??= div.ownerDocument.createRange();
    // Placing the whole text node first sets both ends outright, so the two offsets below are a same-node move. Setting
    // an end in another node means ordering it against the old one, a walk of the tree that is long on a page of lines.
    range.selectNodeContents(node);
    range.setStart(node, start);
    range.setEnd(node, end);
    for (const c of Array.from(range.getClientRects())) {
      const left = Math.max(c.left, box.left), top = Math.max(c.top, box.top);
      const right = Math.min(c.left + c.width, box.left + box.width), bottom = Math.min(c.top + c.height, box.top + box.height);
      if (!(right > left) || !(bottom > top)) continue;
      out.push({ x: (left - box.left) / box.width, y: (top - box.top) / box.height, w: (right - left) / box.width, h: (bottom - top) / box.height });
    }
  }
  return out;
}

/**
 * The boxes a page draws for `matches`: those of the match at ordinal `current` marked current, and at most
 * MAX_PAGE_MARKS in all, the first ones in match order. The current match's boxes are always among them, even when
 * it lies beyond the limit.
 */
export function marksFor(textDivs: readonly HTMLElement[], matches: readonly PageMatch[], current: number | null, pageEl: HTMLElement): MarkRect[] {
  const cur = current === null ? undefined : matches.find((m) => m.ordinal === current);
  const curRects = cur ? rectsFor(textDivs, cur.ranges, pageEl).slice(0, MAX_PAGE_MARKS).map((r) => ({ ...r, current: true })) : [];
  /** Room for boxes of the other matches; past it the scan only goes on to reach the current match. */
  const budget = MAX_PAGE_MARKS - curRects.length;
  let others = 0;
  let placed = !cur;
  const out: MarkRect[] = [];
  for (const m of matches) {
    if (m === cur) { out.push(...curRects); placed = true; continue; }
    if (others >= budget) { if (placed) break; continue; }
    for (const r of rectsFor(textDivs, m.ranges, pageEl).slice(0, budget - others)) { out.push({ ...r, current: false }); others++; }
  }
  return out;
}

/** The boxes of one lit passage: its lines, with the words that matter most in it marked as the current ones. With no such
 *  words the lines themselves are current, so going to the passage always has something to bring to the middle. */
export function passageMarks(textDivs: readonly HTMLElement[], items: PageItems, passage: Passage, pageEl: HTMLElement): MarkRect[] {
  const at = locatePassage(items, passage);
  const lines = joinLines(rectsFor(textDivs, at.text, pageEl)), words = joinLines(rectsFor(textDivs, at.marks, pageEl));
  return [
    ...lines.map((r) => ({ ...r, current: !words.length, passage: true as const })),
    ...words.map((r) => ({ ...r, current: true })),
  ].slice(0, MAX_PAGE_MARKS);
}
