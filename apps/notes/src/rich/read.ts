// The blocks of this folder as they stand among a note's lines: a formula on lines of its own, and a box. Used by everything
// that reads a note block by block (the preview, a file, the clipboard, Word), so all of them find the same ones. Pure.
import { boxHead, type BoxHead } from "./box";

const QUOTED = /^\s{0,3}>\s?(.*)$/;
/** A formula left open must not take the rest of the note with it. */
const MOST_LINES = 200;

export interface Formula { tex: string; /** The first line after it. */ to: number }
/** The formula that starts at line `i`: "$$ … $$" on one line, or up to a line that ends with "$$". Null where it is never closed. */
export function formulaAt(line: (i: number) => string | undefined, i: number): Formula | null {
  const m = /^\s{0,3}\$\$(.*)$/.exec(line(i)?.trimEnd() ?? "");
  if (!m) return null;
  const first = m[1] ?? "", same = first.indexOf("$$");
  if (same >= 0) return first.slice(same + 2).trim() ? null : { tex: first.slice(0, same).trim(), to: i + 1 };
  const body = [first];
  for (let k = i + 1; k < i + MOST_LINES; k++) {
    const l = line(k);
    // TeX has no empty lines in a formula, so one means the closing "$$" was forgotten.
    if (l === undefined || (!l.trim() && k > i + 1)) return null;
    const t = l.trimEnd();
    if (t.endsWith("$$")) { body.push(t.slice(0, -2)); return { tex: body.join("\n").trim(), to: k + 1 }; }
    body.push(t);
  }
  return null;
}

export interface BoxLines { head: BoxHead; /** The lines in it, their ">" taken off. */ body: string[]; to: number }
export function boxAt(line: (i: number) => string | undefined, i: number): BoxLines | null {
  const first = QUOTED.exec(line(i) ?? "")?.[1], head = first === undefined ? null : boxHead(first);
  if (!head) return null;
  const body: string[] = [];
  let to = i + 1;
  for (let q = QUOTED.exec(line(to) ?? ""); q; q = QUOTED.exec(line(++to) ?? "")) body.push(q[1] ?? "");
  return { head, body, to };
}
/** Whether a line can start a formula, for a paragraph that ends there. */
export const startsFormula = (text: string): boolean => /^\s{0,3}\$\$/.test(text);

/** Formulas are also written as a block of code: ```math. */
export const isMathCode = (lang: string | undefined): boolean => lang?.toLowerCase() === "math";
