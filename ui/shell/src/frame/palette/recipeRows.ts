// A recipe by typing it, with its details, and commands for routines: Recipes answers with them as its own things
// (`launcher.search`, picker/appThings.ts; apps/recipes/src/typedRows.ts). What Return does with them must be about the words as
// they are typed now, and nobody should meet the same recipe twice, so this puts them in the list. Pure.
import * as MINI from "@mini/types/appIds";
import { BUTTON_ROW } from "../../state/buttonRows";
import type { CrossHit } from "../../state/crossSearch";
import { titleMatch, type PaletteItem } from "../../state/rank";
import { thingGroupKey, thingOf } from "../picker/appThings";
import type { PaletteGroup } from "./bar";

const RECIPES_APP = MINI.recipes;
export const SAID_GROUP_KEY = `${thingGroupKey(RECIPES_APP)}:said`;
/** As the app writes it (`keyOf` there): the words a row was made for are its one keyword. */
const keyOf = (query: string): string => query.trim().replace(/\s+/g, " ").slice(0, 120).trim();

const isRecipes = (i: PaletteItem): boolean => thingOf(i)?.search.appId === RECIPES_APP;
const madeFor = (i: PaletteItem): string | undefined => thingOf(i)?.item.keywords?.[0];

/** Without the rows that Recipes made for other words than these: they say, and would do, something that is no longer typed. */
export const currentRecipes = (things: readonly PaletteItem[], query: string): PaletteItem[] => things.filter((i) => !isRecipes(i) || (madeFor(i) ?? keyOf(query)) === keyOf(query));

/** Without the recipes that have such a row already. */
export function withoutSaid(hits: readonly CrossHit[], things: readonly PaletteItem[]): CrossHit[] {
  const said = new Set(things.flatMap((i) => (isRecipes(i) ? thingOf(i)?.item.id ?? [] : [])));
  return said.size ? hits.filter((h) => !(h.appId === RECIPES_APP && ((h.kind === "recipe" && said.has(`say:${h.ref}`)) || (h.kind === "routine" && said.has(`run:${h.ref}`))))) : [...hits];
}

/** Without the recipes that are a button and listed as one: the button runs right here. */
export function withoutButtons(hits: readonly CrossHit[], rows: readonly PaletteItem[]): CrossHit[] {
  const pressed = new Set(rows.flatMap((r) => (r.id.startsWith(BUTTON_ROW) ? [r.id.slice(BUTTON_ROW.length)] : [])));
  return pressed.size ? hits.filter((h) => !(h.appId === RECIPES_APP && h.kind === "recipe" && h.ref && pressed.has(h.ref))) : [...hits];
}

/** The actions behind Recipes' own rows for all routines: listed once, by the row that says what it would do now. */
const SAME: Readonly<Record<string, string>> = { "all:pause": "action:recipes.routines.pause.v1", "all:on": "action:recipes.routines.resume.v1" };

/** What takes any words, and the kinds that answer by themselves. */
const ANY: ReadonlySet<string> = new Set(["typed", "verb", "agent", "web"]), FIRST: ReadonlySet<string> = new Set(["calc", "quicklink"]);

/** Rows that begin with a recipe's name lead, under whatever else is called by the typed words. */
export function placeSaid(groups: PaletteGroup[], query: string): PaletteGroup[] {
  const key = keyOf(query);
  const said = groups.flatMap((g) => g.items).filter((i) => isRecipes(i) && madeFor(i) === key);
  if (!said.length) return groups;
  const twice = new Set(said.map((i) => SAME[thingOf(i)?.item.id ?? ""])), gone = (i: PaletteItem) => said.includes(i) || twice.has(i.id);
  const rest = groups.map((g) => (g.items.some(gone) ? { ...g, items: g.items.filter((i) => !gone(i)) } : g)).filter((g) => g.items.length);
  let at = 0;
  rest.forEach((g, i) => { if (FIRST.has(g.kind) ? at === i : !ANY.has(g.kind) && g.items.some((x) => titleMatch(query, x.title) >= 2)) at = i + 1; });
  return [...rest.slice(0, at), { kind: "thing", key: SAID_GROUP_KEY, title: thingOf(said[0])?.search.label ?? "Recipes", items: said }, ...rest.slice(at)];
}
