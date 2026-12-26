// What to use when something has run out: "250 ml buttermilk" can be milk with lemon juice, and how much of each. A short list of
// swaps from published kitchen guides, each with what it is good for and what people may be allergic to in it. What the person
// leaves out of their food is never offered. Pure.
import { amountText, scaleAmount, type UnitId } from "./amount";
import type { IngredientOut } from "./answers";
import { foodWords } from "./food";
import { namedIn } from "./notEaten";
import { listed } from "./sentences";

/** What people are most often allergic to, as the FDA lists it, that something here can hold. */
type Allergen = "milk" | "soy" | "wheat";
/** `by`: as much of it for one of the thing, in the same measure. `each`: so many of `unit` for one that is counted. `flour`: so
 *  many teaspoons for a cup, or 120 g, of it. With none of these the amount is a matter of taste. */
interface Part { item: string; by?: number; each?: [n: number, unit?: UnitId]; flour?: number }
interface Way { parts: Part[]; note?: string; /** The measures it can be said in, where a gram of it is something else. */ only?: readonly UnitId[] }

const of = (item: string, by = 1): Part => ({ item, by });
const way = (parts: Part[], note?: string): Way => ({ parts, ...(note ? { note } : {}) });

// Every swap and amount was checked on 26 December 2026 against at least one of these, read for it:
//   Colorado State University Extension, "Ingredient Substitutions" (extension.colostate.edu/resource/ingredient-substitutions)
//   New Mexico State University, guide E-131 (pubs.nmsu.edu/_e/E131)
//   University of Illinois Extension, egg substitutes when baking
//   Food Network, "Ingredient Substitution Guide"; The Old Farmer's Almanac, "Common Ingredient Substitutions"
//   CHOICE, ingredient substitutes (caster sugar); King Arthur Baking, non-dairy milk; Chef's Pencil (paneer, no amounts given)
//   The Recipe Critic, substitution guide (ricotta, maple syrup, grape juice)
// A new one needs a source too.
const RICH: Way[] = [way([of("milk", 0.75), of("butter", 1 / 3)], "Melt the butter first. For cooking and baking: it does not whip."), way([of("unsweetened coconut cream")], "It does not whip.")];
const LEAVES = ["coriander", "cilantro", "parsley", "basil", "thyme", "oregano", "mint", "rosemary", "dill", "sage", "tarragon"];
const STARCH: Way[] = [way([of("plain flour", 2)], "To thicken."), way([of("arrowroot")], "To thicken.")];
const SELF_RAISING: Way[] = [way([of("plain flour"), { item: "baking powder", flour: 1.5 }, { item: "salt", flour: 0.25 }])];
const SODA: Way[] = [way([of("baking powder", 3)])];

