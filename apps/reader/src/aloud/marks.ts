// Read aloud (Labs): where the passage being spoken stands on screen, over a drawn page and in the reading view. Both match
// the model's words to the ones shown on letters and figures alone (labs/passage.ts), so hyphens and line breaks do not matter.
import { joinLines, locatePassage, nthOnPage, squashedText, type UnitBox } from "../labs/passage";
import type { Block, ModelPage } from "../reading/model";
import { rectsFor } from "../view/MarksLayer";
import type { DrawnPage } from "../view/PageView";
import type { Passage } from "./passages";

/** The class of a line of the mark, in both views. */
export const LINE = "aloud-line";

/** Every place `q` stands in `all`. */
function hitsOf(all: string, q: string): number[] {
  const out: number[] = [];
  if (q) for (let k = all.indexOf(q); k >= 0; k = all.indexOf(q, k + 1)) out.push(k);
  return out;
}

/** Which of the equal texts drawn on the page is this block. The page also has what the model leaves out (a running head that
 *  repeats the heading), so the words before and after it have a say. */
function nthDrawn(drawn: string, blocks: readonly Block[], block: Block): number {
  const q = squashedText(block.text), hits = hitsOf(drawn, q);
  if (hits.length < 2) return 0;
  const i = blocks.indexOf(block), before = squashedText(blocks[i - 1]?.text ?? "").slice(-NEAR), after = squashedText(blocks[i + 1]?.text ?? "").slice(0, NEAR);
  const beside = (k: number) => (after !== "" && drawn.startsWith(after, k + q.length) ? 2 : 0) + (before !== "" && drawn.slice(0, k).endsWith(before) ? 1 : 0);
  const nth = nthOnPage(blocks, block.id, block.text);
  let best = Math.min(nth, hits.length - 1);
  hits.forEach((k, n) => { if (beside(k) > beside(hits[best] as number)) best = n; });
  return best;
}
/** How many letters of a neighbour tell it from another, and how many of a sentence make it findable by itself. */
const NEAR = 12, ALONE = 14;

/** The passage's lines on its drawn page, as fractions of the page. Empty when its words cannot be found there. */
export function linesOnPage(drawn: Pick<DrawnPage, "el" | "text">, page: Pick<ModelPage, "blocks"> | undefined, at: Passage): UnitBox[] {
  const el = drawn.el(), text = drawn.text, block = page?.blocks.find((b) => b.id === at.blockId);
  if (!el || !text || !page || !block) return [];
  const all = squashedText(text.items.strs.join(""));
  // The whole block is looked for, and the passage inside it: a short sentence alone can stand on the page many times.
  let ranges = locatePassage(text.items, { text: block.text, marks: [[at.start, at.end]], nth: nthDrawn(all, page.blocks, block) }).marks;
  // By itself only when it cannot be another: a wrong sentence marked is worse than none.
  if (!ranges.length) {
    const words = block.text.slice(at.start, at.end), q = squashedText(words);
    if (q.length >= ALONE && hitsOf(all, q).length < 2) ranges = locatePassage(text.items, { text: words }).text;
  }
  return joinLines(rectsFor(text.divs, ranges, el));
}

const TEXT = 4; // NodeFilter.SHOW_TEXT

/** The passage's lines in the reading view, in px from the top left of what `stage` scrolls. */
export function linesInFlow(stage: HTMLElement, page: Pick<ModelPage, "blocks"> | undefined, at: Passage): UnitBox[] {
  const block = page?.blocks.find((b) => b.id === at.blockId);
  const el = blockIn(stage, at);
  if (!block || !el) return [];
  const list = at.item === undefined ? null : el.children[at.item];
  const nodes: Text[] = [];
  const walk = el.ownerDocument.createTreeWalker(list ?? el, TEXT);
  for (let n = walk.nextNode(); n; n = walk.nextNode()) nodes.push(n as Text);
  const words = block.text.slice(at.start, at.end), from = list ? block.text.lastIndexOf("\n", at.start) + 1 : 0;
  const before = squashedText(block.text.slice(from, at.start).replace(list ? /^(?:•|\d+\.)\s+/ : /^/, "")), all = squashedText(words);
  let nth = 0;
  for (let k = (before + all).indexOf(all); k >= 0 && k < before.length; k = (before + all).indexOf(all, k + 1)) nth++;
  const at0 = stage.getBoundingClientRect(), out: UnitBox[] = [];
  const range = el.ownerDocument.createRange();
  for (const r of locatePassage({ strs: nodes.map((n) => n.data), eol: [] }, { text: words, nth }).text) {
    const node = nodes[r.item];
    if (!node) continue;
    range.setStart(node, r.start);
    range.setEnd(node, r.end);
    for (const b of Array.from(range.getClientRects())) if (b.width > 0 && b.height > 0) out.push({ x: b.left - at0.left - stage.clientLeft + stage.scrollLeft, y: b.top - at0.top - stage.clientTop + stage.scrollTop, w: b.width, h: b.height });
  }
  return linesOf(out);
}

/** Boxes in px on one line run together, words set in bold or italics between them included. */
function linesOf(boxes: readonly UnitBox[]): UnitBox[] {
  const out: UnitBox[] = [];
  for (const b of boxes) {
    const last = out.at(-1), mid = b.y + b.h / 2;
    if (!last || mid < last.y || mid > last.y + last.h) { out.push({ ...b }); continue; }
    const x = Math.min(last.x, b.x), y = Math.min(last.y, b.y);
    last.w = Math.max(last.x + last.w, b.x + b.w) - x; last.h = Math.max(last.y + last.h, b.y + b.h) - y;
    last.x = x; last.y = y;
  }
  return out;
}

/** The block the passage is in, in the reading view. */
export function blockIn(stage: HTMLElement, at: Pick<Passage, "blockId">): HTMLElement | null {
  for (const el of stage.querySelectorAll<HTMLElement>(".reflow [data-block-id]")) if (el.dataset.blockId === at.blockId) return el;
  return null;
}
