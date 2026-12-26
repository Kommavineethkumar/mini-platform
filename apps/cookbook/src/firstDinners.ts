// The first week of dinners: which dishes are ticked to begin with, and the days they go on. Pure.
import { addDays, WEEK } from "./days";
import type { DishFields } from "./dish";
import { SAMPLES } from "./samples";

export type FirstDish = DishFields & { name: string };
export const PICKS: readonly FirstDish[] = SAMPLES;
const meatOrFish = /chicken|salmon|fish|beef|pork|lamb|bacon|ham|prawn/i;
/** Ticked before the person looks: a working week, without anything many people do not eat. */
export const TICKED: ReadonlySet<string> = new Set(PICKS.filter((p) => ![p.name, ...(p.ingredients ?? [])].some((t) => meatOrFish.test(t))).slice(0, 5).map((p) => p.name));

/** From this hour on it is late to shop for tonight, so the week begins tomorrow. */
const LATE = 17;
/** A day for each dish, one after the other, inside the seven days the week shows. */
export function dinnerDays(today: string, hour: number, count: number): string[] {
  const from = hour >= LATE && count < WEEK ? 1 : 0;
  return Array.from({ length: count }, (_, i) => addDays(today, from + (i % (WEEK - from))));
}
/** "35 min, soup, vegetarian" */
export const aboutPick = (p: FirstDish): string => [p.minutes ? `${p.minutes} min` : "", ...(p.tags ?? []).filter((t) => t !== "quick")].filter(Boolean).join(", ");
