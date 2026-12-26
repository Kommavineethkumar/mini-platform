// Geometry for the charts: scales, nice ticks, paths, the nearest point under a pointer. Pure; no imports.

/** A round number at or above `v` to end an axis on: 1, 2, 4, 6, 8 or 10 times a power of ten, so that its quarters are plain numbers too (5%, 10%, 15%, not 6.3%, 13%, 19%). Never below `floor`. */
export function niceMax(v: number, floor = 1): number {
  const x = Math.max(v, floor);
  const p = Math.pow(10, Math.floor(Math.log10(x)));
  for (const m of [1, 2, 4, 6, 8, 10]) if (m * p >= x) return m * p;
  return 10 * p;
}

/**
 * The same for bytes, which people read in steps of 1024: the axis ends on 1, 2, 4, 8 or 10 (times a power of ten) of the unit
 * it is written in, so its labels are round ("50 MB, 100 MB") and not what is left of a round number of bytes ("47.7 MB").
 */
export function niceBytes(v: number, floor = 1): number {
  const x = Math.max(v, floor);
  let unit = 1;
  while (x / unit > 1000) unit *= 1024;
  const n = x / unit, p = 10 ** Math.floor(Math.log10(n));
  return (([1, 2, 4, 8].find((m) => m * p >= n) ?? 10) * p) * unit;
}

/** `count + 1` evenly spaced ticks from 0 to `max`. */
export function ticks(max: number, count = 4): number[] {
  return Array.from({ length: count + 1 }, (_, i) => (max * i) / count);
}

export interface Box { w: number; h: number; left: number; right: number; top: number; bottom: number }
export const innerW = (b: Box) => Math.max(1, b.w - b.left - b.right);
export const innerH = (b: Box) => Math.max(1, b.h - b.top - b.bottom);

/** How far along the axis each sample stands, 0 to 1, by when it was taken: a minute nobody looked is as wide as any other. */
export function places(times: readonly number[]): number[] {
  const first = times[0] ?? 0, span = (times[times.length - 1] ?? 0) - first;
  return times.map((t, i) => (span > 0 ? (t - first) / span : times.length > 1 ? i / (times.length - 1) : 1));
}

/** x of point `i` of `n` (n >= 1), at its place in `at`; spread evenly without one. */
export const xAt = (b: Box, i: number, n: number, at?: readonly number[]) => b.left + (n <= 1 ? 1 : at?.[i] ?? i / (n - 1)) * innerW(b);
export const yAt = (b: Box, v: number, max: number) => b.top + innerH(b) - (Math.min(Math.max(v, 0), max) / (max || 1)) * innerH(b);

const f = (n: number) => (Math.round(n * 10) / 10).toString();

/** `M x y L x y …` for a series; null values break the line. */
export function linePath(b: Box, values: readonly (number | null)[], max: number, at?: readonly number[]): string {
  let d = "";
  let pen = false;
  values.forEach((v, i) => {
    if (v === null || !Number.isFinite(v)) { pen = false; return; }
    d += `${pen ? "L" : "M"}${f(xAt(b, i, values.length, at))} ${f(yAt(b, v, max))}`;
    pen = true;
  });
  return d;
}

/** A closed area under a series, down to the baseline. */
export function areaPath(b: Box, values: readonly number[], max: number, at?: readonly number[]): string {
  if (values.length < 2) return "";
  const base = f(b.top + innerH(b));
  const pts = values.map((v, i) => `L${f(xAt(b, i, values.length, at))} ${f(yAt(b, v, max))}`).join("");
  return `M${f(xAt(b, 0, values.length))} ${base}${pts}L${f(xAt(b, values.length - 1, values.length))} ${base}Z`;
}

/** The index of the point nearest to an x position (in the chart's own units). */
export function nearestIndex(b: Box, x: number, n: number, at?: readonly number[]): number {
  if (n <= 1) return 0;
  const t = (x - b.left) / innerW(b);
  if (at) {
    let best = 0;
    for (let i = 1; i < n; i++) if (Math.abs((at[i] ?? 0) - t) <= Math.abs((at[best] ?? 0) - t)) best = i;
    return best;
  }
  return Math.min(n - 1, Math.max(0, Math.round(t * (n - 1))));
}

/** The last `n` of a list, left-padded with nulls so a short history still ends at the right edge. */
export function lastN<T>(list: readonly T[], n: number): (T | null)[] {
  const tail = list.slice(-n);
  return [...Array<null>(Math.max(0, n - tail.length)).fill(null), ...tail];
}
