// The launcher row "Recipes for <the app in front>" (recipesHere.ts): its id, and its name where no app is in front. Apart, so Settings
// can name the row without loading what the row does.
import * as MINI from "@mini/types/appIds";

export const RECIPES_HERE_ID = `launch:${MINI.recipes}/here`;
export const RECIPES_HERE_NAME = "Recipes for the app you're in";
