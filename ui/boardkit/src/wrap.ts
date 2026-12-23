// Breaking words into lines. A line breaks at a space, and inside a word only when the word alone is too wide, which is also how a text
// in a script without spaces breaks.

const clusters = typeof Intl !== "undefined" && "Segmenter" in Intl ? new Intl.Segmenter(undefined, { granularity: "grapheme" }) : undefined;
/** The letters of a word as a reader sees them, so that a mark is never parted from its letter. */
const letters = (word: string): string[] => (clusters ? Array.from(clusters.segment(word), (s) => s.segment) : [...word]);

export function wrap(text: string, width: number, measure: (text: string) => number): string[] {
  const lines: string[] = [];
  let line = "";
  const add = (word: string): void => {
    const next = line ? `${line} ${word}` : word;
    if (measure(next) <= width) { line = next; return; }
    if (line) lines.push(line);
    line = "";
    if (measure(word) <= width) { line = word; return; }
    for (const letter of letters(word)) {
      if (line && measure(line + letter) > width) { lines.push(line); line = ""; }
      line += letter;
    }
  };
  for (const word of text.split(/\s+/)) if (word) add(word);
  if (line) lines.push(line);
  return lines;
}

/** Whether a text reads from right to left: its first letter with a direction decides. */
export const rightToLeft = (text: string): boolean => /^[^\p{L}]*[\p{Script=Arabic}\p{Script=Hebrew}\p{Script=Syriac}\p{Script=Thaana}]/u.test(text);
