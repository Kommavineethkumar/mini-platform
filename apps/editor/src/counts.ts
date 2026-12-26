// What the status bar says about a selection: how many words and characters are selected.

export interface SelectionCount { words: number; chars: number }

/** Words are runs of letters, digits, `_`, `'` or `-` in any script; characters are counted as the person sees them (one emoji is one). */
export function countSelection(text: string): SelectionCount {
  const words = text.match(/[\p{L}\p{N}_'’-]+/gu)?.filter((w) => /[\p{L}\p{N}]/u.test(w)).length ?? 0;
  return { words, chars: [...text].length };
}

const plural = (n: number, one: string): string => `${n.toLocaleString()} ${one}${n === 1 ? "" : "s"}`;

/** "3 words, 18 characters selected"; with no words, only the characters. */
export function selectionLabel(c: SelectionCount): string {
  return c.words ? `${plural(c.words, "word")}, ${plural(c.chars, "character")} selected` : `${plural(c.chars, "character")} selected`;
}

/** "120 lines": how long the open file is. */
export function linesLabel(n: number): string {
  return plural(n, "line");
}

/** Longer than this (characters), a file's words are not counted: it would hold up the typing. */
export const WORDS_MAX = 1_000_000;
/** The words of a whole text, as someone reading it would count them: where a Markdown link or picture leads is not read. Undefined for a very long one. */
export function countWords(doc: { length: number; toString(): string }): number | undefined {
  return doc.length > WORDS_MAX ? undefined : countSelection(doc.toString().replace(/\]\([^()\s]*(?:\s+"[^"]*")?\)/g, "] ")).words;
}
/** "840 words": how long a file of prose is. */
export function wordsLabel(n: number): string {
  return plural(n, "word");
}
