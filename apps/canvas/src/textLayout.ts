// How text is laid out on the canvas, in one place: the canvas renderer (render.ts) and the SVG export (exportSvg.ts)
// both wrap and place text with these rules, so an exported board reads the way the board on screen does. Pure: the
// width of a piece of text comes from whoever calls (a 2D context on screen, a stand-in in tests).

/** The line height of a text shape, as a share of its font size. */
export const LINE = 1.3;

/** The font size of text on the canvas, in canvas units: the one size the renderer, the export and the graph engines share. */
export const TEXT_SIZE = 16;

/** The sizes the words of a shape can have beside the usual one (textSize.ts), as the shape keeps them. */
export type TextSize = "small" | "large";
/** The font size of a shape's words: the usual one when it keeps no size, or one this build does not know. */
export const textPx = (s: { textSize?: unknown } | undefined): number => (s?.textSize === "large" ? 24 : s?.textSize === "small" ? 12 : TEXT_SIZE);

/** A frame's name, drawn above its top-left corner: the font size, the gap to the frame, and the name of an unnamed one. */
// style-ok: canvas units of the board's own drawing, not the interface's spacing.
export const FRAME_LABEL = { size: 12, gap: 4, fallback: "Frame" } as const;

/** How far a shape's centred label sits in from the sides of its box: the board, the SVG export and the editor agree. */
export const labelPad = (w: number): number => Math.min(12, w / 8);

/**
 * Lines of `text` wrapped to `width`: a line breaks at white space when the next word would not fit, a word longer than
 * the width stays whole on its own line, and every "\n" starts a new line. `measure` gives a piece of text's width.
 * `edge` is the width of the box the lines are cut off at, for whoever draws them in one: a word longer than that is
 * broken where the line is full, as a text field breaks it, so none of its letters are lost at the box's sides.
 */
export function wrapLines(text: string, width: number, measure: (text: string) => number, edge = Infinity): string[] {
  const lines: string[] = [];
  for (const para of text.split("\n")) {
    let line = "";
    for (const word of para.trimEnd().split(/(\s+)/)) {
      const next = line + word;
      if (line && measure(next) > width) {
        // Soft wrapping must not turn indentation into a blank row; explicit newline paragraphs still do.
        if (line.trim()) lines.push(line.trimEnd());
        line = word.trimStart();
      } else line = next;
      while (edge < Infinity && measure(line) > edge) {
        const n = lettersIn(line, width, measure);
        if (!n) break;
        lines.push(line.slice(0, n));
        line = line.slice(n);
      }
    }
    lines.push(line);
  }
  return lines;
}

/** How many UTF-16 units of `word` fit `width`, or 0 when it is too narrow for a few letters and the word is better left whole. */
function lettersIn(word: string, width: number, measure: (text: string) => number): number {
  let lo = 0, hi = word.length;
  while (lo < hi) { const n = Math.ceil((lo + hi) / 2); if (measure(word.slice(0, n)) <= width) lo = n; else hi = n - 1; }
  // Never between the two halves of one character.
  if (/[\uD800-\uDBFF]/.test(word.charAt(lo - 1))) lo--;
  return lo < 3 ? 0 : lo;
}

/**
 * What a writer without a canvas needs to know about the font: how wide a piece of text is at a font size, and where
 * the alphabetic baseline sits. `ascent` is the distance from the top of a line (the canvas's "top" baseline) down to
 * the alphabetic baseline, `descent` the distance from the alphabetic baseline down to the canvas's "bottom" one; both
 * are shares of the font size.
 */
export interface TextMeasure {
  width: (text: string, px: number, face?: { bold?: boolean; italic?: boolean; font?: "serif" | "hand" | "mono" | undefined }) => number;
  ascent: number;
  descent: number;
  /** `ascent` in another face (wordLayout.ts); the theme's when left out. */
  ascentIn?: (font: "serif" | "hand" | "mono") => number;
}
