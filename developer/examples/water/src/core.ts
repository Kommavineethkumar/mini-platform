// Pure logic shared by the worker and the view. No imports: it is bundled into worker.js.

export const DEFAULT_GOAL_ML = 2000;

/** The kv key for a day, in UTC: `day:2026-11-07`. */
export const dayKey = (at: number): string => `day:${new Date(at).toISOString().slice(0, 10)}`;

/** The last `n` day keys, oldest first, ending with the day of `now`. */
export function lastDays(n: number, now: number): { key: string; label: string }[] {
  const names = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
  return Array.from({ length: n }, (_, i) => {
    const at = now - (n - 1 - i) * 86_400_000;
    return { key: dayKey(at), label: names[new Date(at).getUTCDay()]! };
  });
}

/** `goalMl` from the person's settings, falling back to the default when it is missing or not a positive number. */
export function goalOf(settings: Record<string, unknown> | undefined): number {
  const v = settings?.goalMl;
  return typeof v === "number" && Number.isFinite(v) && v > 0 ? Math.round(v) : DEFAULT_GOAL_ML;
}

export function requireMl(v: unknown): number {
  if (typeof v !== "number" || !Number.isInteger(v) || v < 1 || v > 5000) throw new Error('"ml" must be a whole number between 1 and 5000');
  return v;
}

/** Widget data (CONTRACT § 3.7): a metric with a delta against yesterday. */
export function todayWidget(todayMl: number, yesterdayMl: number, goalMl: number) {
  const left = Math.max(0, goalMl - todayMl);
  return {
    kind: "metric" as const,
    title: "Water today",
    value: todayMl,
    unit: "ml",
    delta: { value: todayMl - yesterdayMl, good: todayMl >= yesterdayMl },
    caption: left === 0 ? "Goal reached" : `${left} ml to go of ${goalMl} ml`,
    updatedAt: Date.now(),
  };
}

/** Widget data: a bar chart, one bar per day. */
export function weekWidget(days: { label: string; ml: number }[], goalMl: number) {
  const total = days.reduce((sum, d) => sum + d.ml, 0);
  return {
    kind: "chart" as const,
    title: "Water this week",
    subtitle: `${Math.round(total / days.length)} ml a day on average, goal ${goalMl} ml`,
    chart: "bar" as const,
    series: [{ name: "Water (ml)", points: days.map((d): [string, number] => [d.label, d.ml]) }],
    updatedAt: Date.now(),
  };
}
