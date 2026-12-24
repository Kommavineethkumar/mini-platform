// The planned dinners, for Schedule to show beside the person's events (`dates.items`, developer/dates-items.md). Pure.
import type { DateItem, DatesInput } from "@mini/sdk/dates";
import { between, daysFrom } from "./days";
import type { MealOut } from "./plan";

export const dinnerDates = (meals: readonly MealOut[]): DateItem[] => meals.map((m) => ({
  id: m.id, title: m.name, day: m.date, detail: m.servings ? `Dinner for ${m.servings}` : "Dinner",
  open: { view: "main", params: m.dish ? { dish: m.dish, ...(m.servings ? { servings: m.servings } : {}) } : { tab: "week" } },
}));

/** Every day of the range, for the months of dinners to read. */
export const everyDay = ({ from, to }: DatesInput): string[] => daysFrom(from, between(from, to) + 1);
