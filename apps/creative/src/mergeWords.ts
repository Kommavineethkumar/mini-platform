// Two people writing in one text at the same time (a card's notes, cardDetails.ts). Each writes from the text as they had it; what both
// did is put together word by word, and where they changed the very same words both versions stay, because a word too many is easily
// taken out and one that is gone is not. Pure.

/** A text as words and the spaces between them; a line break is a piece of its own, so lines are matched with lines. */
const pieces = (s: string): string[] => s.match(/\n|[^\S\n]+|[^\s]+/gu) ?? [];

/** Above this many cells the middle that differs is taken as changed whole: slower than a person would wait for, on a slow phone. */
const CELLS = 4_000_000;

/** For each piece of `a`, the piece of `b` it is, in order; -1 when it is not in `b`. The start and the end they share are matched first. */
function matches(a: readonly string[], b: readonly string[]): Int32Array {
  const out = new Int32Array(a.length).fill(-1);
  let start = 0, endA = a.length, endB = b.length;
  while (start < endA && start < endB && a[start] === b[start]) { out[start] = start; start++; }
  while (endA > start && endB > start && a[endA - 1] === b[endB - 1]) { endA--; endB--; out[endA] = endB; }
  const n = endA - start, m = endB - start;
  if (n === 0 || m === 0 || n * m > CELLS) return out;
  const w = m + 1, len = new Uint16Array((n + 1) * w);
  for (let i = n - 1; i >= 0; i--) for (let j = m - 1; j >= 0; j--) {
    len[i * w + j] = a[start + i] === b[start + j] ? (len[(i + 1) * w + j + 1] as number) + 1 : Math.max(len[(i + 1) * w + j] as number, len[i * w + j + 1] as number);
  }
  for (let i = 0, j = 0; i < n && j < m;) {
    if (a[start + i] === b[start + j]) { out[start + i] = start + j; i++; j++; }
    else if ((len[(i + 1) * w + j] as number) >= (len[i * w + j + 1] as number)) i++;
    else j++;
  }
  return out;
}

/** Both versions of the same words. One that holds the other is enough. */
function both(base: string, mine: string, theirs: string): string {
  if (mine === theirs || mine === base || mine === "") return theirs;
  if (theirs === base || theirs === "") return mine;
  if (theirs.includes(mine.trim())) return theirs;
  if (mine.includes(theirs.trim())) return mine;
  const gap = /\s$/.test(theirs) || /^\s/.test(mine) ? "" : theirs.includes("\n") || mine.includes("\n") ? "\n" : " ";
  return `${theirs}${gap}${mine}`;
}

/** What `mine` and `theirs`, both written from `base`, say together. */
export function mergeWords(base: string, mine: string, theirs: string): string {
  if (mine === theirs || theirs === base) return mine;
  if (mine === base) return theirs;
  const b = pieces(base), m = pieces(mine), t = pieces(theirs), inMine = matches(b, m), inTheirs = matches(b, t);
  let out = "", i = 0, j = 0, k = 0;
  for (;;) {
    // The next words all three still have.
    let at = i;
    while (at < b.length && ((inMine[at] as number) < 0 || (inTheirs[at] as number) < 0)) at++;
    const toMine = at < b.length ? (inMine[at] as number) : m.length, toTheirs = at < b.length ? (inTheirs[at] as number) : t.length;
    out += both(b.slice(i, at).join(""), m.slice(j, toMine).join(""), t.slice(k, toTheirs).join(""));
    if (at >= b.length) return out;
    out += b[at] as string;
    i = at + 1; j = toMine + 1; k = toTheirs + 1;
  }
}

/** Where a caret at `caret` in `from` belongs once the text reads `to`: beside the words it stood beside. */
export function moveCaret(from: string, to: string, caret: number): number {
  if (from === to) return Math.min(caret, to.length);
  const a = pieces(from), b = pieces(to), at = matches(a, b), starts: number[] = [];
  let sum = 0;
  for (const p of b) { starts.push(sum); sum += p.length; }
  let pos = 0, best = 0;
  for (let i = 0; i < a.length && pos < caret; i++) {
    const p = a[i] as string, j = at[i] as number, inside = Math.min(p.length, caret - pos);
    // In a word that is there no more, the caret stays at the end of the one before it.
    if (j >= 0) best = (starts[j] as number) + inside;
    pos += p.length;
  }
  return Math.min(best, to.length);
}
