// Breaking words into lines. A line breaks at a space and between the letters of Chinese and Japanese, which have none. Inside any other
// word it breaks only when the word alone is too wide.

const clusters = typeof Intl !== "undefined" && "Segmenter" in Intl ? new Intl.Segmenter(undefined, { granularity: "grapheme" }) : undefined;
/** The letters of a word as a reader sees them, so that a mark is never parted from its letter. */
export const letters = (word: string): string[] => (clusters ? Array.from(clusters.segment(word), (s) => s.segment) : [...word]);

/** A letter that takes about as much room as it is tall: Chinese, Japanese, Korean, full-width forms and emoji. */
const WIDE = /[\ufe0f\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}\p{Script=Bopomofo}\p{Emoji_Presentation}\u3000-\u303f\uff01-\uff60\uffe0-\uffe6]/u;
/** How much room a text takes when a narrow letter of a fixed-width font counts as one: for where nothing can be measured. */
export const room = (text: string): number => (WIDE.test(text) ? letters(text).reduce((n, l) => n + (WIDE.test(l) ? 1.62 : 1), 0) : text.length);

/** A line may break on either side of these, but not before a closing mark or after an opening one. */
const FREE = /^[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Bopomofo}\u3000-\u303f\uff01-\uff60]/u;
const CLOSES = /^[、。，．：；！？）〕］｝〉》」』】〗ーぁぃぅぇぉっゃゅょァィゥェォッャュョ々…,.:;!?)\]}%]/u, OPENS = /[（〔［｛〈《「『【〖([{]$/u;
/** The pieces of a word that a line may be broken between: the whole word in most scripts. */
function pieces(word: string): string[] {
  if (!FREE.test(word) && !letters(word).some((l) => FREE.test(l))) return [word];
  const out: string[] = [];
  let free = false;
  for (const l of letters(word)) {
    const now = FREE.test(l), last = out[out.length - 1];
    if (last === undefined || ((now || free) && !CLOSES.test(l) && !OPENS.test(last))) out.push(l); else out[out.length - 1] += l;
    free = now;
  }
  return out;
}

export function wrap(text: string, width: number, measure: (text: string) => number): string[] {
  const lines: string[] = [];
  let line = "";
  const add = (word: string, space: string): void => {
    const next = line ? line + space + word : word;
    if (measure(next) <= width) { line = next; return; }
    if (line) lines.push(line);
    line = "";
    if (measure(word) <= width) { line = word; return; }
    for (const letter of letters(word)) {
      if (line && measure(line + letter) > width) { lines.push(line); line = ""; }
      line += letter;
    }
  };
  for (const word of text.split(/\s+/)) pieces(word).forEach((piece, i) => { if (piece) add(piece, i ? "" : " "); });
  if (line) lines.push(line);
  return lines;
}

/** Whether a text reads from right to left: its first letter with a direction decides. */
export const rightToLeft = (text: string): boolean => /^[^\p{L}]*[\p{Script=Arabic}\p{Script=Hebrew}\p{Script=Syriac}\p{Script=Thaana}]/u.test(text);
