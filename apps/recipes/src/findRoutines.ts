// The routines that hold every word someone looks for: in the name, the recipe, when it runs, its answers or its chat. Pure.
import { type Recipe, type Routine, appInfo } from "./core";
import { startWords } from "./routineWords";

type Row = Pick<Routine, "label" | "recipeId" | "inputs" | "schedule" | "triggerOnEvent" | "after" | "when" | "watch" | "record">;
export function findRoutines<T extends Row>(rows: readonly T[], query: string, recipes: readonly Pick<Recipe, "id" | "title" | "apps">[]): T[] {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  if (!words.length) return [...rows];
  const byId = new Map(recipes.map((r) => [r.id, r]));
  const named = (r: T): boolean => words.every((w) => r.label.toLowerCase().includes(w));
  // Those that are called so come first: “week” is also in every “weekday”.
  return rows.filter((r) => {
    const recipe = byId.get(r.recipeId), chat = (r as { heartbeat?: { chatTitle?: string; prompt?: string } }).heartbeat;
    const all = [r.label, recipe?.title, ...(recipe?.apps ?? []).map((a) => appInfo(a).name), startWords(r), ...Object.values(r.inputs ?? {}), chat?.chatTitle, chat?.prompt].filter(Boolean).join("\n").toLowerCase();
    return words.every((w) => all.includes(w));
  }).sort((a, b) => Number(named(b)) - Number(named(a)));
}
