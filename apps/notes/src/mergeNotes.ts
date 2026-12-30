// Two people's edits of one shared note, laid together. The text both started from says what each of them changed: changes
// in different places are all kept, a line both changed is laid together word by word, and only when both changed the same
// words (or one took out what the other changed) is there no answer, and the person chooses (ConflictBanner.tsx).
//
// Lines two people add in the same place are both kept, the one the note already holds first. Nothing either of them typed
// is ever left out of an answer. Pure, over the line and word changes Baton already finds (baton.ts).
import { diffHunks, lineHunks, linesOf, mergeLines, wordsOf, type Hunk } from "./baton";

const same = (a: readonly string[], b: readonly string[]): boolean => a.length === b.length && a.every((l, i) => l === b[i]);
const blank = (lines: readonly string[]): boolean => lines.every((l) => !l.trim());

/** The base lines `[start, end)` as one side has them, given the side's changes there. */
function sideOf(base: readonly string[], start: number, end: number, hunks: readonly Hunk[]): string[] {
  const out: string[] = [];
  let at = start;
  for (const h of hunks) { out.push(...base.slice(at, h.start), ...h.lines); at = h.end; }
  return [...out, ...base.slice(at, end)];
}

/** Lines both added in one place: theirs, then mine. Empty lines alone count once. */
const bothAdded = (mine: readonly string[], theirs: readonly string[]): string[] =>
  blank(mine) && blank(theirs) ? [...(mine.length > theirs.length ? mine : theirs)] : [...theirs, ...mine];

/** The text with plain line ends, as a text box gives back whatever it was handed. */
const plain = (text: string): string => (text.includes("\r") ? text.replace(/\r\n?/g, "\n") : text);

/** `base` with what `mine` and `theirs` each changed in it, or null when both changed the same words. */
export function mergeNotes(base: string, mine: string, theirs: string): string | null {
  if (mine === theirs || theirs === base) return mine;
  if (mine === base) return theirs;
  // Typing gives a note that came with Windows line ends plain ones, on every line: that is no change of the words.
  if (base.includes("\r") || mine.includes("\r") || theirs.includes("\r")) {
    const was = plain(base), m = plain(mine), t = plain(theirs);
    return m === was ? theirs : t === was || t === m ? mine : mergeNotes(was, m, t);
  }
  // Two whole notes written into an empty one: which is the title is the person's call.
  if (!base.trim()) return null;
  const was = linesOf(base), a = lineHunks(base, mine), b = lineHunks(base, theirs);
  const out: string[] = [];
  let at = 0, i = 0, j = 0;
  /** Whether `h` shares lines with `[start, end)`, or goes inside it. Added lines at the edge of a change are beside it. */
  const meets = (h: Hunk, start: number, end: number) =>
    start === end ? h.start === start && h.end === end : h.start === h.end ? start < h.start && h.start < end : h.start < end;
  const before = (x: Hunk | undefined, y: Hunk | undefined) => !!x && (!y || x.start < y.start || (x.start === y.start && x.end <= y.end));
  while (i < a.length || j < b.length) {
    const first = before(a[i], b[j]) ? a[i] : b[j];
    if (!first) break;
    const start = first.start, i0 = i, j0 = j;
    let end = first.end;
    for (let grew = true; grew;) {
      grew = false;
      const x = a[i], y = b[j];
      if (x && (x === first || meets(x, start, end))) { end = Math.max(end, x.end); i++; grew = true; }
      if (y && (y === first || meets(y, start, end))) { end = Math.max(end, y.end); j++; grew = true; }
    }
    out.push(...was.slice(at, start));
    at = end;
    const m = sideOf(was, start, end, a.slice(i0, i)), t = sideOf(was, start, end, b.slice(j0, j));
    if (i === i0) { out.push(...t); continue; }
    if (j === j0 || same(m, t)) { out.push(...m); continue; }
    const there = was.slice(start, end);
    const both = blank(there) ? bothAdded(m, t) : mergeLines(there, m, t);
    if (!both) return null;
    out.push(...both);
  }
  return [...out, ...was.slice(at)].join("\n");
}

const runIn = (lines: readonly string[], run: readonly string[]): boolean =>
  run.length > 0 && lines.some((_, i) => i + run.length <= lines.length && run.every((l, k) => lines[i + k] === l));

/** Whether `theirs` has every change that made `text` out of `base` in it, with others or without. */
export function holds(base: string, text: string, theirs: string): boolean {
  const from = plain(base), was = linesOf(from), there = lineHunks(from, plain(theirs));
  return lineHunks(from, plain(text)).every((h) => there.some((t) => {
    if (t.start > h.start || h.end > t.end) return false;
    if (t.start !== h.start || t.end !== h.end) return runIn(t.lines, h.lines);
    if (same(t.lines, h.lines) || (h.start === h.end && runIn(t.lines, h.lines))) return true;
    const both = mergeLines(was.slice(h.start, h.end), h.lines, t.lines);
    return !!both && same(both, t.lines);
  }));
}

/**
 * Where a place moves when `hunks` turn one run of pieces into another. `sizes`: how long each piece is. `stay`: a place
 * right where something was added stays in front of it.
 */
function moved(at: number, hunks: readonly Hunk[], sizes: readonly number[], size: (piece: string) => number, stay = false): { at: number; inside?: { hunk: Hunk; by: number; start: number } } {
  let from = 0, piece = 0, to = at;
  for (const h of hunks) {
    while (piece < h.start) from += sizes[piece++] ?? 0;
    const start = from;
    while (piece < h.end) from += sizes[piece++] ?? 0;
    if (start > at || (start === at && (stay || h.start !== h.end))) break;
    if (from > at) return { at: to, inside: { hunk: h, by: to - at, start } };
    to += h.lines.reduce((n, l) => n + size(l), 0) - (from - start);
  }
  return { at: to };
}

/**
 * Follows places in `from` into `now`, the same note with someone else's edits: a place keeps the words around it, so
 * a caret stays where the person is typing. In words that were changed it stays as near as it can.
 */
export function carrier(from: string, now: string): (at: number) => number {
  // Places in a text box, where every line end is one character, stay places in the box.
  const to = from.includes("\r") ? now : plain(now);
  if (from === to) return (at) => at;
  const lines = linesOf(from), hunks = lineHunks(from, to);
  const lineSize = (l: string) => l.length + 1;
  const sizes = lines.map(lineSize);
  return (at) => {
    const line = moved(at, hunks, sizes, lineSize);
    if (!line.inside) return Math.min(line.at, to.length);
    const { hunk, by, start } = line.inside;
    const words = wordsOf(lines.slice(hunk.start, hunk.end).join("\n")), next = wordsOf(hunk.lines.join("\n"));
    const word = moved(at - start, diffHunks(words, next), words.map((w) => w.length), (w) => w.length, true);
    const put = word.inside
      ? word.inside.start + word.inside.by + Math.min(at - start - word.inside.start, word.inside.hunk.lines.join("").length)
      : word.at;
    return Math.min(start + by + put, to.length);
  };
}
