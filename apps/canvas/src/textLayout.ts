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
  lo = wholeLetters(word, lo);
  return lo < 3 ? 0 : lo;
}

const LETTERS = typeof Intl === "object" && typeof Intl.Segmenter === "function" ? new Intl.Segmenter(undefined, { granularity: "grapheme" }) : null;
/** Letters no other joins on to: a cut between two of these is a cut between letters. */
const PLAIN = /^[\u0020-\u02ff\u3040-\u3098\u309b-\u30ff\u4e00-\u9fff]*$/;
/**
 * How much of the first `n` units of `text` is whole letters as a person sees them: a family emoji, a flag, a letter with its vowel
 * sign or its accent is one, and is never cut in two. A piece of one draws as another picture or an empty box, and half a character
 * is refused by whoever reads the board as JSON.
 */
export function wholeLetters(text: string, n: number): number {
  if (n <= 0 || n >= text.length) return Math.max(0, Math.min(n, text.length));
  if (PLAIN.test(text.slice(n - 1, n + 1))) return n;
  // From a space before it, if there is one near: no letter reaches over that.
  let from = Math.max(0, n - 80);
  for (let i = n - 1; i > from; i--) if (text[i] === " " || text[i] === "\n") { from = i; break; }
  let best = from;
  if (LETTERS) for (const { index, segment } of LETTERS.segment(text.slice(from, n + 40))) { const end = from + index + segment.length; if (end > n) break; best = end; }
  if (best > from || (LETTERS && from === 0)) return best;
  // One letter longer than was looked at, or no way to tell letters apart here: at least not between the two halves of a character.
  return /[\uD800-\uDBFF]/.test(text.charAt(n - 1)) ? n - 1 : n;
}
const RIGHT_TO_LEFT = /[\u0590-\u08ff\ufb1d-\ufdff\ufe70-\ufeff]|\ud83a[\udd00-\udd5f]/;
/**
 * Whether these words run from right to left, as Hebrew and Arabic do: by their first letter, as a browser tells it for a field that is
 * left to decide. It says where a full stop and a number go among them, on the board, in the field and in a picture; not at which side they stand.
 */
export const runsLeftward = (text: string): boolean => RIGHT_TO_LEFT.test(text) && RIGHT_TO_LEFT.test(/\p{L}/u.exec(text)?.[0] ?? "");
/** `text`, or its first `max` units without a piece of a letter at the end. */
export const cutText = (text: string, max: number): string => (text.length <= max ? text : text.slice(0, wholeLetters(text, max)));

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
