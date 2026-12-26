// What is planned for which day: a dish for some people, or a line of the person's own ("Leftovers", "Eating out"). Pure.
import { type DishRow, LIMITS } from "./dish";
import { addDays, dayInWords, daysFrom, isDay, WEEK, weekday } from "./days";
import type { Shopping } from "./shopping";

export interface Meal {
  id: string; date: string; at: number;
  /** The dish and for how many. Without them it is a line of the person's own. */
  dish?: string; serves?: number;
  /** The line, or the dish's name when it was planned, for when the dish is gone. */
  name: string;
}
export const MEAL_NAME_MAX = 120;
export const DAY_MAX = 12;

export interface MealOut {
  id: string; date: string; name: string;
  /** The dish's id, or null for a line of the person's own and for a dish that was deleted. */
  dish: string | null; servings: number | null; minutes: number | null;
  /** Whether what it needs was put on the shopping list, and for how many. */
  shoppedFor: number | null;
}
export interface DayOut { date: string; weekday: string; when: string; meals: (MealOut & { /** "Has peanuts", when it names a food to leave out. */ notFor?: string })[] }

export function readMeals(v: unknown): Meal[] {
  const list = typeof v === "object" && v !== null && Array.isArray((v as { meals?: unknown }).meals) ? (v as { meals: unknown[] }).meals : [];
  return list.flatMap((m) => {
    const x = m as Partial<Meal> | null;
    if (!x || typeof x.id !== "string" || !isDay(x.date) || typeof x.name !== "string" || !x.name) return [];
    const serves = typeof x.serves === "number" && x.serves >= 1 && x.serves <= LIMITS.serves ? Math.round(x.serves) : undefined;
    return [{ id: x.id, date: x.date, at: typeof x.at === "number" ? x.at : 0, name: x.name, ...(typeof x.dish === "string" ? { dish: x.dish, serves: serves ?? 4 } : {}) }];
  });
}

export const inOrder = (meals: Iterable<Meal>): Meal[] => [...meals].sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : a.at - b.at));

export function mealOut(m: Meal, rows: ReadonlyMap<string, DishRow>, shopped: Shopping["meals"]): MealOut {
  const row = m.dish ? rows.get(m.dish) : undefined;
  return { id: m.id, date: m.date, name: row?.name ?? m.name, dish: row ? row.id : null, servings: m.serves ?? null, minutes: row?.minutes ?? null, shoppedFor: shopped[m.id]?.serves ?? null };
}

export function weekOut(from: string, meals: readonly Meal[], rows: ReadonlyMap<string, DishRow>, shopped: Shopping["meals"], today: string, count = WEEK): DayOut[] {
  const ordered = inOrder(meals);
  return daysFrom(from, count).map((date) => ({ date, weekday: weekday(date), when: dayInWords(date, today), meals: ordered.filter((m) => m.date === date).map((m) => mealOut(m, rows, shopped)) }));
}

export const lastDay = (from: string, count = WEEK): string => addDays(from, count - 1);
