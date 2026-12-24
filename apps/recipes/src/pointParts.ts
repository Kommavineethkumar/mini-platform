// "Change it by pointing" inside Recipes (CONTRACT § 5, "Pointing at an app's parts"): while the person points at parts of Mini, the
// shell asks what is under the pointer (or, for Tab and the arrows, for every named part on screen) and outlines the named part here
// instead of the whole pane. Keyed by the regions ui/App.tsx, ui/Gallery.tsx, ui/Week.tsx and ui/Ideas.tsx already mark for the layout editor (`data-mini-region`).
// The Routines list is shaped by what a routine does when it finishes and by three Labs switches, its week by its own switch, and the
// recipes by Preview, which shows when one is opened, and by the ideas above them, which have a part of their own; the search and the header stay the pane. Naming a part only shows and opens
// settings: whether a row may change in place is the shell's to decide.
import { mini, type MiniPoint, type PointPartDef } from "@mini/sdk";

export const RECIPES_POINT_PARTS: Readonly<Record<string, PointPartDef>> = {
  "routine-list": { label: "Routines", section: "settings", row: "notify", rows: ["labsRoutineWeek", "labsRunDetail", "labsWhen", "labsReadInside"] },
  "routine-week": { label: "Week of routines", section: "settings", row: "labsRoutineWeek" },
  "recipe-grid": { label: "Recipes", section: "settings", row: "labsPractice", rows: ["labsRecipeFile", "labsStepRetry", "labsRecipeIdeas", "labsPageWatch"] },
  "recipe-ideas": { label: "Ideas from what you repeat", section: "settings", row: "labsRecipeIdeas" },
};

/** Name Recipes' parts for pointing. Harmless with an SDK or shell that has no pointing: nothing is asked, nothing is sent. */
export function watchPointParts(point: Partial<MiniPoint> | undefined = (mini as { point?: MiniPoint }).point): () => void {
  return point?.parts?.(RECIPES_POINT_PARTS) ?? (() => {});
}
