// How this person's clock and week read, from where they are (@mini/types/region).
import { homeWeek } from "@mini/types/region";
import type { WeekStart } from "./model";

/** Whether this person's clock reads 1–12 with AM and PM. */
export function localeHour12(): boolean {
  try { return new Intl.DateTimeFormat(undefined, { hour: "numeric" }).resolvedOptions().hour12 ?? true; } catch { return true; }
}

/** Sunday where this person's week starts on Sunday, Monday everywhere else. */
export const localeWeekStart = (): WeekStart => (homeWeek().first === 7 ? 0 : 1);

/** Whether "5/3" is 5 March to this person. Where the year comes first the month follows it, so it is May 3 there. */
export const localeDayFirst = (): boolean => {
  const order = new Intl.DateTimeFormat(undefined, { day: "numeric", month: "numeric", year: "numeric" }).formatToParts(new Date(2026, 1, 3)).map((p) => p.type);
  return order.indexOf("day") < order.indexOf("month");
};
