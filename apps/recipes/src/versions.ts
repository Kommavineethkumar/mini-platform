// "Earlier versions" of a recipe: the ones a save replaced, which Recipes keeps for a while (undo.ts, `KEPT_VERSIONS` of them for
// `KEPT_DAYS`), and for a recipe that came with Mini, the way it came. Each says what differs from the recipe as it is now, so
// the right one can be picked without opening them all. Pure: no DOM, no storage; what storage gave back is checked here.
import { BUILTIN, type Recipe, validateRecipe } from "./core";
import { type KeptRecipe, keptExpired } from "./undo";

export interface EarlierVersion {
  recipe: Recipe;
  /** When a save replaced it, and who saved ("you", "agent", "app:<id>"); none for the one that came with Mini. */
  replaced?: { at: number; by: string };
  /** What differs from the recipe now, in the editor's own words. */
  differs: string[];
}

const PARTS: [string, (r: Recipe) => unknown][] = [
  ["title", (r) => r.title.trim()], ["description", (r) => (r.description ?? "").trim()], ["what the agent does", (r) => r.prompt.trim()], ["mode", (r) => r.mode],
  ["inputs", (r) => r.inputs.map((i) => [i.name, i.label, i.type, !!i.required, i.placeholder ?? "", i.default ?? "", i.options ?? []])],
  ["steps", (r) => r.steps.map((s) => [s.action, s.label ?? "", s.input ?? {}, !!s.ask, s.onFail ?? null])],
  ["the actions it may use", (r) => [...r.actions].sort()], ["category", (r) => r.category], ["icon", (r) => r.icon],
];
export const differences = (a: Recipe, b: Recipe): string[] => PARTS.filter(([, of]) => JSON.stringify(of(a)) !== JSON.stringify(of(b))).map(([name]) => name);

const read = (v: unknown): Recipe | null => { try { return validateRecipe(v as Record<string, unknown>); } catch { return null; } };

/** The versions of `now` to go back to, latest first. `kept`: everything under `KEPT_RECIPE`. */
export function earlierVersions(now: Recipe, kept: readonly unknown[], at: number): EarlierVersion[] {
  const out: EarlierVersion[] = [];
  const found = kept.filter((v): v is KeptRecipe => {
    const k = v as Partial<KeptRecipe> | null;
    return !!k && typeof k === "object" && k.id === now.id && k.kind === "replaced" && typeof k.keptAt === "number" && !keptExpired(k as KeptRecipe, at);
  }).sort((a, b) => b.keptAt - a.keptAt);
  for (const k of found) {
    const recipe = read(k.recipe);
    const differs = recipe ? differences(recipe, now) : [];
    // The same words again (a save that changed nothing, or changed back) are not another version to choose from.
    if (!recipe || !differs.length || out.some((v) => !differences(v.recipe, recipe).length)) continue;
    out.push({ recipe, differs, replaced: { at: k.keptAt, by: typeof k.by === "string" ? k.by : "you" } });
  }
  const original = now.builtin ? BUILTIN.find((b) => b.id === now.id) : undefined;
  const differs = original ? differences(original, now) : [];
  if (original && differs.length) out.push({ recipe: original, differs });
  return out;
}

/** "title, steps and mode" */
export const inWords = (parts: readonly string[]): string => (parts.length < 2 ? parts.join("") : `${parts.slice(0, -1).join(", ")} and ${parts[parts.length - 1]}`);
