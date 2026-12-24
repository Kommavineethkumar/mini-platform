// A file's indentation written another way, line by line: each full step becomes one of the new kind, and what is left over
// (text lined up by eye) stays as spaces. No imports but the shape of an indentation.
import { type Indent, indentUnitOf } from "./detect";

export interface LineChange { from: number; to: number; insert: string }

/** Columns of the white space a line starts with, and how many characters it is. */
export function leadOf(line: string, tabSize: number): { cols: number; chars: number } {
  let cols = 0, i = 0;
  for (; i < line.length; i++) {
    const c = line[i];
    if (c === "\t") cols += tabSize - (cols % tabSize); else if (c === " ") cols++; else break;
  }
  return { cols, chars: i };
}

/** `cols` columns that were indented the `from` way, written the `to` way. */
export function leadAs(cols: number, from: Indent, to: Indent): string {
  return indentUnitOf(to).repeat(Math.floor(cols / from.size)) + " ".repeat(cols % from.size);
}

/** What changes to go from one indentation to the other. Offsets are into `text`, whose lines end in "\n". */
export function convertIndent(text: string, from: Indent, to: Indent): LineChange[] {
  const out: LineChange[] = [];
  if (from.tabs && to.tabs) return out; // only drawn wider or narrower; spaces after the tabs were put there by eye
  for (let at = 0; at < text.length;) {
    const nl = text.indexOf("\n", at), end = nl < 0 ? text.length : nl, c = text.charCodeAt(at);
    if (c === 32 || c === 9) {
      const line = text.slice(at, end), { cols, chars } = leadOf(line, from.size), next = leadAs(cols, from, to);
      if (next !== line.slice(0, chars)) out.push({ from: at, to: at + chars, insert: next });
    }
    if (nl < 0) break;
    at = nl + 1;
  }
  return out;
}