/** By the end of a name, each word as one of it. */
const WAYS: Record<string, Way[]> = {
  buttermilk: [way([of("milk"), of("lemon juice", 1 / 16)], "Stir, and leave it for 5 minutes."), way([of("plain yogurt")], "Thin it with a little water if it is thick.")],
  milk: [way([of("evaporated milk", 0.5), of("water", 0.5)]), way([of("soy milk")], "The closest to milk for baking."), way([of("oat milk")])],
  "double cream": RICH, "heavy cream": RICH, "whipping cream": RICH, cream: RICH, "single cream": [way([of("evaporated milk")], "As it is, without water.")],
  "sour cream": [way([of("plain yogurt")])], "creme fraiche": [way([of("sour cream")]), way([of("Greek yogurt")])], "crème fraîche": [way([of("sour cream")]), way([of("Greek yogurt")])],
  yogurt: [way([of("sour cream")])], yoghurt: [way([of("sour cream")])],
  butter: [way([of("vegetable oil", 7 / 8)], "Where the recipe melts the butter."), way([of("coconut oil")], "For cooking. Baking may need other changes too.")],
  egg: [way([{ item: "ground flaxseed", each: [1, "tbsp"] }, { item: "water", each: [3, "tbsp"] }], "To bind. Mix, and leave it for 5 minutes. Not for omelettes."), way([{ item: "unsweetened apple sauce", each: [1 / 4, "cup"] }], "In cakes, muffins and pancakes."), way([{ item: "mashed banana", each: [1 / 4, "cup"] }], "In cakes, muffins and pancakes.")],
  "self raising flour": SELF_RAISING, "self rising flour": SELF_RAISING,
  "baking powder": [way([of("baking soda", 0.25), of("cream of tartar", 0.5)])], "baking soda": SODA, "bicarbonate of soda": SODA,
  cornflour: STARCH, cornstarch: STARCH, "corn starch": STARCH,
  "brown sugar": [way([of("granulated sugar"), of("molasses", 1 / 16)]), way([of("granulated sugar")])],
  "caster sugar": [way([of("granulated sugar")], "Blend it until it is fine, but not a powder.")],
  honey: [way([of("maple syrup")])], "maple syrup": [way([of("honey")])],
  breadcrumb: [way([of("crushed crackers")]), way([of("ground oats")])],
  "lemon juice": [way([of("lime juice")]), way([of("vinegar", 0.5)])], "lime juice": [way([of("lemon juice")])],
  "white wine": [way([of("chicken or vegetable stock")], "Add a splash of vinegar.")], "red wine": [way([of("beef stock")]), way([of("grape juice")], "It is sweeter.")],
  "white wine vinegar": [way([of("cider vinegar")]), way([of("lemon juice")])], "red wine vinegar": [way([of("cider vinegar")]), way([of("white wine vinegar")])], "rice vinegar": [way([of("cider vinegar"), of("sugar", 1 / 3)])],
  "soy sauce": [way([of("tamari")])], "fish sauce": [way([of("soy sauce")])],
  "tomato paste": [way([of("pureed tomatoes", 3)], "Simmer them until they are very thick.")],
  ricotta: [way([of("cottage cheese")], "Drain it, or blend it until smooth.")], mascarpone: [way([of("cream cheese", 0.75), of("butter", 0.25), of("double cream", 3 / 16)])], parmesan: [way([of("pecorino")])],
  paneer: [way([{ item: "firm tofu" }], "Press it dry, and add a good pinch of salt."), way([{ item: "halloumi" }], "It is salty, and keeps its shape.")],
};
/** What a swap holds that people are allergic to. `may`: some makes have it. */
const HOLDS: Record<string, { has?: Allergen[]; may?: Allergen[] }> = {
  milk: { has: ["milk"] }, butter: { has: ["milk"] }, "plain yogurt": { has: ["milk"] }, "Greek yogurt": { has: ["milk"] }, "evaporated milk": { has: ["milk"] }, "sour cream": { has: ["milk"] }, "double cream": { has: ["milk"] },
  "cream cheese": { has: ["milk"] }, "cottage cheese": { has: ["milk"] }, pecorino: { has: ["milk"] }, halloumi: { has: ["milk"] }, "plain flour": { has: ["wheat"] }, "crushed crackers": { has: ["wheat"], may: ["milk", "soy"] },
  "soy milk": { has: ["soy"] }, "firm tofu": { has: ["soy"] }, "soy sauce": { has: ["soy", "wheat"] }, tamari: { has: ["soy"], may: ["wheat"] }, "oat milk": { may: ["wheat"] }, "ground oats": { may: ["wheat"] },
  "chicken or vegetable stock": { may: ["wheat", "milk", "soy"] }, "beef stock": { may: ["wheat", "milk", "soy"] },
};
/** A word before the last ones that makes it another thing: peanut butter is not butter. */
const ANOTHER = new Set(["coconut", "oat", "soy", "soya", "almond", "rice", "cashew", "peanut", "nut", "apple", "cocoa", "shea", "condensed", "evaporated", "ice", "duck", "quail", "chocolate", "goat", "vegan", "clotted", "lemon", "bean", "non", "powdered", "dried", "ground", "salad", "hazelnut"]);
const GARLIC: Way[] = [way([{ item: "garlic powder", each: [1 / 8, "tsp"] }])];
const SPOONS: readonly UnitId[] = ["tsp", "tbsp", "cup"];

