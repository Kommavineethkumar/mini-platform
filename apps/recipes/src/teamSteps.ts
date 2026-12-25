// Steps that work with the person's team (`platform.team.*`), and whose runs do them by themselves.
//
// Platform tools takes such a call from Recipes as the person's (apps/platform/src/teamCallers.ts), so Recipes has to know that it
// is. A run is the person's `own` when they started it, or a routine they made did at its time, on their press or for something
// they chose for it to wait for. It does its team steps as before. Any other run (another app's, a routine an agent or another app
// made) waits at each one for the person's yes, with what the step would be given in sight. An agent's own run is left alone: its
// steps go out as the agent's, and the host asks about each.
//
// A recipe that another app saved says so (`savedBy`) until the person saves it. What it hands on, to a recipe it runs or to
// Recipes itself, is that app's and not the person's.
//
// In a run that another app asked for, the Agent is Recipes' caller too: a step that gives it words waits for a yes, and what the
// recipe itself asks it goes without the team and private content (apps/agent/src/core/app-asks.ts).
//
// Pure: worker.ts hands in what it knows.
import type { Creator, Recipe, RunRecord } from "./core";

const RECIPES = "dev.mini.recipes", DASHBOARD = "dev.mini.dashboard";

export const isTeamStep = (action: string): boolean => action.startsWith("platform.team.");
const hasTeamSteps = (r: Pick<Recipe, "steps">): boolean => r.steps.some((s) => isTeamStep(s.action));
/** Why a recipe can't be saved by this caller, or null. The recipe that is there counts too: nobody else changes it around. */
export const teamSaveRefused = (by: Creator, ...recipes: (Pick<Recipe, "steps"> | null | undefined)[]): string | null =>
  by.startsWith("app:") && recipes.some((r) => r && hasTeamSteps(r)) ? "Only you can make or change a recipe that works with your team. Do it in Recipes." : null;
/** What is kept of who saved a recipe: another app, or nothing. */
export const savedByOf = (by: Creator): Pick<Recipe, "savedBy"> => (by.startsWith("app:") ? { savedBy: by as `app:${string}` } : {});

/** What a step that runs a recipe or a routine says of the run it is in. Recipes writes it itself, over whatever the step says. */
export const startedByOf = (own: boolean, forApp: boolean) => (own ? "person" : forApp ? "app" : "other");
/** Of a run that a step asked for (`alone`), only Recipes knows whose it is. */
const saysPerson = (actor: { kind: string; appId?: string }, input: { alone?: unknown; startedBy?: unknown } | undefined): boolean =>
  input?.alone !== true || actor.kind === "user" || (actor.kind === "app" && actor.appId === RECIPES && input.startedBy === "person");
/**
 * Is this call of `recipes.run.v1` or `recipes.routine.run.v1` the person's own (`by`: worker.ts `callerOf`)? The Dashboard's cards
 * and tiles are pressed by them too, but anyone may have put words in a tile, so it is theirs only when it runs a recipe as it is.
 */
export function startsOwn(ctx: { actor: { kind: string; appId?: string }; task?: string | undefined }, by: Creator, input: { alone?: unknown; startedBy?: unknown; inputs?: unknown } | undefined): boolean {
  if (ctx.task || !saysPerson(ctx.actor, input)) return false;
  return by === "you" || (ctx.actor.kind === "app" && ctx.actor.appId === DASHBOARD && !Object.keys((input?.inputs as object | undefined) ?? {}).length);
}

/** An app that is not Mini's own: the host keeps the `dev.mini.` ids for those that come with it. */
export const anotherApp = (by: string | undefined): boolean => !!by && by.startsWith("app:") && !by.startsWith("app:dev.mini.");
/** Did another app ask for this run, itself or by a step that runs one? */
export const forAnotherApp = (by: Creator, input: { startedBy?: unknown } | undefined): boolean => anotherApp(by) || input?.startedBy === "app";
/** The Agent's actions that take words to work on. In another app's run they wait for a yes as a team step does. */
export const startsAgent = (action: string): boolean => /^agent\.(ask|delegate|delegate\.parallel|run\.steer|bot\.(trigger|test|replay|work))\.v\d+$/.test(action);

/** Recipes' own actions that change something: a step reaches them as Recipes, so only the person's own run may use them. */
export const changesRecipes = (action: string, side: string | undefined): boolean => action.startsWith("recipes.") && side !== "none";
export const NOT_IN_YOUR_PLACE = "Only a recipe you made and run yourself can change your recipes and routines";

/** The runs as another app may list them: how each went, without what a team step gave. */
export const withoutTeam = <T extends RunRecord>(run: T): T =>
  run.steps.some((s) => isTeamStep(s.action)) ? { ...run, steps: run.steps.map(({ output: _, note: _n, ...s }) => s) } : run;
