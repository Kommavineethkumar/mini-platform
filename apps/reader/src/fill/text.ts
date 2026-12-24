// Fill in and sign: how typed words stand in their place. One set of rules for the screen and the saved copy, so what is seen is
// what is kept. Pure; the width of letters Helvetica does not have is asked of the caller.
import { canWrite, widthOf } from "./helvetica";

/** From one line to the next, and from a line's top to where its letters stand, for size 1. */
export const LEAD = 1.15, BASE = 0.92;
export const MIN_SIZE = 5, MAX_SIZE = 48, MAX_TEXT = 4000, MAX_LINES = 200;
/** The width of `text` at size 1 in the font the window falls back to. */
export type Measure = (text: string) => number;
export const measured = (text: string, measure?: Measure): number => (canWrite(text) || !measure ? widthOf(text) : measure(text));

/** What typed or pasted words may hold: line breaks yes, other control characters no, and no more than a page could take. */
// biome-ignore lint/suspicious/noControlCharactersInRegex: control characters are what this takes out.
export const cleanText = (s: string): string => s.replace(/\r\n?/g, "\n").replace(/\t/g, " ").replace(/[\u0000-\u0009\u000b-\u001f\u007f-\u009f\u2028\u2029\ufeff]/g, "").normalize("NFC").slice(0, MAX_TEXT);

/** The text cut into lines no wider than `width` (0: only where it says so). A word wider than that is cut where it must be. */
export function linesOf(text: string, size: number, width: number, measure?: Measure): string[] {
  const out: string[] = [], fits = (s: string) => measured(s, measure) * size <= width + 0.01;
  for (const para of text.split("\n")) {
    if (out.length >= MAX_LINES) break;
    if (!(width > 0) || fits(para)) { out.push(para); continue; }
    let line = "";
    for (const word of para.split(/(?<= )/)) {
      if (!line || fits((line + word).trimEnd())) line += word;
      else { out.push(line.trimEnd()); line = word; }
      while (line && !fits(line.trimEnd()) && [...line].length > 1) {
        const all = [...line];
        let n = all.length;
        while (n > 1 && !fits(all.slice(0, n).join(""))) n--;
        out.push(all.slice(0, n).join(""));
        line = all.slice(n).join("");
      }
      if (out.length >= MAX_LINES) break;
    }
    out.push(line.trimEnd());
  }
  return out.slice(0, MAX_LINES);
}

/** The largest size, no more than `most`, at which the text fits in the box. */
export function sizeThatFits(text: string, box: { w: number; h: number }, most: number, measure?: Measure): number {
  for (let size = most; size > MIN_SIZE; size -= 0.5) {
    const lines = linesOf(text, size, box.h >= 2 * LEAD * size ? box.w : 0, measure);
    if (lines.length * LEAD * size <= box.h + 0.5 && lines.every((l) => measured(l, measure) * size <= box.w + 0.5)) return size;
  }
  return MIN_SIZE;
}
