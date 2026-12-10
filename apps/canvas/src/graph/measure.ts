// How big a node must be to hold its label. The canvas wraps text with a 2D
// context (`layout` in render.ts); the engines are pure, so the measuring function
// is passed in and the default is an estimate good enough to lay a graph out.

import type { NodeShape, Size } from "./types";

/** The canvas text size and line height (render.ts). */
export const TEXT_SIZE = 16;
export const LINE = 1.3;

/** The width of one line of text in canvas units. */
export type Measure = (text: string) => number;

const NARROW = new Set(" .,:;'|!ijlI()[]`");

/** An estimate of a sans-serif at `TEXT_SIZE`: no canvas, same answer everywhere. */
export const approxMeasure: Measure = (text) => {
  let em = 0;
  for (const ch of text) {
    const c = ch.codePointAt(0) ?? 0;
    if (c >= 0x1100) em += 1;          // CJK, emoji and other wide forms
    else if (NARROW.has(ch)) em += 0.3;
    else if (c >= 65 && c <= 90) em += 0.68;
    else em += 0.54;
  }
  return em * TEXT_SIZE;
};

/** Lines of a text wrapped to a width, the way the canvas wraps: at spaces, never inside a word. */
export function wrapText(text: string, width: number, measure: Measure = approxMeasure): string[] {
  const lines: string[] = [];
  for (const para of text.split("\n")) {
    let line = "";
    for (const word of para.split(/(\s+)/)) {
      const next = line + word;
      if (line && measure(next) > width) { lines.push(line.trimEnd()); line = word.trimStart(); }
      else line = next;
    }
    lines.push(line);
  }
  return lines;
}

const WRAP = 200;
const WIDEST = 480;
const MIN: Size = { w: 80, h: 40 };

/**
 * The size of a node from its label and shape: the text wrapped to a comfortable
 * width, plus the room each outline takes from its bounding box (a diamond holds
 * half its box, an ellipse about 70%). Whole numbers, never under 80 by 40.
 */
export function nodeSize(label: string, shape: NodeShape = "rect", measure: Measure = approxMeasure): Size {
  const lines = wrapText(label, shape === "sticky" ? 160 : WRAP, measure);
  let tw = 0;
  for (const l of lines) tw = Math.max(tw, measure(l));
  tw = Math.min(tw, WIDEST);
  const th = lines.length * TEXT_SIZE * LINE;
  let w = tw + 32, h = th + 24;
  if (shape === "pill") w = tw + 48;
  else if (shape === "hexagon") w = tw + 64;
  else if (shape === "cylinder") h = th + 48;
  else if (shape === "diamond") { w = tw * 2 + 24; h = th * 2 + 24; }
  else if (shape === "ellipse") { w = tw * Math.SQRT2 + 24; h = th * Math.SQRT2 + 24; }
  else if (shape === "sticky") w = h = Math.max(tw + 32, th + 32, 120);
  return { w: Math.ceil(Math.max(w, MIN.w)), h: Math.ceil(Math.max(h, MIN.h)) };
}
