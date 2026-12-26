// One line of Markdown taken apart: the quote marks before it, how far in it is, its list mark, its box, its heading's hashes,
// and its words. No imports: lists.ts, blocks.ts and the tests work on plain lines.

/** A line of the text. `code`: inside a code block, where nothing is a mark. */
export interface Row { text: string; code?: boolean }

export interface Parts {
  /** "> > ", as written. */
  quote: string;
  /** How many quotes deep. */
  deep: number;
  indent: string;
  /** Columns in, a tab going to the next fourth one. */
  col: number;
  /** "-", "*", "+", "12." or "12)"; "" for none. */
  mark: string;
  gap: string;
  /** "[ ] " as written, or "". */
  box: string;
  /** "## " as written, or "". */
  hashes: string;
  /** Where the words begin. */
  at: number;
  words: string;
}

const RULE = /^([-*_])(?:[ \t]*\1){2,}[ \t]*$/;

export const columns = (white: string): number => { let n = 0; for (const c of white) n += c === "\t" ? 4 - (n % 4) : 1; return n; };

export function read(row: Row): Parts {
  const { text } = row;
  const quote = row.code ? "" : /^(?: {0,3}> ?)*/.exec(text)?.[0] ?? "";
  let at = quote.length;
  const indent = /^[ \t]*/.exec(text.slice(at))?.[0] ?? "";
  at += indent.length;
  let mark = "", gap = "", box = "", hashes = "";
  if (!row.code) {
    const m = RULE.test(text.slice(at)) ? null : /^([-+*]|\d{1,9}[.)])([ \t]+|$)/.exec(text.slice(at));
    if (m) {
      mark = m[1] ?? ""; gap = m[2] ?? ""; at += m[0].length;
      box = /^\[[ xX]\](?:[ \t]+|$)/.exec(text.slice(at))?.[0] ?? "";
      at += box.length;
    }
    hashes = /^#{1,6}(?:[ \t]+|$)/.exec(text.slice(at))?.[0] ?? "";
    at += hashes.length;
  }
  return { quote, deep: quote.split(">").length - 1, indent, col: columns(indent), mark, gap, box, hashes, at, words: text.slice(at) };
}

export const isBlank = (p: Parts): boolean => !p.mark && !p.hashes && !p.words.trim();
export const isNumber = (mark: string): boolean => /^\d/.test(mark);
/** What tells one list from another beside it: the sign, or what stands after the number. */
export const kindOf = (mark: string): string => mark.slice(-1);
/** How far in the words of an item are, which is where what belongs to it starts. */
export const inside = (p: Parts): number => p.col + p.mark.length + (p.gap.length > 4 || !p.gap ? 1 : columns(p.gap));
