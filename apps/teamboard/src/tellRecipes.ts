import { mini } from "@mini/sdk";
import { tellRoutinesFromView } from "@mini/sdk/routineEvents";
import type { Tell } from "./tellRoutines";

/** Tell Recipes what the person just changed here, for a routine that waits for it (tellRoutines.ts). */
export const tellRecipes: Tell = (event, payload) => tellRoutinesFromView(mini, event, payload);
