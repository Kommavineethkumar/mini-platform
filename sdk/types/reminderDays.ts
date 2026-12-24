// The days of the week a reminder comes on (`days` beside `daily`, 0 is Sunday), read and said the same way in the search bar, on the
// Reminders page, in its widget and on a paired phone. No days: every day.

const NAMES = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"] as const;
export const WEEKDAYS: readonly number[] = [1, 2, 3, 4, 5];
export const WEEKEND: readonly number[] = [0, 6];

/** Each day once, in order. Undefined for every day, for none, and for anything that is not a list of days. */
export function readDays(v: unknown): number[] | undefined {
  if (!Array.isArray(v) || !v.length || !v.every((d) => Number.isInteger(d) && d >= 0 && d <= 6)) return undefined;
  const days = [...new Set(v as number[])].sort((a, b) => a - b);
  return days.length === 7 ? undefined : days;
}

/** After "every": "day", "weekday", "Thursday", "Saturday and Sunday", "Mon, Wed and Fri". */
export function daysSaid(days: readonly number[] | undefined): string {
  const d = readDays(days);
  if (!d) return "day";
  if (d.join() === WEEKDAYS.join()) return "weekday";
  // A week begins on Monday when its days are listed, so a weekend stays together.
  const names = [...d].sort((a, b) => ((a + 6) % 7) - ((b + 6) % 7)).map((x) => (d.length > 2 ? NAMES[x]!.slice(0, 3) : NAMES[x]!));
  return names.length === 1 ? names[0]! : `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}`;
}
