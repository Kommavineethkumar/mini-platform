// Reads the lines a selection covers from the drawn pages' text layers, for copyText.ts. Only on the person's copy or
// hand-off; it changes nothing on the page.
import type { ReadingModel } from "../reading/model";
import { type DrawnLine, type DrawnPage, copyText } from "./copyText";

/** A page with more pieces of text than this is a drawing or a map: the plain copy is left alone rather than holding the window. */
const PIECES_MAX = 6000;

/** The part of `node`'s words inside `range`. */
function pickedOf(node: Text, range: Range): string {
  if (!range.intersectsNode(node)) return "";
  const from = node === range.startContainer ? range.startOffset : 0, to = node === range.endContainer ? range.endOffset : node.data.length;
  return node.data.slice(from, to);
}

/** The text layer's lines, top to bottom as the PDF gives them. pdf.js ends a line with a `<br>`; one it missed shows as a step down. */
export function drawnLines(layer: Element, range: Range): DrawnLine[] | null {
  // Turned pages have their lines up the screen, so their boxes say nothing about where a line ends.
  const upright = (layer.getAttribute("data-main-rotation") ?? "0") === "0";
  const walk = layer.ownerDocument.createTreeWalker(layer, 5 /* elements and text */, { acceptNode: (n) => (n.nodeType === 3 || n.nodeName === "BR" ? 1 : 3) });
  const lines: DrawnLine[] = [];
  let line: DrawnLine | null = null, pieces = 0;
  for (let n = walk.nextNode(); n; n = walk.nextNode()) {
    if (++pieces > PIECES_MAX) return null;
    if (n.nodeType !== 3) { line = null; continue; }
    const node = n as Text, picked = pickedOf(node, range);
    const r = upright && node.data.trim() ? node.parentElement?.getBoundingClientRect() : undefined;
    const box = r && r.height > 0 ? { left: r.left, right: r.right, top: r.top, bottom: r.bottom } : undefined;
    const mid = box ? (box.top + box.bottom) / 2 : 0;
    if (!line || (box && line.box && (mid > line.box.bottom || mid < line.box.top))) { line = { full: "", picked: "" }; lines.push(line); }
    line.full += node.data;
    line.picked += picked;
    if (box) line.box = line.box ? { left: Math.min(line.box.left, box.left), right: Math.max(line.box.right, box.right), top: Math.min(line.box.top, box.top), bottom: Math.max(line.box.bottom, box.bottom) } : box;
  }
  return lines;
}

/**
 * The selected words of the drawn pages in `stage` as paragraphs, or null to leave the copy as the browser makes it: nothing
 * selected on a page, one line only, or a page whose text has not been read yet.
 */
export function selectedParagraphs(stage: HTMLElement | null, model: ReadingModel | null | undefined): string | null {
  const selection = stage?.ownerDocument.getSelection();
  if (!stage || !model || !selection || selection.rangeCount !== 1 || selection.isCollapsed) return null;
  const range = selection.getRangeAt(0);
  const pages: DrawnPage[] = [];
  for (const el of stage.querySelectorAll<HTMLElement>(".page[data-page]")) {
    const layer = el.querySelector(".textLayer");
    if (!layer || !range.intersectsNode(layer)) continue;
    const lines = drawnLines(layer, range);
    const page = model.pages[Number(el.dataset.page) - 1];
    if (!lines) return null;
    if (!lines.some((l) => l.picked.trim())) continue;
    if (!page || page.pending) return null;
    pages.push({ lines, blocks: page.blocks });
  }
  return copyText(pages);
}
