import { ago } from "@mini/kit";
import type { Recipe } from "../core";

/** How long a recipe someone added counts as new: a week. */
export const NEW_FOR_MS = 7 * 24 * 60 * 60 * 1000;

/** A recipe of the person's own, made in the last week. Built-in recipes are never "new". */
export function isNewRecipe(r: Pick<Recipe, "builtin" | "createdAt">, now: number): boolean {
  if (r.builtin || typeof r.createdAt !== "number") return false;
  const age = now - r.createdAt;
  return age >= 0 && age < NEW_FOR_MS;
}

/** A time inside a sentence: "just now", "5 min ago", "yesterday", "Dec 3". */
export function whenWords(at: number, now: number): string {
  const when = ago(at, Math.max(now, at));
  return /^(Just now|Yesterday)$/.test(when) ? when.toLowerCase() : when;
}

/** The latest run of any of a recipe's routines, as a short line: "Ran 5 min ago", "Ran yesterday", "Ran Dec 3". */
export function lastRunLine(routines: readonly { history: readonly { at: number; status?: string }[] }[], now: number): { at: number; text: string } | null {
  let at = -Infinity;
  for (const r of routines) for (const h of r.history) if (h.status !== "skipped" && Number.isFinite(h.at) && h.at > at) at = h.at;
  if (!Number.isFinite(at)) return null;
  return { at, text: `Ran ${whenWords(at, now)}` };
}
