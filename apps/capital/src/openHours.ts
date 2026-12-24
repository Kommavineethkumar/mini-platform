// Hours from earlier days that were planned and never closed. The 7-day patterns count closed hours only, so each one left
// open is a gap in them; here they can be answered in one press each. Pure.
import type { Row } from "./core";
import { addDays, toMinutes } from "./dayTime";

/** How far back Capital asks. Older than this nobody remembers, and it stays in History as it was. */
export const LEFT_OPEN_DAYS = 14;

/** Hours still planned from the last 14 days before `today`, the latest first: the ones a person remembers best. */
export function leftOpen(hours: readonly Row[], today: string): Row[] {
  const from = addDays(today, -LEFT_OPEN_DAYS);
  const when = (h: Row) => `${String(h.date)} ${toMinutes(h.startTime) === null ? "00:00" : String(h.startTime)}`;
  return hours
    .filter(h => h.status === "planned" && typeof h.date === "string" && h.date >= from && h.date < today)
    .sort((a, b) => when(b).localeCompare(when(a)));
}

/** "Yesterday", or "Tue, Dec 22". */
export function dayName(day: string, today: string): string {
  if (day === addDays(today, -1)) return "Yesterday";
  const [y = 0, m = 1, d = 1] = day.split("-").map(Number);
  return new Date(y, m - 1, d).toLocaleDateString([], { weekday: "short", month: "short", day: "numeric" });
}

/**
 * What closing an hour with one press saves: it went as intended, with the value the person ticked. What was not asked is
 * what the close-out form starts with (focus 3, medium energy, no interruptions); the output stays empty, so an hour closed
 * this way never counts as one with an output.
 */
export function closedAsPlanned(hour: Row, value: number) {
  const did = typeof hour.intention === "string" && hour.intention.trim() ? hour.intention.trim() : "Untitled";
  return { id: hour.id, actualActivity: did, output: "", score: value, focus: 3, energy: "Medium", interruptions: 0, notes: "", followUp: "" };
}
