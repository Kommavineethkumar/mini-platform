// The words the person selected in the open PDF, and the pages they run over. A selection can start on one page and end on the
// next: it is still one passage, cited by both pages ("pages 3 to 4") and kept under the first. Works on the drawn pages and in
// the reading view. Reads the selection only when asked (a press, or the menu that names it); nothing is kept.

/** What is selected: its words, and the first and last page they are on. */
export interface SelectedPages { text: string; from: number; to: number }

const PAGE = ".page[data-page], .rpage[data-page]";
const elementOf = (n: Node): Element | null => (n.nodeType === 1 ? (n as Element) : n.parentElement);
const numberOf = (p: HTMLElement): number => Number(p.dataset.page);

/**
 * The words of a range with the line breaks the page drew. The page's text layer ends a line with `<br>`, which a range's own
 * text leaves out, so the last word of one line would run into the first of the next.
 */
export function rangeText(r: Range): string {
  const f = r.cloneContents();
  for (const el of f.querySelectorAll(".pagemark, .tbl-under, .pass-side, .pass-pens, .sit-stop")) el.remove();
  for (const br of f.querySelectorAll("br")) br.replaceWith("\n");
  for (const p of f.querySelectorAll(PAGE)) p.append("\n");
  return f.textContent ?? "";
}

/** Whether `r` takes any words of `page`: its label in the reading view ("Page 4") is not one of them. */
function hasWords(r: Range, page: HTMLElement): boolean {
  const part = r.cloneRange();
  if (!page.contains(r.startContainer)) part.setStart(page, 0);
  if (!page.contains(r.endContainer)) part.setEnd(page, page.childNodes.length);
  return rangeText(part).trim() !== "";
}

/** The person's selection on the pages in `stage`, or null: nothing selected, or it starts or ends outside the document. */
export function selectedPages(stage: HTMLElement | null, selection: Selection | null | undefined = stage?.ownerDocument.getSelection()): SelectedPages | null {
  if (!stage || !selection?.rangeCount || !selection.anchorNode) return null;
  const text = String(selection).trim();
  if (!text) return null;
  const r = selection.getRangeAt(0);
  const pageOf = (n: Node) => elementOf(n)?.closest<HTMLElement>(PAGE) ?? null;
  const first = pageOf(r.startContainer), last = pageOf(r.endContainer);
  if (!stage.contains(r.startContainer) || !stage.contains(r.endContainer)) return null;
  // The everyday case, answered without looking at the other pages.
  if (first && first === last) return numberOf(first) >= 1 ? { text, from: numberOf(first), to: numberOf(first) } : null;
  // A drag can also end in the gap between two pages, so the pages are the ones whose words it takes.
  const pages = [...stage.querySelectorAll<HTMLElement>(PAGE)].filter((p) => numberOf(p) >= 1 && r.intersectsNode(p) && hasWords(r, p)).map(numberOf);
  return pages.length ? { text, from: Math.min(...pages), to: Math.max(...pages) } : null;
}

/** The selection when the page being read is part of it. Words left selected on a page the person has gone on from are not used. */
export function selectionOn(stage: HTMLElement | null, page: number): SelectedPages | null {
  const s = selectedPages(stage);
  return s && page >= s.from && page <= s.to ? s : null;
}

/** "page 3", or "pages 3 to 4". */
export const pagesWords = (from: number, to: number): string => (to > from ? `pages ${from} to ${to}` : `page ${from}`);

/** The words selected on the pages, for Find: one line of at most 100 characters, or null. A longer passage is not looked for again. */
export function wordsToFind(stage: HTMLElement | null): string | null {
  const text = selectedPages(stage)?.text.replace(/\s+/g, " ").trim() ?? "";
  return text && text.length <= 100 ? text : null;
}

const LETTER = /[\p{L}\p{M}\p{N}]/u;
/** Scripts written without spaces: there the end of a selection says nothing about where a word ends. */
const UNSPACED = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Thai}\p{Script=Lao}\p{Script=Khmer}\p{Script=Myanmar}]/u;
const inWord = (text: string, at: number): boolean => { const a = text[at - 1] ?? "", b = text[at] ?? ""; return LETTER.test(a) && LETTER.test(b) && !UNSPACED.test(a + b); };

/** `r` with the words it cuts taken whole, for what is kept from it: a drag starts or ends a letter off more often than not. A part
 *  of one word was meant as that, and stays. */
export function wholeWords(r: Range): Range {
  const out = r.cloneRange();
  if (!/\S\s+\S/.test(rangeText(r))) return out;
  const { startContainer: from, endContainer: to } = r;
  if (from.nodeType === 3) { const t = from.nodeValue ?? ""; let at = r.startOffset; while (inWord(t, at)) at--; out.setStart(from, at); }
  if (to.nodeType === 3) { const t = to.nodeValue ?? ""; let at = r.endOffset; while (inWord(t, at)) at++; out.setEnd(to, at); }
  return out;
}

/** The person's own selection in `stage` grows to whole words, so what they see marked is what is kept. */
export function selectWholeWords(stage: HTMLElement | null): void {
  const selection = stage?.ownerDocument.getSelection();
  if (!stage || !selection?.rangeCount || selection.isCollapsed) return;
  const r = selection.getRangeAt(0), whole = wholeWords(r);
  if (!stage.contains(r.commonAncestorContainer) || (whole.startOffset === r.startOffset && whole.endOffset === r.endOffset)) return;
  // Drawn from its end to its start, it stays so: Shift and an arrow go on from the end the person moved.
  const back = selection.anchorNode === r.endContainer && selection.anchorOffset === r.endOffset;
  const start = [whole.startContainer, whole.startOffset] as const, end = [whole.endContainer, whole.endOffset] as const;
  if (back) selection.setBaseAndExtent(...end, ...start); else selection.setBaseAndExtent(...start, ...end);
}

