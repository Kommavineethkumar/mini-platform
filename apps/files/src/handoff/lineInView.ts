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
  const code = body?.querySelector<HTMLElement>(".numbered-code .code");
  if (!body || !code) return undefined;
  const parts = [...code.children], picked = code.ownerDocument.getSelection();
  /** 1 is the first line: those of the parts before `part`, then the ones in it. */
  const lineOf = (part: Element, at: number) => { let n = at + 1; for (const p of parts) { if (p === part) break; n += p.childElementCount; } return n; };
  if (picked?.rangeCount) {
    const { startContainer, collapsed } = picked.getRangeAt(0), from = (startContainer.nodeType === 3 ? startContainer.parentElement : startContainer as Element)?.closest(".code-line"), part = from?.parentElement;
    if (!collapsed && from && part && code.contains(from)) return lineOf(part, [...part.children].indexOf(from));
  }
  let pane: HTMLElement | null = code;
  while (pane && !(pane.scrollTop > 0)) pane = pane === body ? null : pane.parentElement;
  if (!pane) return undefined;
  // Long lines wrap, so a line's place is asked, not counted. First the part at the top edge, which is laid out, then the line in it.
  const top = pane.getBoundingClientRect().top - 2, topOf = (el: Element | undefined) => { const box = el?.getBoundingClientRect(); return box?.height ? box.top : undefined; };
  const after = firstInView(parts.length, (i) => topOf(parts[i]), top), here = parts[after - 1], before = parts[after - 2];
  const part = before && before.getBoundingClientRect().bottom > top ? before : here;
  if (!part) return undefined;
  const lines = [...part.children], at = firstInView(lines.length, (i) => topOf(lines[i]), top) - 1;
  const line = lineOf(part, at);
  return line > 1 ? line : undefined;
}
