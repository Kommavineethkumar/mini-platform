// "Plan these again": the dinners on screen, each on the same day of another week. The rules, without a page or a room.
import { addDays, between, rangeWords, weekName, WEEK } from "./days";
import type { Dinner, PlannedWeek } from "./dinners";
import { flat } from "./dish";

export interface Again { id: string; name: string; date: string; /** A dinner of that name is planned for that day already. */ there: boolean; /** What else is planned for that day. */ beside: string[] }

/** The first days of the weeks they can go to: this one and the three after it, apart from the one on screen. */
export function weeksFor(from: string, today: string): { from: string; name: string }[] {
  return [0, 1, 2, 3].map((n) => addDays(today, n * WEEK)).filter((f) => f !== from).map((f) => ({ from: f, name: weekName(f, today) || rangeWords(f, addDays(f, WEEK - 1), today) }));
}

export function againOn(week: Pick<PlannedWeek, "from" | "days">, dinners: readonly Dinner[], to: string): Again[] {
  const by = between(week.from, to);
  return week.days.flatMap((day) => {
    const date = addDays(day.date, by), planned = dinners.filter((d) => d.date === date).map((d) => d.name);
    return day.meals.map((m) => { const beside = planned.filter((n) => flat(n) !== flat(m.name)); return { id: m.id, name: m.name, date, there: beside.length < planned.length, beside }; });
  });
}