function waysFor(i: Pick<IngredientOut, "item" | "unit">): Way[] {
  const all = foodWords(i.item.replace(/^fresh(?:ly)? /i, "")), words = all.length > 1 && all.at(-1) === "leaf" ? all.slice(0, -1) : all;
  for (let len = Math.min(3, words.length); len > 0; len--) {
    const name = words.slice(-len).join(" "), before = words.slice(0, -len);
    if (before.some((w) => ANOTHER.has(w))) continue;
    if (Object.hasOwn(WAYS, name)) return WAYS[name] ?? [];
    // "1 tsp oregano" is dried already.
    if (len === 1 && LEAVES.includes(name)) return i.unit === "tsp" && !/^fresh/i.test(i.item) ? [] : [{ parts: [of(`dried ${name}`, 1 / 3)], only: SPOONS }];
    if (name === "ginger") return [{ parts: [of("ground ginger", 1 / 24)], only: ["tbsp", "cup"] }];
    if (name === "garlic" && i.unit === "clove") return GARLIC;
  }
  return [];
}

const either = (all: readonly string[]): string => (all.length > 1 ? `${all.slice(0, -1).join(", ")} or ${all.at(-1)}` : all.join(""));

export interface Swap { /** "250 ml milk and 16 ml lemon juice". */ text: string; items: string[]; note: string; /** "Has soy, and may have wheat", or "". */ allergy: string }

function partText(p: Part, i: Pick<IngredientOut, "amount" | "unit">, only: Way["only"]): string {
  const { amount, unit } = i;
  const said = (by: number, from: UnitId | undefined): string => { const t = scaleAmount(amount ?? { min: 1 }, from, by); return `${amountText(t.amount, t.unit)} ${p.item}`; };
  if (!amount) return p.item;
  if (p.each) return unit && unit !== "clove" ? p.item : said(p.each[0], p.each[1]);
  if (p.flour) { const cups = unit === "cup" ? 1 : unit === "g" ? 1 / 120 : unit === "kg" ? 1000 / 120 : unit === "oz" ? 28.35 / 120 : 0; return cups ? said(p.flour * cups, "tsp") : p.item; }
  if (p.by === undefined || (only && !(unit && only.includes(unit)))) return p.item;
  return said(p.by, unit ?? undefined);
}

/** What can stand in for one thing of a dish, the usual way first. `avoid`: what the person leaves out. */
export function swapsFor(i: IngredientOut, avoid: readonly string[] = []): Swap[] {
  if (i.heading) return [];
  return waysFor(i).flatMap((w) => {
    const items = w.parts.map((p) => p.item);
    const holds = items.map((i) => HOLDS[i] ?? {}), has = [...new Set(holds.flatMap((h) => h.has ?? []))], may = [...new Set(holds.flatMap((h) => h.may ?? []))].filter((a) => !has.includes(a));
    if (avoid.length && namedIn(avoid, { name: "", ingredients: [...items, ...has, ...may] }).length) return [];
    return [{ text: listed(w.parts.map((p) => partText(p, i, w.only))), items, note: w.note ?? "", allergy: has.length ? `Has ${listed(has)}${may.length ? `, and may have ${either(may)}` : ""}` : may.length ? `May have ${either(may)}` : "" }];
  });
}
/** Whether anything of a dish has a swap, before it is known what they leave out. */
export const hasSwaps = (all: readonly IngredientOut[]): boolean => all.some((i) => !i.heading && waysFor(i).length > 0);
