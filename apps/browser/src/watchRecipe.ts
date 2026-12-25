// "When it changes, do…" on a watched page: opens Recipes, where the person picks what to do and looks it over before anything is saved
// (docs/design/recipes-page-change.md). Only which watch it is and its name travel; Recipes asks for the rest itself.
import { hostName } from "./watch/core/page";
import type { ShownWatch } from "./watch/worker";
import { mini } from "./mini";
import { RECIPES_APP } from "./recipeThis";
import { PAGE_CHANGED } from "./watch/recipes";

/** Whether Recipes is here and knows about watched pages. Never throws. */
export async function canStartRecipe(): Promise<boolean> {
  try {
    const all: unknown = await mini.actions.list();
    return Array.isArray(all) && all.some((a: { appId?: unknown; id?: unknown } | null) => a?.appId === RECIPES_APP && a.id === "recipes.events.wanted.v1");
  } catch { return false; }
}

export const recipeView = (w: Pick<ShownWatch, "id" | "title" | "url">) =>
  ({ app: RECIPES_APP, view: "main", slot: "pane", params: { routine: { event: PAGE_CHANGED, watch: { id: w.id, title: w.title || hostName(w.url) } } } }) as const;
export const openRecipesFor = (w: Pick<ShownWatch, "id" | "title" | "url">): void => { mini.ui.openView(recipeView(w)); };
