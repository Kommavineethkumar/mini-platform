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
