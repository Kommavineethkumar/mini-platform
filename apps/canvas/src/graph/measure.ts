// How big a node must be to hold its label. The canvas wraps text with a 2D
// context (`layout` in render.ts); the engines are pure, so the measuring function
// is passed in and the default is an estimate good enough to lay a graph out.

import { isMoreKind, MORE_SHAPES, wordShare } from "../moreShapes";
import { LINE, TEXT_SIZE, wrapLines } from "../textLayout";
import type { NodeShape, Size } from "./types";

/** The canvas text size and line height (textLayout.ts). */
export { LINE, TEXT_SIZE };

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
  return wrapLines(text, width, measure);
}

const WRAP = 200;
const WIDEST = 480;
const MIN: Size = { w: 80, h: 40 };

/**
 * The size of a node from its label and shape: the text wrapped to a comfortable
 * width, plus the room each outline takes from its bounding box (a diamond holds
 * half its box, an ellipse about 70%). Whole numbers, never under 80 by 40.
 * `px` is the font size of its words when it is not the usual one, which `measure` is for.
 */
export function nodeSize(label: string, shape: NodeShape = "rect", measure: Measure = approxMeasure, px = TEXT_SIZE): Size {
  const wide = px === TEXT_SIZE ? measure : (text: string) => (measure(text) * px) / TEXT_SIZE;
  const lines = wrapText(label, shape === "sticky" ? 160 : WRAP, wide);
  let tw = 0;
  for (const l of lines) tw = Math.max(tw, wide(l));
  tw = Math.min(tw, WIDEST);
  const th = lines.length * px * LINE;
  let w = tw + 32, h = th + 24;
  if (shape === "pill") w = tw + 48;
  else if (shape === "hexagon") w = tw + 64;
  else if (shape === "cylinder") h = th + 48;
  else if (shape === "diamond") { w = tw * 2 + 24; h = th * 2 + 24; }
  else if (shape === "ellipse") { w = tw * Math.SQRT2 + 24; h = th * Math.SQRT2 + 24; }
  else if (isMoreKind(shape)) {
    const [, , sw, sh] = wordShare(shape), usual = MORE_SHAPES[shape].size;
    w = Math.max((tw + 24) / sw, usual.w * 0.75); h = Math.max((th + 16) / sh, usual.h * 0.75);
  }
  else if (shape === "sticky") w = h = Math.max(tw + 32, th + 32, 120);
  return { w: Math.ceil(Math.max(w, MIN.w)), h: Math.ceil(Math.max(h, MIN.h)) };
}
