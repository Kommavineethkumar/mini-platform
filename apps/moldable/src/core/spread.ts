// How a list of numbers is spread: how many fall in each range, as bars. Pure; `views.ts` draws it as the "Spread" view.
import { numbersSaid, scaleOf } from "./lineScale";

/** Fewer numbers than this are read faster as they are. */
export const SPREAD_FROM = 10;
/** With this few different numbers each has a bar of its own. */
const EACH_MAX = 10;
const RANGES = 8;

export interface Range { label: string; n: number; value: number[] }
export function spreadOf(numbers: readonly number[]): Range[] {
  const different = [...new Set(numbers)].sort((a, b) => a - b);
  if (different.length <= EACH_MAX) {
    const said = numbersSaid(different);
    return different.map((d, i) => { const value = numbers.filter((x) => x === d); return { label: said[i], n: value.length, value }; });
  }
  const { ticks } = scaleOf(numbers, RANGES);
  const said = numbersSaid(ticks);
  const ranges = ticks.slice(1).map((_, i): Range => ({ label: `${said[i]} to ${said[i + 1]}`, n: 0, value: [] }));
  for (const x of numbers) {
    // A number on an edge belongs to the range it begins; the last range keeps its own end.
    let i = ticks.findIndex((t) => t > x) - 1;
    if (i < 0) i = ranges.length - 1;
    ranges[i].value.push(x);
    ranges[i].n++;
  }
  // Empty ranges stay between others, where the gap says something, and go at the ends.
  const first = ranges.findIndex((r) => r.n > 0), last = ranges.length - 1 - [...ranges].reverse().findIndex((r) => r.n > 0);
  return ranges.slice(first, last + 1);
}

export const COUNTS_FROM = 5;
const COUNTS_MAX = 25;
/** How often each word comes in a list where words repeat, the most first. Null for a list whose words mostly differ. */
export function countsOf(words: readonly string[]): { label: string; n: number; value: string[] }[] | null {
  if (words.length < COUNTS_FROM) return null;
  const by = new Map<string, string[]>();
  for (const w of words) {
    const had = by.get(w);
    if (had) had.push(w); else if (by.size >= COUNTS_MAX) return null; else by.set(w, [w]);
  }
  if (by.size * 2 > words.length) return null;
  return [...by].map(([label, value]) => ({ label: label || "(empty)", n: value.length, value })).sort((a, b) => b.n - a.n || a.label.localeCompare(b.label));
}
