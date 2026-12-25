// The code of a task (Labs, `labsTask`): what a place remembers of its lines, and finding them again in a file that changed. In the
// spirit of ../comments/anchor.ts, with one difference: no words are kept, only short hashes of the lines that say something.
//
// The rule behind every choice here: a mark on the wrong line is worse than no mark. Where the lines alone do not say it, the
// lines around them decide, and where those do not either, the answer is null.
import { telling } from "../comments/anchor";
import { lineHash } from "../sameLine";

/** Lines from 1, both ends in it. */
export interface Range { line: number; to: number }
/** What is remembered of a place's lines. Hashes only (../sameLine.ts `lineHash`), of lines with words in them. */
export interface Anchor extends Range {
  /** The first line that says something, and how many lines it is below the place's first. */
  first?: string;
  firstAt?: number;
  /** The last one, when it is another line, and how many lines it is above the place's last. */
  last?: string;
  lastAt?: number;
  /** The nearest ones around the place, nearest first. */
  above: string[];
  below: string[];
  /** The first line stood in the file only once. */
  alone?: true;
}
/** The hash of each line of a file; undefined for a line that says nothing by itself, such as a lone bracket. */
export type Marks = readonly (string | undefined)[];

export const NEAR = 3;
/** Lines looked through on each side for the ones that say something, and how many of those are compared. */
const REACH = 12, WINDOW = NEAR + 2;
/** How much of what was around the place must still be around it, where its own lines do not decide. */
const ENOUGH = 0.34;
/** Places looked at closely. */
const MAX_LOOKS = 500;

export const marksOf = (lines: readonly string[]): Marks => lines.map((l) => (telling(l) ? lineHash(l) : undefined));

function around(marks: Marks, i: number, dir: 1 | -1, want: number): string[] {
  const out: string[] = [];
  for (let k = 1; k <= REACH && out.length < want; k++) { const h = marks[i + dir * k]; if (h) out.push(h); }
  return out;
}

/** What to remember of lines `at`, which must be in the file. */
export function capture(marks: Marks, at: Range): Anchor {
  const a = at.line - 1, b = at.to - 1;
  let f = a, l = b;
  while (f <= b && !marks[f]) f++;
  while (l > f && !marks[l]) l--;
  const first = marks[f], last = l > f ? marks[l] : undefined;
  return {
    line: at.line, to: at.to, above: around(marks, a, -1, NEAR), below: around(marks, b, 1, NEAR),
    ...(first && f <= b ? { first, ...(f > a ? { firstAt: f - a } : {}), ...(marks.indexOf(first) === marks.lastIndexOf(first) ? { alone: true as const } : {}) } : {}),
    ...(last ? { last, ...(l < b ? { lastAt: b - l } : {}) } : {}),
  };
}

const agree = (want: readonly string[], has: readonly string[]): number => want.reduce((n, h, k) => n + (has.includes(h) ? NEAR - k : 0), 0);
const same = (a: readonly string[], b: readonly string[]): boolean => a.length > 0 && a.length === b.length && a.every((h, k) => h === b[k]);

/** Where the place is in a file with these lines, or null when that is not sure. */
export function find(marks: Marks, p: Anchor): Range | null {
  const height = p.to - p.line + 1, firstAt = p.firstAt ?? 0, lastAt = p.lastAt ?? 0, total = agree(p.above, p.above) + agree(p.below, p.below);
  if (!p.first) {
    // Only brackets and the like: nothing of its own to look for, so it is there only while nothing around it moved.
    const still = p.to <= marks.length && marks.slice(p.line - 1, p.to).every((h) => !h) && total > 0
      && (same(p.above, around(marks, p.line - 1, -1, NEAR)) || !p.above.length) && (same(p.below, around(marks, p.to - 1, 1, NEAR)) || !p.below.length);
    return still ? { line: p.line, to: p.to } : null;
  }
  const part = (r: Range): number => (total ? (agree(p.above, around(marks, r.line - 1, -1, WINDOW)) + agree(p.below, around(marks, r.to - 1, 1, WINDOW))) / total : 0);
  const fits = (r: Range): boolean => r.line >= 1 && r.to <= marks.length && r.line <= r.to;
  const gap = height - 1 - lastAt - firstAt, wanted = p.line - 1 + firstAt;
  let found: { r: Range; whole: boolean; part: number }[] = [];

  const starts = indexes(marks, p.first, wanted);
  for (const i of starts) {
    const line = i - firstAt + 1;
    if (!p.last) { const r = { line, to: line + height - 1 }; if (fits(r)) found.push({ r, whole: true, part: part(r) }); continue; }
    // Its last line may be further up or down now: the one with the most of what stood below, else the nearest to where it was.
    let best: { r: Range; down: number; off: number } | null = null;
    for (let k = i + 1; k <= i + gap * 2 + 20 && k < marks.length; k++) {
      if (marks[k] !== p.last) continue;
      const r = { line, to: k + lastAt + 1 }, off = Math.abs(k - i - gap);
      if (!fits(r)) continue;
      const down = agree(p.below, around(marks, r.to - 1, 1, WINDOW));
      if (!best || down > best.down || (down === best.down && off < best.off)) best = { r, down, off };
    }
    const r = best?.r ?? { line, to: Math.min(marks.length, line + height - 1) };
    if (fits(r)) found.push({ r, whole: !!best, part: part(r) });
  }
  const one = found.length === 1 ? found[0] : undefined;
  // Its first line stood here once and stands here once, and its last one is there too: that is it, wherever it went.
  if (one?.whole && p.alone) return one.r;
  // Its first line reads differently now: the last one and what is around say where it is.
  if (!found.length && p.last) for (const k of indexes(marks, p.last, wanted + gap)) {
    const to = k + lastAt + 1, r = { line: Math.max(1, to - height + 1), to };
    if (fits(r)) found.push({ r, whole: false, part: part(r) });
  }
  if (!total) { const at = found.find((f) => f.whole && f.r.line === p.line); return at?.r ?? null; }
  if (found.some((f) => f.whole)) found = found.filter((f) => f.whole);
  const most = Math.max(0, ...found.map((f) => f.part)), top = found.filter((f) => f.part > most - 1e-9);
  if (most < ENOUGH) return null;
  // Two places that look the same: only the one that did not move is sure.
  return (top.length === 1 ? top[0] : top.find((f) => f.r.line === p.line))?.r ?? null;
}

/** Where `hash` stands, at most MAX_LOOKS of them, those nearest to `near`. */
function indexes(marks: Marks, hash: string, near: number): number[] {
  const out: number[] = [];
  for (let i = marks.indexOf(hash); i >= 0; i = marks.indexOf(hash, i + 1)) out.push(i);
  return out.length <= MAX_LOOKS ? out : out.sort((a, b) => Math.abs(a - near) - Math.abs(b - near)).slice(0, MAX_LOOKS);
}
