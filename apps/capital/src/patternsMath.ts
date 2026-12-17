/** Small sums for the 7-day patterns view: the streak and each category's share. */

export type DayHours = { date: string; hours: number };

/**
 * Days in a row with at least one closed hour, ending today. The last entry of `days` is today; a today with
 * nothing closed yet does not break the streak, which then ends yesterday. Days must be oldest first.
 */
export function streakDays(days: readonly DayHours[]): number {
  let end = days.length - 1;
  if (end >= 0 && days[end].hours <= 0) end--;
  let n = 0;
  for (let i = end; i >= 0 && days[i].hours > 0; i--) n++;
  return n;
}

/** The streak in words for its tile: "1 day", "4 days", or "7+ days" when it reaches past the week we can see. */
export function streakLabel(n: number, seen: number): string {
  const more = seen > 0 && n >= seen ? "+" : "";
  return `${n}${more} ${n === 1 && !more ? "day" : "days"}`;
}

export type CategoryShare = { name: string; hours: number; share: number };

/** Categories with their hours and whole-percent share of the week, most hours first (ties keep their order). */
export function categoryShares(counts: Record<string, number>): CategoryShare[] {
  const rows = Object.entries(counts).map(([name, hours]) => ({ name, hours: Math.max(0, hours) }));
  const total = rows.reduce((s, r) => s + r.hours, 0);
  return rows
    .map((r) => ({ ...r, share: total ? Math.round((r.hours / total) * 100) : 0 }))
    .sort((a, b) => b.hours - a.hours);
}
