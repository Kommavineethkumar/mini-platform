// What a language needs besides its colours when it has no syntax tree to say it: how far in the next line goes, and which
// lines fold. Both are read from the lines themselves: an opener at the end of one, and how far in the ones after it are.
import { foldService, type IndentContext, indentService } from "@codemirror/language";
import type { EditorState, Extension } from "@codemirror/state";

export interface Shape {
  /** The line before ends with something that opens a block. */
  opens?: RegExp;
  /** The line itself starts with something that closes one. */
  closes?: RegExp;
}

/** Columns of white space at the start of `text`. */
export function widthOf(text: string, tabSize: number): number {
  let n = 0;
  for (let i = 0; i < text.length; i++) {
    const c = text.charCodeAt(i);
    if (c === 9) n += tabSize - (n % tabSize); else if (c === 32) n++; else break;
  }
  return n;
}

function indentOf(cx: IndentContext, pos: number, shape: Shape): number | undefined {
  const line = cx.state.doc.lineAt(pos), broken = cx.simulatedBreak === pos;
  const own = (broken ? cx.textAfterPos(pos) : line.text).trimStart();
  let above = broken ? line.text.slice(0, pos - line.from) : "", n = line.number;
  for (let left = 200; !above.trim() && n > 1 && left > 0; left--) above = cx.state.doc.line(--n).text;
  if (!above.trim()) return undefined;
  const base = widthOf(above, cx.state.tabSize), opened = !!shape.opens?.test(above.trimEnd()), closing = !!shape.closes?.test(own);
  if (!opened && !closing) return undefined; // as the line above, or as the person left it
  return Math.max(0, base + (opened ? cx.unit : 0) - (closing ? cx.unit : 0));
}

/** The lines under `from`'s line that are further in than it, without the empty ones at their end. */
function foldOf(state: EditorState, from: number): { from: number; to: number } | null {
  const line = state.doc.lineAt(from), text = line.text;
  if (!text.trim()) return null;
  const base = widthOf(text, state.tabSize);
  let at = line.to, end = -1;
  const rest = state.doc.iterRange(line.to);
  // Read in pieces, never line by line from the start: a block can be the whole of a long file.
  let part = "";
  const take = (s: string): boolean => {
    if (s.trim()) { if (widthOf(s, state.tabSize) <= base) return false; end = at + s.length; }
    at += s.length;
    return true;
  };
  for (rest.next(); !rest.done; rest.next()) {
    if (rest.lineBreak) { if (!take(part)) return end > line.to ? { from: line.to, to: end } : null; part = ""; at += rest.value.length; }
    else part += rest.value;
  }
  take(part);
  return end > line.to ? { from: line.to, to: end } : null;
}

export const linesFold: Extension = foldService.of((state, from) => foldOf(state, from));
export const linesIndent = (shape: Shape): Extension => indentService.of((cx, pos) => indentOf(cx, pos, shape));
