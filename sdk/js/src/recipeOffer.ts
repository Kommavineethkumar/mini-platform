// Offering a ready-made recipe right where its chore was just done by hand ("Do this every week?"), for any app: once, and never
// again unless the person uses it. It opens Recipes filled in; nothing is saved or runs until they press Save there.
//
//   if (await takeOffer(mini, "files.tidy", folder)) show the line;
//   its button:  void offerUsed(mini, "files.tidy", folder); openRoutine(mini, { recipeId: "tidy-folder", inputs: { folder } });
//   its "Not now": only takes the line away: taking the offer already used up the place's one time.
//
// What is kept is that the place has had its offer, in the app's own storage on this device, for this workspace. The thing it was
// about is kept as a short number, never by name. Whether there is a routine for it already only Recipes knows: `onlyOne` asks
// Recipes to open that one instead of a second.
import * as MINI from "@mini/types/appIds";

export const RECIPES_APP = MINI.recipes;
const APPS_PATH = "/api/v1/apps?context=current";
const KEY = "recipeOffer:";
const USED_MAX = 50;

/** What the helper needs of `mini`. */
export interface RecipeOfferHost {
  kv: { get<T>(key: string): Promise<T | null | undefined>; set(key: string, value: unknown): Promise<unknown> };
  request(method: string, path: string): Promise<unknown>;
  ui: { openView(req: { app: string; view: string; slot?: "pane"; params: Record<string, unknown> }): unknown };
}

/** The recipe, by its id in Recipes, and what to fill in. */
export interface RecipeOffer {
  recipeId: string;
  inputs?: Record<string, string>;
  /** A name for the routine; the recipe's own when left out. */
  label?: string;
  /** When, as a Recipes routine holds it (`{kind: "days", days: [5], at: "17:00"}`); what suits the recipe when left out. */
  schedule?: Record<string, unknown>;
}

interface Kept { had?: true; used?: number[] }

/** A short number for the thing, so its name or place is not kept (FNV-1a). */
function mark(thing: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < thing.length; i++) h = Math.imul(h ^ thing.charCodeAt(i), 0x01000193);
  return h >>> 0;
}
const keptOf = (raw: unknown): { had: boolean; used: number[] } => {
  const k = (typeof raw === "object" && raw !== null ? raw : {}) as Kept;
  return { had: k.had === true, used: Array.isArray(k.used) ? k.used.filter((n) => typeof n === "number") : [] };
};

/** Whether Recipes, and any `also` that the recipe works with, are installed and on in this workspace. */
export async function recipesHere(host: Pick<RecipeOfferHost, "request">, also: readonly string[] = []): Promise<boolean> {
  try {
    const apps = await host.request("GET", APPS_PATH);
    return Array.isArray(apps) && [RECIPES_APP, ...also].every((id) => apps.some((a: { id?: unknown; enabled?: unknown } | null) => a?.id === id && a.enabled !== false));
  } catch { return false; }
}

const taking = new Set<string>();
/**
 * May `place` offer now? A yes uses up its one time, so ask only when the line would show. `thing` (a folder, a note's id) is what
 * the chore was done to: a place whose offer was used may offer again, for another thing. When that cannot be kept there is no offer:
 * one that comes back each time would be a nag.
 */
export async function takeOffer(host: Pick<RecipeOfferHost, "kv" | "request">, place: string, thing = "", also: readonly string[] = []): Promise<boolean> {
  if (taking.has(place)) return false;
  taking.add(place);
  try {
    const { had, used } = keptOf(await host.kv.get(KEY + place));
    if (had || used.includes(mark(thing)) || !(await recipesHere(host, also))) return false;
    await host.kv.set(KEY + place, { had: true, ...(used.length ? { used } : {}) });
    return true;
  } catch { return false; } finally { taking.delete(place); }
}

/** The person pressed the offer: the place may offer again, though not for this thing. */
export async function offerUsed(host: Pick<RecipeOfferHost, "kv">, place: string, thing = ""): Promise<void> {
  try {
    const { used } = keptOf(await host.kv.get(KEY + place));
    await host.kv.set(KEY + place, { used: [mark(thing), ...used.filter((n) => n !== mark(thing))].slice(0, USED_MAX) });
  } catch { /* it stays as offered: at worst it is not offered again */ }
}

/** The part of Recipes' view params that says "as a routine, and only one of it" (apps/recipes/src/offer.ts). */
export const asRoutine = (offer: Pick<RecipeOffer, "label" | "schedule">): Record<string, unknown> =>
  ({ onlyOne: true, ...(offer.label ? { label: offer.label } : {}), ...(offer.schedule ? { schedule: offer.schedule } : {}) });

/** Open Recipes with the routine filled in. For an app that holds `shell.views`; Files sends the `recipe.run` intent instead. */
export function openRoutine(host: Pick<RecipeOfferHost, "ui">, offer: RecipeOffer): void {
  void host.ui.openView({ app: RECIPES_APP, view: "main", slot: "pane", params: { recipeId: offer.recipeId, ...(offer.inputs ? { inputs: offer.inputs } : {}), routine: asRoutine(offer) } });
}
