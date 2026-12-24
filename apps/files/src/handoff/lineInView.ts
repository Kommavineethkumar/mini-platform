// The line of a file the person is looking at in the preview, so the Editor opens there and not at the top.

/** 1 is the first line. `text` up to `at` ends on this one. */
export const lineAt = (text: string, at: number): number => { let n = 1; for (let i = text.indexOf("\n"); i >= 0 && i < at; i = text.indexOf("\n", i + 1)) n++; return n; };

/** The first line start that is not above `top`, given where each start is drawn (undefined: nowhere, as for an empty line). Lines go down the page. */
export function firstInView(count: number, topOf: (line: number) => number | undefined, top: number): number {
  let low = 0, high = count - 1;
  while (low < high) {
    const middle = (low + high) >> 1;
    let seen = middle, y = topOf(seen);
    while (y === undefined && seen < high) y = topOf(++seen);
    if (y === undefined || y >= top) high = middle; else low = seen + 1;
  }
  return Math.min(low, count - 1) + 1;
}

/**
 * The line in `body` (the preview's own element): the caret's while editing, the start of a text selection, else the first one in
 * sight once the text was scrolled. Undefined when there is none to speak of: at the top, or in a preview that is not the file's own
 * lines (a table, a laid-out page).
 */
export function lineInView(body: HTMLElement | null): number | undefined {
  const field = body?.querySelector("textarea");
  if (field) { const line = lineAt(field.value, field.selectionStart ?? 0); return line > 1 ? line : undefined; }
  const code = body?.querySelector<HTMLElement>(".numbered-code .code"), node = code?.firstChild;
  if (!body || !code || !node || node.nodeType !== 3) return undefined;
  const text = node.nodeValue ?? "", picked = code.ownerDocument.getSelection();
  if (picked?.rangeCount) {
    const { startContainer, startOffset, collapsed } = picked.getRangeAt(0);
    if (!collapsed && startContainer === node) return lineAt(text, startOffset);
  }
  let pane: HTMLElement | null = code;
  while (pane && !(pane.scrollTop > 0)) pane = pane === body ? null : pane.parentElement;
  if (!pane) return undefined;
  const starts = [0];
  for (let i = text.indexOf("\n"); i >= 0; i = text.indexOf("\n", i + 1)) starts.push(i + 1);
  // Long lines wrap, so a line's place is asked, not counted. A range over one letter is one box.
  const range = code.ownerDocument.createRange();
  const topOf = (line: number) => {
    const at = starts[line] ?? 0;
    range.setStart(node, Math.min(at, text.length)); range.setEnd(node, Math.min(at + 1, text.length));
    const box = range.getBoundingClientRect();
    return box.height ? box.top : undefined;
  };
  const line = firstInView(starts.length, topOf, pane.getBoundingClientRect().top - 2);
  return line > 1 ? line : undefined;
}
