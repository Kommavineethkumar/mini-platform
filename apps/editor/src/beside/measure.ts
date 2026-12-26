// Which source line is at which height, on both sides: in the text as the editor drew it, and on the laid-out page.
import type { EditorView } from "@codemirror/view";
import { type Scroller, type Spot, spotsOf } from "./model";

export const measureOf = (el: HTMLElement): Scroller => ({ top: el.scrollTop, view: el.clientHeight, all: el.scrollHeight });

/** The line (with its part) at a height of the text's scroller, wrapped and folded lines as they are drawn. */
export function textLineAt(v: EditorView, y: number): number {
  const b = v.lineBlockAtHeight(y - v.documentPadding.top), doc = v.state.doc;
  const first = doc.lineAt(b.from).number, last = doc.lineAt(b.to).number;
  const part = b.height > 0 ? Math.min(1, Math.max(0, (y - v.documentPadding.top - b.top) / b.height)) : 0;
  return first + part * (last + 1 - first);
}
export function textHeightOf(v: EditorView, line: number): number {
  const doc = v.state.doc;
  if (line >= doc.lines + 1) return v.scrollDOM.scrollHeight;
  const n = Math.min(doc.lines, Math.max(1, Math.floor(line))), b = v.lineBlockAt(doc.line(n).from);
  const first = doc.lineAt(b.from).number, last = doc.lineAt(b.to).number;
  return v.documentPadding.top + b.top + ((line - first) / (last + 1 - first)) * b.height;
}

/** Where each block of the page `el` scrolls came from in a source `lines` long. */
export function spotsIn(el: HTMLElement, lines: number): Spot[] {
  const zero = el.getBoundingClientRect().top - el.scrollTop;
  const rows = [...el.querySelectorAll<HTMLElement>("[data-line]")].map((b) => {
    const r = b.getBoundingClientRect();
    return { line: Number(b.dataset.line), end: Number(b.dataset.end), top: r.top - zero, bottom: r.bottom - zero };
  });
  return spotsOf(rows, lines, el.scrollHeight);
}
