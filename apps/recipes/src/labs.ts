// Recipes' own switches that Settings › Labs shows: booleans in the app's settings, read live (ui/useLab.ts). Anything but `true`
// is off, except for the one that came out of Labs and is on for everyone: only its own `false` turns it off.
export type RecipesLab = "labsPractice" | "labsRoutineWeek" | "labsRunDetail" | "labsRecipeFile" | "labsStepRetry" | "labsRecipeIdeas" | "labsPageWatch" | "labsRecipesHere" | "labsWhen" | "labsReadInside";
const ON_FOR_ALL: ReadonlySet<RecipesLab> = new Set(["labsPractice"]);

export function labOn(settings: unknown, key: RecipesLab): boolean {
  const v = settings && typeof settings === "object" ? (settings as Record<string, unknown>)[key] : undefined;
  return ON_FOR_ALL.has(key) ? v !== false : v === true;
}
