// Recipes' own Labs switches: booleans in the app's settings, read live (ui/useLab.ts). Anything but `true` is off.
export type RecipesLab = "labsPractice" | "labsRoutineWeek" | "labsRunDetail" | "labsRecipeFile" | "labsStepRetry" | "labsRecipeIdeas" | "labsWhen";

export const labOn = (settings: unknown, key: RecipesLab): boolean =>
  !!settings && typeof settings === "object" && (settings as Record<string, unknown>)[key] === true;