/** The text of `el` that says something, in order. */
function textsOf(el: Element): Text[] {
  const walk = el.ownerDocument.createTreeWalker(el, 4), out: Text[] = [];
  for (let t = walk.nextNode(); t; t = walk.nextNode()) if (t.nodeValue?.trim()) out.push(t as Text);
  return out;
}

/** A page's own number, alone at its head or foot: "12", "- 12 -", "iv". Nobody means it as a paragraph. */
const FOLIO = /^[^\p{L}\p{N}]*(?:\p{N}{1,5}|[ivxlc]{1,7})[^\p{L}\p{N}]*$/iu;

/** The paragraphs of a drawn page, from where its lines stand: another begins after a gap, at another size of type, or in another column. */
function drawnParagraphs(layer: Element): Text[][] {
  const out: Text[][] = [];
  let line: DOMRect | null = null;
  for (const t of textsOf(layer)) {
    const box = t.parentElement?.getBoundingClientRect();
    if (!box) continue;
    const size: number = Math.max(box.height, line?.height ?? 0), near: boolean = !!line && box.top - line.bottom < size * 0.6 && box.bottom > line.top;
    const beside: boolean = near && !!line && Math.abs(box.top - line.top) < size / 2;
    const under: boolean = near && !!line && box.left < line.right && box.right > line.left && Math.abs(box.height - line.height) < size / 4;
    if (beside || under) out[out.length - 1]?.push(t); else out.push([t]);
    // The pieces of one line stand beside each other: together they are the line that the next one is held against.
    line = beside && line ? new DOMRect(Math.min(line.left, box.left), line.top, Math.max(line.right, box.right) - Math.min(line.left, box.left), line.height) : box;
  }
  const said = out.filter((p) => !FOLIO.test(p.map((t) => t.data).join("")));
  return said.length ? said : out;
}

/** Selects a paragraph for a person without a mouse: the one after the selection, else the first that starts in sight. From there
 *  Shift and the arrows take more or less. False when there is none. `top` is how much of the stage the bar lies over. */
export function selectParagraph(stage: HTMLElement | null, top = 0): boolean {
  const selection = stage?.ownerDocument.getSelection();
  if (!stage || !selection) return false;
  const all = [...[...stage.querySelectorAll("[data-block-id]")].map(textsOf), ...[...stage.querySelectorAll(".page .textLayer")].flatMap(drawnParagraphs)].filter((p) => p.length);
  const from = selection.rangeCount && !selection.isCollapsed && stage.contains(selection.focusNode) ? selection.getRangeAt(0).cloneRange() : null;
  from?.collapse(false);
  const pane = stage.getBoundingClientRect(), edge = pane.top + top;
  const topOf = (t: Text | undefined) => t?.parentElement?.getBoundingClientRect().top ?? 0;
  const next = all.find(([first]) => first && (from ? from.comparePoint(first, 0) >= 0 : topOf(first) >= edge));
  const first = next?.[0], last = next?.[next.length - 1];
  if (!first || !last) return false;
  selection.setBaseAndExtent(first, 0, last, last.data.length);
  // Never `scrollIntoView`: it also scrolls the document itself (see `scrollWithin`).
  const above = topOf(first) - edge, below = (last.parentElement?.getBoundingClientRect().bottom ?? 0) - pane.bottom;
  if (above < 0) stage.scrollTop += above; else if (below > 0) stage.scrollTop += Math.min(below + 16, above);
  return true;
}

/** Shift and the up or down arrow on a drawn page: its lines are laid out one by one, so the browser finds no line above or below.
 *  The selection ends at the end of the next line, or of the one before. False where the browser does it, as in the reading view. */
export function extendLine(stage: HTMLElement | null, down: boolean): boolean {
  const selection = stage?.ownerDocument.getSelection(), at = selection?.focusNode, anchor = selection?.anchorNode;
  if (!stage || !selection || !anchor || !at || !elementOf(at)?.closest(".textLayer")) return false;
  const lines: { top: number; bottom: number; last: Text }[] = [];
  let here = -1;
  for (const t of [...stage.querySelectorAll(".page .textLayer")].flatMap(textsOf)) {
    const box = t.parentElement?.getBoundingClientRect(), line = lines[lines.length - 1];
    if (!box) continue;
    if (line && box.top < line.bottom && box.bottom > line.top && Math.abs(box.top - line.top) < box.height / 2) line.last = t;
    else lines.push({ top: box.top, bottom: box.bottom, last: t });
    if (t === at || at.contains(t) || at.compareDocumentPosition(t) & 2) here = lines.length - 1;
  }
  const to = lines[here + (down ? 1 : -1)];
  if (!to) return true;
  selection.setBaseAndExtent(anchor, selection.anchorOffset, to.last, to.last.data.length);
  const pane = stage.getBoundingClientRect();
  if (to.bottom > pane.bottom) stage.scrollTop += to.bottom - pane.bottom + 16; else if (to.top < pane.top) stage.scrollTop += to.top - pane.top - 16;
  return true;
}
