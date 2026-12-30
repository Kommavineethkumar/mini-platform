// See what you changed (Labs, `labsChanges`): which lines of a file differ from how it was when it was opened, as parts a
// mark can stand for, and what putting one back does to the lines. Lines in, lines out: no view, nothing stored.
import { diffLines, held } from "../diff";

export type ChangeKind = "added" | "changed" | "removed";
/**
 * One part that differs. Lines count from 1. `was`..`wasTo`: its lines at the start; `now`..`nowTo`: its lines here. A side
 * with no lines ends one before it begins, so for removed lines `now - 1` is the line they stood after (0: at the very top).
 */
export interface Change { kind: ChangeKind; was: number; wasTo: number; now: number; nowTo: number }

/** Lines compared pair by pair at most this many times in one go; what is left over is one part, changed as a whole. */
const MAX_PAIRS = 1_500_000;

/**
 * The parts of `b` that differ from `a`. Lines that are in both exactly once hold the two together first, so two edits far
 * apart in a very long file stay two small parts, and only what lies between such lines is compared pair by pair.
 */
export function changesBetween(a: readonly string[], b: readonly string[]): Change[] {
  const out: Change[] = [];
  let i = 0, j = 0, left = MAX_PAIRS;
  /** Lines up to `x` and `y` differ, and then the two agree for `same` lines. */
  const meet = (x: number, y: number, same: number) => {
    const last = out[out.length - 1];
    if (x > i || y > j) {
      if (last && last.wasTo === i && last.nowTo === j) { last.wasTo = x; last.nowTo = y; last.kind = kindOf(last); }
      else {
        const c: Change = { kind: "changed", was: i + 1, wasTo: x, now: j + 1, nowTo: y };
        out.push({ ...c, kind: kindOf(c) });
      }
    }
    i = x + same; j = y + same;
  };
  const between = (x1: number, y1: number) => {
    // The two sides from (i, j) up to (x1, y1), which match no further than this.
    while (i < x1 && j < y1 && a[i] === b[j]) meet(i, j, 1);
    let tail = 0;
    while (x1 - tail > i && y1 - tail > j && a[x1 - tail - 1] === b[y1 - tail - 1]) tail++;
    const n = x1 - tail - i, m = y1 - tail - j;
    if (n > 0 && m > 0 && n * m <= left) {
      left -= n * m;
      const x0 = i, y0 = j;
      for (const r of diffLines(a.slice(i, i + n).join("\n"), b.slice(j, j + m).join("\n"))) if (r.kind === "ctx" && r.a && r.b) meet(x0 + r.a - 1, y0 + r.b - 1, 1);
    }
    meet(x1 - tail, y1 - tail, tail);
  };

  let head = 0;
  while (head < a.length && head < b.length && a[head] === b[head]) head++;
  if (head === a.length && head === b.length) return out;
  let tail = 0;
  while (tail < a.length - head && tail < b.length - head && a[a.length - 1 - tail] === b[b.length - 1 - tail]) tail++;
  i = head; j = head;
  for (const [x, y] of held(a, b, head, a.length - tail, b.length - tail)) { between(x, y); meet(x, y, 1); }
  between(a.length - tail, b.length - tail);
  return out;
}

const kindOf = (c: Pick<Change, "was" | "wasTo" | "now" | "nowTo">): ChangeKind => (c.wasTo < c.was ? "added" : c.nowTo < c.now ? "removed" : "changed");

const some = (n: number): string => `${n} ${n === 1 ? "line" : "lines"}`;
const span = (from: number, to: number): string => (from === to ? `Line ${from}` : `Lines ${from}–${to}`);
/** What the card is headed by, and what a mark is called. */
export function changeTitle(c: Change): string {
  if (c.kind === "removed") return `${some(c.wasTo - c.was + 1)} removed ${c.now > 1 ? `after line ${c.now - 1}` : "at the top"}`;
  return `${span(c.now, c.nowTo)} ${c.kind}`;
}
export const countLabel = (n: number): string => `${n} ${n === 1 ? "change" : "changes"}`;

/** The change after (or before) a place in the file, going round at the end. `list` in order, each from `from` to `to`. */
export function stepTo(list: readonly { from: number; to: number }[], at: number, dir: 1 | -1): number {
  if (!list.length) return -1;
  if (dir > 0) { return Math.max(0, list.findIndex((c) => c.from > at)); }
  for (let k = list.length - 1; k >= 0; k--) if ((list[k]?.to ?? 0) < at) return k;
  return list.length - 1;
}
