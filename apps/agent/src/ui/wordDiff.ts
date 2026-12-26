// Changed words inside a changed line (affectUI's inline diff idea, taken as polish for the Agent's diffs). A unified diff
// says which lines changed; a one-word fix still paints the whole old line red and the whole new line green. Here each run
// of removed lines followed by a run of added lines is paired line by line, and within each pair the words both lines share
// are found (longest common subsequence over words, spaces and marks). What is left over is marked, so the eye goes
// straight to what changed. Pairs that share too little are left alone: they are a rewrite, and the whole-line colour
// already says that. Nothing here changes the rows' text, only how it is split for drawing.
import type { DiffRow } from "./DiffView";

/** A piece of a line, and whether it is what changed. */
export interface WordPart { text: string; changed: boolean }

/** At least this share of a pair's characters must be shared for its words to be marked. */
export const WORD_SHARED_MIN = 0.4;
/** Lines with more tokens than this are left as whole lines (the table is quadratic). */
export const WORD_TOKENS_MAX = 400;

const TOKEN = /\s+|[\p{L}\p{N}_]+|[^\s\p{L}\p{N}_]/gu;

/** A line cut into words, runs of space, and single marks. Joined back they are the line. */
export function wordTokens(line: string): string[] {
  return line.match(TOKEN) ?? [];
}

/** For each token of a and of b, whether it is outside the longest common subsequence of the two. */
function unshared(a: readonly string[], b: readonly string[]): [boolean[], boolean[]] {
  const n = a.length;
  const m = b.length;
  const w = m + 1;
  const t = new Uint16Array((n + 1) * w);
  for (let i = n - 1; i >= 0; i--)
    for (let j = m - 1; j >= 0; j--)
      t[i * w + j] = a[i] === b[j] ? t[(i + 1) * w + j + 1] + 1 : Math.max(t[(i + 1) * w + j], t[i * w + j + 1]);
  const ca = a.map(() => true);
  const cb = b.map(() => true);
  let i = 0;
  let j = 0;
  while (i < n && j < m) {
    if (a[i] === b[j]) { ca[i] = false; cb[j] = false; i++; j++; }
    else if (t[(i + 1) * w + j] >= t[i * w + j + 1]) i++;
    else j++;
  }
  return [ca, cb];
}

/** Neighbouring tokens with the same mark merged; a lone space between two changed words is marked too, so a changed
 *  phrase reads as one highlight, not a row of chips. */
function parts(tokens: readonly string[], changed: boolean[]): WordPart[] {
  const c = changed.slice();
  for (let k = 1; k < tokens.length - 1; k++) if (!c[k] && /^\s+$/.test(tokens[k]) && c[k - 1] && c[k + 1]) c[k] = true;
  const out: WordPart[] = [];
  tokens.forEach((text, k) => {
    const last = out[out.length - 1];
    if (last && last.changed === c[k]) last.text += text;
    else out.push({ text, changed: c[k] });
  });
  return out;
}

/** The two lines' parts, or null when they share too little (or are too long) for word marks to help. */
export function wordPair(before: string, after: string): [WordPart[], WordPart[]] | null {
  if (before === after) return null;
  const a = wordTokens(before);
  const b = wordTokens(after);
  if (!a.length || !b.length || a.length > WORD_TOKENS_MAX || b.length > WORD_TOKENS_MAX) return null;
  const [ca, cb] = unshared(a, b);
  const sharedChars = a.reduce((s, tok, k) => (ca[k] || /^\s+$/.test(tok) ? s : s + tok.length), 0);
  const visible = (line: string) => line.replace(/\s+/g, "").length;
  if (sharedChars / Math.max(1, Math.max(visible(before), visible(after))) < WORD_SHARED_MIN) return null;
  return [parts(a, ca), parts(b, cb)];
}

/**
 * Word parts for the rows that have them, by row index. A run of removed rows directly followed by a run of added rows
 * is paired in order (the first removed with the first added, and so on); rows past the shorter run stay whole.
 */
export function wordMarks(rows: readonly DiffRow[]): Map<number, WordPart[]> {
  const marks = new Map<number, WordPart[]>();
  let i = 0;
  while (i < rows.length) {
    if (rows[i].kind !== "del") { i++; continue; }
    const delStart = i;
    while (i < rows.length && rows[i].kind === "del") i++;
    const addStart = i;
    while (i < rows.length && rows[i].kind === "add") i++;
    const pairs = Math.min(addStart - delStart, i - addStart);
    for (let k = 0; k < pairs; k++) {
      const pair = wordPair(rows[delStart + k].text, rows[addStart + k].text);
      if (!pair) continue;
      marks.set(delStart + k, pair[0]);
      marks.set(addStart + k, pair[1]);
    }
  }
  return marks;
}
