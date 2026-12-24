import { categoryLabel } from "./core";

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

/** The calendar date `n` days from `date` (YYYY-MM-DD, UTC). */
function shiftDate(date: string, n: number): string {
  const d = new Date(`${date}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

/** Closed hours in the 7 days just before `firstDay` (the oldest day of this week's window), for "vs last week". */
export function lastWeekCount(hours: readonly Record<string, unknown>[], firstDay: string): number {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(firstDay) || !Number.isFinite(new Date(`${firstDay}T00:00:00Z`).getTime())) return 0;
  const from = shiftDate(firstDay, -7), to = shiftDate(firstDay, -1);
  return hours.filter((h) => h.status === "completed" && typeof h.date === "string" && h.date >= from && h.date <= to).length;
}

/** This week against last in words for the closed-hours tile: "+3 vs last week", "−2 vs last week" or "Same as last week". */
export function vsLastWeekLabel(now: number, prev: number): string {
  const d = now - prev;
  if (d === 0) return "Same as last week";
  return `${d > 0 ? "+" : "\u2212"}${Math.abs(d)} vs last week`;
}

export type DayPart = "Morning" | "Afternoon" | "Evening";

/** The part of day with the most closed hours, or null when none has any. Ties go to the earlier part. */
export function bestTimeOfDay(bands: { morning: number; afternoon: number; evening: number }): DayPart | null {
  const parts: [DayPart, number][] = [["Morning", bands.morning], ["Afternoon", bands.afternoon], ["Evening", bands.evening]];
  let best: [DayPart, number] | null = null;
  for (const p of parts) if (p[1] > 0 && (!best || p[1] > best[1])) best = p;
  return best ? best[0] : null;
}

/** The week as plain text for the clipboard: closed hours, the vs-last-week line when known, top categories, streak. */
export function weekSummaryText(w: { count: number; prev: number | null; shares: readonly CategoryShare[]; streak: number; seen: number }): string {
  const lines = [`Last 7 days`, `Finished hours this week: ${w.count}`];
  if (w.prev !== null) lines.push(vsLastWeekLabel(w.count, w.prev));
  const top = w.shares.filter((s) => s.hours > 0).slice(0, 3);
  if (top.length) lines.push(`Top categories: ${top.map((s) => `${categoryLabel(s.name)} ${s.hours} h`).join(", ")}`);
  if (w.streak > 0) lines.push(`Streak: ${streakLabel(w.streak, w.seen)}`);
  return lines.join("\n");
}
