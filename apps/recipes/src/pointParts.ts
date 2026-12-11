// "Change it by pointing" inside Recipes (CONTRACT § 5, "Pointing at an app's parts"): while the person points at parts of Mini, the
// shell asks what is under the pointer (or, for Tab and the arrows, for every named part on screen) and outlines the named part here
// instead of the whole pane. Keyed by the region ui/App.tsx already marks for the layout editor (`data-mini-region`). Recipes has one
// setting of its own, what a routine does when it finishes, so only the Routines list is named; the recipe grid, its search and the
// header stay the pane. Naming a part only shows and opens settings: whether a row may change in place is the shell's to decide.
import { mini, type MiniPoint, type PointPartDef } from "@mini/sdk";

export const RECIPES_POINT_PARTS: Readonly<Record<string, PointPartDef>> = {
  "routine-list": { label: "Routines", section: "settings", row: "notify" },
};

/** Name Recipes' parts for pointing. Harmless with an SDK or shell that has no pointing: nothing is asked, nothing is sent. */
export function watchPointParts(point: Partial<MiniPoint> | undefined = (mini as { point?: MiniPoint }).point): () => void {
  return point?.parts?.(RECIPES_POINT_PARTS) ?? (() => {});
}
