// Which rows a sheet has now, as stretches of the numbers its rows keep (types.ts, RowRun): taking out a row of 200,000 makes two
// stretches of one, which is what is kept for every step that can be taken back. Pure.

import type { RowRun } from "../types";

export const countRows = (runs: readonly RowRun[]): number => runs.reduce((n, [, count]) => n + count, 0);

/** One number for each row, from the top. */
export function rowsIn(runs: readonly RowRun[]): Int32Array {
  const out = new Int32Array(countRows(runs));
  let at = 0;
  for (const [first, count] of runs) for (let i = 0; i < count; i++) out[at++] = first + i;
  return out;
}

/** Numbers put together again into as few stretches as there can be. */
export function runsOf(rows: Iterable<number>): RowRun[] {
  const out: [number, number][] = [];
  for (const row of rows) { const last = out[out.length - 1]; if (last && last[0] + last[1] === row) last[1]++; else out.push([row, 1]); }
  return out;
}

/** Whether a row is in one of the stretches. Thousands of single rows taken out leave thousands of them, so it does not go through all. */
export function within(runs: readonly RowRun[]): (row: number) => boolean {
  const list = [...runs].sort((a, b) => a[0] - b[0]);
  return (row) => {
    let lo = 0, hi = list.length;
    while (lo < hi) { const mid = (lo + hi) >> 1; if (list[mid][0] <= row) lo = mid + 1; else hi = mid; }
    const run = list[lo - 1];
    return !!run && row < run[0] + run[1];
  };
}

/** The rows of the file, 0 to `all`, that are in none of the stretches. */
export function without(runs: readonly RowRun[], all: number): RowRun[] {
  const out: RowRun[] = [];
  let next = 0;
  for (const [first, count] of runs) {
    if (first >= all) continue;
    if (first > next) out.push([next, first - next]);
    next = Math.max(next, Math.min(all, first + count));
  }
  if (next < all) out.push([next, all - next]);
  return out;
}

/** The stretches with these rows, by their place from the top, taken out. */
export function cut(runs: readonly RowRun[], places: Iterable<number>): RowRun[] {
  const gone = [...new Set(places)].sort((a, b) => a - b), out: RowRun[] = [];
  let at = 0, next = 0;
  for (const [first, count] of runs) {
    let from = first;
    while (next < gone.length && gone[next] < at + count) { const row = first + gone[next++] - at; if (row > from) out.push([from, row - from]); from = row + 1; }
    if (from < first + count) out.push([from, first + count - from]);
    at += count;
  }
  return out;
}

/** The stretches with a row put in, so that it is the one at `place` from the top. */
export function put(runs: readonly RowRun[], place: number, row: number): RowRun[] {
  const out: RowRun[] = [];
  let at = 0, done = false;
  const add = (first: number, count: number): void => { const last = out[out.length - 1]; if (count < 1) return; if (last && last[0] + last[1] === first) out[out.length - 1] = [last[0], last[1] + count]; else out.push([first, count]); };
  for (const [first, count] of runs) {
    if (!done && place < at + count) { const before = place - at; add(first, before); add(row, 1); add(first + before, count - before); done = true; } else add(first, count);
    at += count;
  }
  if (!done) add(row, 1);
  return out;
}
