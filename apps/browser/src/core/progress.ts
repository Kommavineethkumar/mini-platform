// Page loading progress. The native view only says "loading" and "loaded", so the bar trickles toward 90 % the
// way every browser's does and jumps to 100 % when the page finishes.

/** Fraction 0..0.9 after `elapsedMs` of loading. Fast at first, then slower; never reaches 1 on its own. */
export function trickle(elapsedMs: number): number {
  if (elapsedMs <= 0) return 0.06;
  return Math.min(0.9, 0.06 + 0.84 * (1 - Math.exp(-elapsedMs / 2600)));
}
