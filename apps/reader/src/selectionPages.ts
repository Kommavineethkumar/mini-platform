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

/** Selects a paragraph of the reading view for a person without a mouse: the one after the selection, else the first that starts in
 *  sight. From there Shift and the arrows take more or less. False when there is none. */
export function selectParagraph(stage: HTMLElement | null, top = 0): boolean {
  const selection = stage?.ownerDocument.getSelection();
  if (!stage || !selection) return false;
  const blocks = [...stage.querySelectorAll<HTMLElement>("[data-block-id]")].filter((b) => b.textContent?.trim());
  const from = selection.rangeCount && !selection.isCollapsed && stage.contains(selection.focusNode) ? selection.getRangeAt(0).endContainer : null;
  const edge = stage.getBoundingClientRect().top + top;
  const at = from ? blocks.findIndex((b) => b.contains(from)) + 1 : blocks.findIndex((b) => b.getBoundingClientRect().top >= edge);
  const block = blocks[at];
  if (!block) return false;
  // From the first letter to the last, so that Shift and an arrow go on from there and not from the block around them.
  const texts = stage.ownerDocument.createTreeWalker(block, 4);
  let first: Node | null = null, last: Node | null = null;
  for (let t = texts.nextNode(); t; t = texts.nextNode()) { first ??= t; last = t; }
  if (!first || !last) return false;
  selection.setBaseAndExtent(first, 0, last, last.nodeValue?.length ?? 0);
  block.scrollIntoView({ block: "nearest" });
  return true;
}
