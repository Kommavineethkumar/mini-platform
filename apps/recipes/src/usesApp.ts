// Labs, "Recipes for the app you're in" (`labsRecipesHere`): which recipes use an app, and in which order to offer them. The
// launcher row that asks is Mini's own (ui/shell/src/frame/palette/recipesHere.ts); the screen is launcherScreen.ts.
//
// A recipe uses an app when one of its actions belongs to it, as the host's list of actions says: a step's action, or, when a part
// is for the agent, any action the recipe lets the agent use (`notes.*` is every action of Notes). Never by what a recipe says
// about itself. An action no installed app offers belongs to no app. Pure.
import { APP_ID, type Recipe, allowed } from "./core";
import { missingApps, usesAgent } from "./gallery";
import type { ListedAction } from "./practice";

export interface HereFrom {
  recipes: readonly Recipe[];
  /** What the installed apps can do, as the host lists it. */
  actions: readonly (ListedAction & { appName?: unknown })[];
  /** The runs started by hand, as stored (`KEY.recent`). */
  recent: unknown;
}
export interface Using { recipe: Recipe; /** When it was last run by hand. */ ranAt?: number }

/** Does it use one of these actions? The steps of a recipe with nothing for the agent are all it can do, whatever else its list allows. */
export const usesOneOf = (r: Pick<Recipe, "steps" | "actions" | "prompt">, ids: ReadonlySet<string>): boolean =>
  r.steps.some((s) => ids.has(s.action) && allowed(r.actions, s.action)) || (usesAgent(r) && [...ids].some((id) => allowed(r.actions, id)));

/** When each recipe was last run by hand. A run skipped on purpose is none; what is not a run is passed over. */
export function lastRunByHand(recent: unknown): Map<string, number> {
  const at = new Map<string, number>();
  if (Array.isArray(recent)) for (const r of recent as ({ recipeId?: unknown; status?: unknown; at?: unknown } | null)[]) {
    if (typeof r?.recipeId === "string" && typeof r.at === "number" && r.status !== "skipped" && r.at > (at.get(r.recipeId) ?? Number.NEGATIVE_INFINITY)) at.set(r.recipeId, r.at);
  }
  return at;
}

/** The recipes that use `appId`: the ones run last first, then one's own, then ready-made ones; those not run that need an app that is not here come last. */
export function recipesUsing({ recipes, actions, recent }: HereFrom, appId: string): Using[] {
  // Recipes' own actions only shape what other apps gave: using them says nothing about where a recipe belongs.
  if (appId === APP_ID) return [];
  const ids = new Set(actions.filter((a) => a.appId === appId).map((a) => a.id));
  if (!ids.size) return [];
  const installed = new Set(actions.flatMap((a) => (typeof a.appId === "string" ? [a.appId] : [])));
  const ran = lastRunByHand(recent);
  const rank = (u: Using): number => (u.ranAt !== undefined ? 0 : (missingApps(u.recipe, installed).length ? 2 : 0) + (u.recipe.builtin ? 2 : 1));
  return recipes.filter((r) => usesOneOf(r, ids))
    .map((recipe, i) => { const ranAt = ran.get(recipe.id); return { u: { recipe, ...(ranAt !== undefined ? { ranAt } : {}) } as Using, i }; })
    .sort((a, b) => rank(a.u) - rank(b.u) || (b.u.ranAt ?? 0) - (a.u.ranAt ?? 0) || a.i - b.i)
    .map((x) => x.u);
}
