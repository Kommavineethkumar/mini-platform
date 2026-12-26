// A search that finds nothing because a word is spelled another way: the words in the person's notes that are closest to it, so
// the note is one press away. Worked out here, from the notes the list already holds; nothing is sent or kept.

import { unquoted } from "../accents";

/** How much of a note is read, and of all of them: a very large library stays quick. */
const NOTE_CHARS = 20_000, ALL_CHARS = 2_000_000;
const WORD = /[\p{L}\p{N}]+/gu;
/** Offered at most. */
export const NEAR_MOST = 3;

/** How many letters may differ: none in a short word, where another word is only ever a letter away. */
const slack = (length: number): number => (length < 4 ? 0 : length < 8 ? 1 : 2);

/** Letters added, left out, changed or swapped with their neighbour to get from one word to the other; past `most` it stops counting. */
export function lettersApart(a: string, b: string, most: number): number {
  if (Math.abs(a.length - b.length) > most) return most + 1;
  let above: number[] = [], row = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) {
    const next = [i];
    for (let j = 1; j <= b.length; j++) {
      const same = a[i - 1] === b[j - 1] ? 0 : 1;
      let d = Math.min((row[j] ?? 0) + 1, (next[j - 1] ?? 0) + 1, (row[j - 1] ?? 0) + same);
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) d = Math.min(d, (above[j - 2] ?? 0) + 1);
      next.push(d);
    }
    if (Math.min(...next) > most) return most + 1;
    above = row;
    row = next;
  }
  return row[b.length] ?? most + 1;
}

/** `query` with the words nobody wrote put as they are written in `texts`, the closest first. Each one finds a note. */
export function nearQueries(query: string, texts: readonly string[]): string[] {
  const asked = unquoted(query).toLowerCase().split(/\s+/).filter(Boolean), phrase = asked.length > 1 && /["“”]/.test(query);
  if (!asked.some((w) => slack(w.length) > 0)) return [];
  const bodies: string[] = [];
  const written = new Map<string, number>();
  for (let i = 0, read = 0; i < texts.length && read < ALL_CHARS; i++) {
    const body = (texts[i] ?? "").slice(0, NOTE_CHARS).toLowerCase();
    read += body.length;
    bodies.push(body);
    for (const w of new Set(body.match(WORD))) if (w.length > 2) written.set(w, (written.get(w) ?? 0) + 1);
  }
  const choices = asked.map((word) => {
    if (bodies.some((b) => b.includes(word))) return [word];
    const most = slack(word.length);
    if (most === 0) return [];
    const close: { w: string; d: number; n: number }[] = [];
    for (const [w, n] of written) {
      // A search is often only the start of a word: "lentl" is as near to "lentils" as to "lentil".
      let d = lettersApart(word, w, most);
      for (let cut = word.length - 1; d > 0 && cut <= word.length + 1 && cut < w.length; cut++) d = Math.min(d, lettersApart(word, w.slice(0, cut), most) + 0.5);
      if (d <= most + 0.5) close.push({ w, d, n });
    }
    return close.sort((a, b) => a.d - b.d || Number(b.w[0] === word[0]) - Number(a.w[0] === word[0]) || b.n - a.n || (a.w < b.w ? -1 : 1)).map((c) => c.w);
  });
  // With one word there may be several to choose from; with more, only one word at a time takes its next best.
  const tries = new Set<string>([choices.map((c) => c[0] ?? "").join(" ")]);
  choices.forEach((c, i) => { for (const w of c.slice(1, NEAR_MOST + 2)) tries.add(choices.map((x, j) => (i === j ? w : x[0] ?? "")).join(" ")); });
  if (choices.some((c) => c.length === 0)) return [];
  const out: string[] = [];
  for (const t of tries) {
    // "lentils" is already found by "lentil". Words looked for as they stand together may stand apart: that is offered.
    if (out.length === NEAR_MOST || (!phrase && t === asked.join(" ")) || out.some((o) => t.includes(o))) continue;
    if (bodies.some((b) => t.split(" ").every((w) => b.includes(w)))) out.push(t);
  }
  return out;
}
