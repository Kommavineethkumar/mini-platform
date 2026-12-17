import type { Recipe } from "../core";

/** How long a recipe someone added counts as new: a week. */
export const NEW_FOR_MS = 7 * 24 * 60 * 60 * 1000;

/** A recipe of the person's own, made in the last week. Built-in recipes are never "new". */
export function isNewRecipe(r: Pick<Recipe, "builtin" | "createdAt">, now: number): boolean {
  if (r.builtin || typeof r.createdAt !== "number") return false;
  const age = now - r.createdAt;
  return age >= 0 && age < NEW_FOR_MS;
}
