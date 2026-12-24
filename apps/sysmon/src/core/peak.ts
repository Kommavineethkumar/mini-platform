// The highest reading in what a chart shows, and when it was, so a spike that has already passed can still be read. Pure.

export interface Peak { value: number; t: number }

/** The highest value, at its latest time; null until there are two readings to compare, or when nothing was used. */
export function peakOf(points: readonly { t: number; value: number }[]): Peak | null {
  if (points.length < 2) return null;
  let peak: Peak | null = null;
  for (const { t, value } of points) if (Number.isFinite(value) && value > 0 && (!peak || value >= peak.value)) peak = { value, t };
  return peak;
}
