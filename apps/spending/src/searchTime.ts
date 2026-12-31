// The time a search keeps to. Months and years are whole ones, also while they run: an entry may be written down for a day to come. Pure.
import { addMonths, daysInMonth, isDay, monthOf } from "./days";

export const TIMES = [
  { id: "any", title: "Any time" }, { id: "month", title: "This month" }, { id: "last-month", title: "Last month" }, { id: "year", title: "This year" }, { id: "last-year", title: "Last year" }, { id: "days", title: "Choose days" },
] as const;
export type TimeId = (typeof TIMES)[number]["id"];

const months = (from: string, to = from): { from: string; to: string } => ({ from: `${from}-01`, to: `${to}-${daysInMonth(to)}` });

/** The first and the last day of it, either left out where it is open, or the sentence that says what is wrong. `days`: what the person chose, "" for a side they left open. */
export function daysOf(id: TimeId, today: string, days: { from: string; to: string }): { from?: string; to?: string } | string {
  const now = monthOf(today), year = Number(now.slice(0, 4));
  if (id === "month") return months(now);
  if (id === "last-month") return months(addMonths(now, -1));
  if (id === "year") return months(`${year}-01`, `${year}-12`);
  if (id === "last-year") return months(`${year - 1}-01`, `${year - 1}-12`);
  if (id === "any") return {};
  const from = isDay(days.from) ? days.from : undefined, to = isDay(days.to) ? days.to : undefined;
  if (from && to && to < from) return "The last day is before the first. Choose a later one.";
  return { ...(from ? { from } : {}), ...(to ? { to } : {}) };
}
