/** Zero or missing progress means the engine has not given a usable estimate yet. */
export function loadPercent(fraction?: number): number | undefined {
  if (fraction === undefined || !Number.isFinite(fraction) || fraction <= 0) return undefined;
  return Math.max(1, Math.min(100, Math.round(fraction * 100)));
}
