// A dish that is shared, for another number of people: only its lines are here, so they are read and changed again. Pure.
import type { DishOut } from "./answers";
import { hasUnread, readIngredient, scaleIngredient } from "./ingredient";

export function servedTo(dish: DishOut, servings: number): DishOut {
  if (servings === dish.servings) return dish;
  const by = servings / dish.servings, lines = dish.ingredients.map((was) => (was.heading ? { was } : { was, read: scaleIngredient(readIngredient(was.text), by) }));
  return {
    ...dish, servings, unscaled: lines.some((l) => l.read && hasUnread(l.read)),
    ingredients: lines.map(({ was, read: i }) => (i ? { ...was, text: i.text, amount: i.amount ?? null, unit: i.unit ?? null, item: i.item, note: i.note ?? null } : was)),
  };
}
