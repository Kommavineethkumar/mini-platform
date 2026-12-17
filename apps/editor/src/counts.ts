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
