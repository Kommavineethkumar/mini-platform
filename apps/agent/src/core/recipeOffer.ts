// Ready-made recipes in the Agent: for a chore that repeats, look in Recipes first and offer what is there, filled in, instead of
// building something new or doing it once by hand. Recipes finds (`recipes.find.v1`) and checks (`recipes.offer.v1`); both only
// read. The chat shows each offer as a card (ui/RecipeOffer.tsx) whose button opens Recipes, where the person presses Save or Run
// themselves. The Agent saving a routine or running a recipe itself asks as it always did. Pure.
import type { ActionInfo, Run } from "./types";

export const RECIPES_APP = "dev.mini.recipes";
export const RECIPE_FIND = "recipes.find.v1";
export const RECIPE_OFFER = "recipes.offer.v1";
/**
 * With many tools only the search is there from the start: a chore is looked up before anything else is tried. The offer needs an
 * id from it, so it is loaded with the first search that finds a recipe (core/loop.ts) and not sent with every step of every chat.
 */
export const foundRecipes = (action: string, output: unknown): boolean =>
  action === RECIPE_FIND && isRec(output) && Array.isArray(output.recipes) && output.recipes.length > 0;

/** How a found recipe is offered: said with the tool that offers it. */
export const offerGuide = (offer: string): string =>
  `- If a recipe fits, call ${offer} with its id, the inputs you know and when; pick a sensible time if they gave none. The person gets a card that opens it filled in. Then say in a sentence what it will do and that it starts once they press Save there.`;

/** What the prompt says of them, in the tool names the model sees. Empty unless both are offered. `later`: the offer is loaded with a found recipe, and `offerGuide` with it. */
export function recipePrompt(actions: readonly Pick<ActionInfo, "id" | "appId">[], toolName: (id: string) => string, later = false): string[] {
  const has = (id: string) => actions.some((a) => a.id === id && a.appId === RECIPES_APP);
  if (!has(RECIPE_FIND) || !has(RECIPE_OFFER)) return [];
  return [
    "Ready-made recipes:",
    `- When the person wants something done again and again ("every Friday", "now and then", "when I finish a task"), asks for a recipe or routine, or asks in general what Mini can do by itself, call ${toolName(RECIPE_FIND)} first. Do not do the chore once by hand or build a new routine instead, unless none fits or the person asks you to set it up yourself.`,
    "- If it answers with setUp, the person gets a card that opens it: say in a sentence or two what they can choose there, and nothing starts before they press Turn on.",
    ...(later ? [] : [offerGuide(toolName(RECIPE_OFFER))]),
  ];
}

export interface RecipeOffer {
  recipeId: string;
  title: string;
  does: string;
  when?: string;
  filled: { label: string; value: string }[];
  toFill: string[];
  params: Record<string, unknown>;
}

const isRec = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const said = (v: unknown, max: number): string => (typeof v === "string" ? v.replace(/\s+/g, " ").trim().slice(0, max) : "");
/** Cards under one answer. */
export const OFFERS_SHOWN = 3;

function offerOf(output: unknown): RecipeOffer | undefined {
  if (!isRec(output) || !isRec(output.open) || !isRec(output.open.params)) return undefined;
  const recipeId = said(output.recipeId, 200), title = said(output.title, 200);
  if (!recipeId || !title || output.open.params.recipeId !== output.recipeId) return undefined;
  const when = said(output.when, 200);
  return {
    recipeId, title, does: said(output.does, 400), ...(when ? { when } : {}),
    filled: (Array.isArray(output.filled) ? output.filled : []).flatMap((f) => (isRec(f) && said(f.label, 80) && said(f.value, 200) ? [{ label: said(f.label, 80), value: said(f.value, 200) }] : [])),
    toFill: (Array.isArray(output.toFill) ? output.toFill : []).map((x) => said(x, 80)).filter(Boolean),
    params: output.open.params,
  };
}

/** "Set up my week", which `recipes.find.v1` answers with when it is asked in general what Mini can do by itself. */
export interface WeekOffer { title: string; examples: string[]; params: Record<string, unknown> }
export function weekOffer(run: Pick<Run, "steps">): WeekOffer | undefined {
  for (const s of [...run.steps].reverse()) {
    if (s.action !== RECIPE_FIND || s.status !== "ok" || !isRec(s.output) || !isRec(s.output.setUp)) continue;
    const { title, examples, open } = s.output.setUp;
    if (!said(title, 80) || !isRec(open) || !isRec(open.params) || open.params.setUp !== true) continue;
    // Only what opens the sheet: nothing else in the answer reaches the view.
    return { title: said(title, 80), examples: (Array.isArray(examples) ? examples : []).map((e) => (isRec(e) ? said(e.title, 120) : "")).filter(Boolean).slice(0, 3), params: { setUp: true } };
  }
  return undefined;
}

/** The recipes a run offered, in order. One offered again is shown as it was offered last. */
export function recipeOffers(run: Pick<Run, "steps">): RecipeOffer[] {
  const out = new Map<string, RecipeOffer>();
  for (const s of run.steps) {
    if (s.action !== RECIPE_OFFER || s.status !== "ok") continue;
    const offer = offerOf(s.output);
    if (!offer) continue;
    out.delete(offer.recipeId);
    out.set(offer.recipeId, offer);
  }
  return [...out.values()].slice(-OFFERS_SHOWN);
}
