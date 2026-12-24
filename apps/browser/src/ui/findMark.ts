// Find in the Reader's own article (the plain view and Typeset): where a match is, and the mark on it.

/** A DOM range over characters `start` to `end` of a block's drawn text (marks and note references keep the text exact). */
export function rangeIn(el: HTMLElement, start: number, end: number): Range | null {
  const doc = el.ownerDocument;
  const walk = doc.createTreeWalker(el, NodeFilter.SHOW_TEXT);
  const r = doc.createRange();
  let pos = 0;
  let began = false;
  for (let n = walk.nextNode() as Text | null; n; n = walk.nextNode() as Text | null) {
    const len = n.data.length;
    if (!began && start <= pos + len) { r.setStart(n, start - pos); began = true; }
    if (began && end <= pos + len) { r.setEnd(n, end - pos); return r; }
    pos += len;
  }
  return null;
}

/** The current find match, drawn with the CSS Custom Highlight API where the engine has it (the page's own text is untouched). */
const FIND_MARK = "ts-find";
export function markFound(range: Range | null) {
  const reg = (globalThis.CSS as { highlights?: Map<string, unknown> } | undefined)?.highlights;
  const Make = (globalThis as { Highlight?: new (...r: Range[]) => unknown }).Highlight;
  if (!reg) return;
  if (range && Make) reg.set(FIND_MARK, new Make(range)); else reg.delete(FIND_MARK);
}
