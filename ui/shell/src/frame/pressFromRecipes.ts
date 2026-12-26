// A button pressed on Recipes' own page (apps/recipes/src/ui/ButtonsTab.tsx), or given a shortcut there. Its page says only which one:
// the command bar presses its row, as its name and its key do, and Settings records the key with the checks every key has.
import { buttonRowId } from "../state/buttonRows";
import { RECIPES_APP } from "../state/labs";
import { rowWantsKey } from "../state/shortcuts";
import { isRuntimeWindow, navigate, openView, pressLauncherRow } from "../state/store";

export function pressFromRecipes(params: Record<string, unknown> | undefined): void {
  const id = params?.id;
  if (typeof id !== "string" || !id || id.length > 120) return;
  // A window of its own has no command bar and no Settings: there the recipe opens, which runs it in place.
  if (isRuntimeWindow) { openView({ appId: RECIPES_APP, viewId: "main", params: { recipeId: id } }); return; }
  if (params.key === true) { rowWantsKey.value = buttonRowId(id); navigate("settings/shortcuts"); } else pressLauncherRow(buttonRowId(id));
}
