// The time somebody already said in a recipe's name: "My finished to-dos, every Friday" starts the choice of a time on Fridays. It
// only fills the form in, where it is seen before anything is saved. Pure.
import type { ScheduleForm } from "./core";

const DAYS = ["sunday", "monday", "tuesday", "wednesday", "thursday", "friday", "saturday"];

export function saidSchedule(text: string, at: string): ScheduleForm | undefined {
  const t = text.toLowerCase();
  const days = DAYS.flatMap((d, i) => (new RegExp(`\\b${d}s?\\b`).test(t) ? [i] : []));
  if (days.length && (/\bevery\b|\beach\b|\bon\b/.test(t) || days.some((d) => t.includes(`${DAYS[d]}s`)))) return { kind: "days", at, days };
  if (/\b(?:every|each) (?:weekday|work ?day)|\bweekdays\b/.test(t)) return { kind: "weekdays", at };
  if (/\b(?:every|each) (?:day|morning|evening|night)\b|\bdaily\b/.test(t)) return { kind: "daily", at: /evening|night/.test(t) ? "18:00" : at };
  return undefined;
}
