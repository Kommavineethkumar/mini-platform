// What the marks inside a line mean: the one grammar the preview draws by (markdown.tsx) and the format bar writes by
// (format/parse.ts), so what the bar puts in is what the preview shows. No view and no host.
import { FORMULA } from "./rich/formula";
import { TAG_BODY, WIKI_LINK } from "./core";

const INLINE = [
  "(`+)([\\s\\S]*?)\\1", // 1 2: code span
  WIKI_LINK, // 3 4: [[title|shown]]
  "!?\\[([^\\]\\n]{0,1000})\\]\\(([^)\\s]+)\\)", // 5 6: [label](url), and ![label](url), a picture, shown as its link
  "\\*\\*([^*\\n]+)\\*\\*", // 7: bold
  "~~([^~\\n]+)~~", // 8: struck
  "\\*([^*\\s](?:[^*\\n]*[^*\\s])?)\\*", // 9: emphasis
  "(https?:\\/\\/[^\\s<>\\]]+)", // 10: bare link
  `(^|[^\\w&/#])#(${TAG_BODY})`, // 11 12: #tag
  "(?<![\\w_])__([^_\\n](?:[^\\n]*?[^_\\n])?)__(?!\\.?\\w)", // 13: bold, written with underscores (never part of a name: a_file_name and __init__.py stay)
  "(?<![\\w_])_([^_\\s](?:[^_\\n]*[^_\\s])?)_(?!\\.?\\w)", // 14: emphasis, the same way
  "\\[\\^([A-Za-z0-9_-]{1,60})\\](?!:)", // 15: a footnote's mark (facts/footnotes.ts)
  FORMULA, // 16: a formula, $x^2$
].join("|");
/** Used with `matchAll`, which works on a copy: its place in a text is never kept. */
export const INLINE_RE = new RegExp(INLINE, "gu");

const TAIL = /[.,;:!?'"]$/;
/** A bare address without the punctuation that ends its sentence, and without a closing `)` it never opened. */
export function trimBareLinkTail(url: string): string {
  let unpaired = 0;
  for (const c of url) {
    if (c === ")") unpaired++;
    if (c === "(") unpaired--;
  }
  let end = url.length;
  while (end > 0) {
    const c = url.charAt(end - 1);
    if (TAIL.test(c)) end--;
    else if (c === ")" && unpaired > 0) { end--; unpaired--; }
    else break;
  }
  return url.slice(0, end);
}
