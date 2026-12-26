// What to use when something has run out: "250 ml buttermilk" can be milk with lemon juice, and how much of each. A short list of
// swaps that cooks agree on, each with what it is good for. What the person leaves out of their food is never offered. Pure.
import { amountText, scaleAmount, type UnitId } from "./amount";
import type { IngredientOut } from "./answers";
import { foodWords } from "./food";
import { namedIn } from "./notEaten";

/** `by`: as much of it for one of the thing, in the same measure. `each`: so many of `unit` for one that is counted. `flour`: so
 *  many teaspoons for a cup, or 120 g, of it. With none of these the amount is a matter of taste. */
interface Part { item: string; by?: number; each?: [n: number, unit?: UnitId]; flour?: number }
interface Way { parts: Part[]; note?: string; /** Only where it is measured with spoons and cups: a gram of it is something else. */ spoons?: true }

const of = (item: string, by = 1): Part => ({ item, by });
const way = (parts: Part[], note?: string): Way => ({ parts, ...(note ? { note } : {}) });
const CREAM: Way[] = [way([of("coconut cream")], "It tastes a little of coconut."), way([of("evaporated milk")], "For sauces and soups. It does not whip.")];
const THICK: Way[] = [way([of("plain yogurt")], "Stir it in off the heat, so that it does not split.")];
const LEAVES = ["coriander", "cilantro", "parsley", "basil", "thyme", "oregano", "mint", "rosemary", "dill", "sage", "tarragon"];
const STARCH: Way[] = [way([of("plain flour", 2)], "To thicken. Let it cook for a few minutes more."), way([of("arrowroot")], "To thicken. Add it at the end.")];
const SELF_RAISING: Way[] = [way([of("plain flour"), { item: "baking powder", flour: 1.5 }], "Mix the two well first.")];

/** By the end of a name, each word as one of it. */
const WAYS: Record<string, Way[]> = {
  buttermilk: [way([of("milk"), of("lemon juice", 1 / 16)], "Stir, and leave it for 5 minutes."), way([of("plain yogurt", 0.75), of("milk", 0.25)])],
  milk: [way([of("oat milk")]), way([of("soy milk")])],
  "double cream": CREAM, "heavy cream": CREAM, "single cream": CREAM, "whipping cream": CREAM, cream: CREAM,
  "sour cream": THICK, "creme fraiche": THICK, "crème fraîche": THICK,
  yogurt: [way([of("sour cream")])], yoghurt: [way([of("sour cream")])], curd: [way([of("plain yogurt")])],
  butter: [way([of("sunflower oil", 0.75)], "For frying and for most cakes, not for pastry."), way([of("coconut oil")], "It sets when it is cold, as butter does.")],
  ghee: [way([of("butter")], "It browns sooner."), way([of("sunflower oil")])],
  egg: [way([{ item: "ground flaxseed", each: [1, "tbsp"] }, { item: "water", each: [3, "tbsp"] }], "To bind cakes and biscuits. Leave it for 5 minutes to thicken."), way([{ item: "mashed banana", each: [60, "g"] }], "In cakes. It tastes of banana.")],
  "self raising flour": SELF_RAISING, "self rising flour": SELF_RAISING,
  "baking powder": [way([of("baking soda", 0.25), of("cream of tartar", 0.5)])],
  "baking soda": [way([of("baking powder", 3)], "Leave out some of the salt.")], "bicarbonate of soda": [way([of("baking powder", 3)], "Leave out some of the salt.")],
  cornflour: STARCH, cornstarch: STARCH, "corn starch": STARCH,
  "brown sugar": [way([of("white sugar"), of("treacle", 1 / 16)], "Without treacle it is only a little less dark.")],
  "caster sugar": [way([of("granulated sugar")], "Grind it finer if you can.")],
  honey: [way([of("maple syrup")])], "maple syrup": [way([of("honey", 0.75)], "Honey is sweeter.")],
  breadcrumb: [way([of("crushed crackers")]), way([of("rolled oats")], "To bind, more than to coat.")], panko: [way([of("breadcrumbs")])],
  "lemon juice": [way([of("lime juice")]), way([of("white wine vinegar", 0.5)])], "lime juice": [way([of("lemon juice")])],
  "white wine": [way([of("chicken stock")], "Add a few drops of vinegar or lemon."), way([of("vegetable stock")], "Add a few drops of vinegar or lemon.")], "red wine": [way([of("beef stock")], "Add a few drops of vinegar."), way([of("vegetable stock")], "Add a few drops of vinegar.")],
  "white wine vinegar": [way([of("cider vinegar")]), way([of("lemon juice")])], "red wine vinegar": [way([of("cider vinegar")])], "rice vinegar": [way([of("cider vinegar"), { item: "sugar" }], "A pinch of sugar makes it as mild.")],
  "soy sauce": [way([of("tamari")])], "fish sauce": [way([of("soy sauce")], "Add a squeeze of lime.")],
  "tomato puree": [way([of("ketchup")], "Leave out some of the sugar.")], "tomato paste": [way([of("ketchup")], "Leave out some of the sugar.")], passata: [way([of("tinned tomatoes")], "Blend them, or press them through a sieve.")],
  ricotta: [way([of("cottage cheese")])], mascarpone: [way([of("cream cheese")])], parmesan: [way([of("pecorino")], "It is saltier.")], paneer: [way([of("firm tofu")]), way([of("halloumi")], "It is saltier.")],
};
/** A word before the last ones that makes it another thing: peanut butter is not butter. */
const ANOTHER = new Set(["coconut", "oat", "soy", "soya", "almond", "rice", "cashew", "peanut", "nut", "apple", "cocoa", "shea", "condensed", "evaporated", "ice", "duck", "quail", "chocolate", "goat", "vegan", "clotted", "lemon", "bean", "non", "powdered", "dried", "ground", "salad", "hazelnut"]);
const GARLIC: Way[] = [way([{ item: "garlic powder", each: [1 / 8, "tsp"] }])];
const SPOONS: ReadonlySet<string> = new Set(["tsp", "tbsp", "cup"]);

function waysFor(i: Pick<IngredientOut, "item" | "unit">): Way[] {
  const all = foodWords(i.item.replace(/^fresh(?:ly)? /i, "")), words = all.length > 1 && all.at(-1) === "leaf" ? all.slice(0, -1) : all;
  for (let len = Math.min(3, words.length); len > 0; len--) {
    const name = words.slice(-len).join(" "), before = words.slice(0, -len);
    if (before.some((w) => ANOTHER.has(w))) continue;
    if (Object.hasOwn(WAYS, name)) return WAYS[name] ?? [];
    // "1 tsp oregano" is dried already.
    if (len === 1 && LEAVES.includes(name)) return i.unit === "tsp" && !/^fresh/i.test(i.item) ? [] : [{ parts: [of(`dried ${name}`, 1 / 3)], note: "Add it earlier, so that it softens.", spoons: true }];
    if (name === "ginger") return [{ parts: [of("ground ginger", 1 / 12)], spoons: true }];
    if (name === "garlic" && i.unit === "clove") return GARLIC;
  }
  return [];
}

export interface Swap { /** "250 ml milk and 16 ml lemon juice". */ text: string; items: string[]; note: string }

function partText(p: Part, i: Pick<IngredientOut, "amount" | "unit">, spoons: boolean): string {
  const { amount, unit } = i;
  const said = (by: number, from: UnitId | undefined): string => { const t = scaleAmount(amount ?? { min: 1 }, from, by); return `${amountText(t.amount, t.unit)} ${p.item}`; };
  if (!amount) return p.item;
  if (p.each) return unit && unit !== "clove" ? p.item : said(p.each[0], p.each[1]);
  if (p.flour) { const cups = unit === "cup" ? 1 : unit === "g" ? 1 / 120 : unit === "kg" ? 1000 / 120 : unit === "oz" ? 28.35 / 120 : 0; return cups ? said(p.flour * cups, "tsp") : p.item; }
  if (p.by === undefined || (spoons && !SPOONS.has(unit ?? ""))) return p.item;
  return said(p.by, unit ?? undefined);
}

/** What can stand in for one thing of a dish, the usual way first. `avoid`: what the person leaves out. */
export function swapsFor(i: IngredientOut, avoid: readonly string[] = []): Swap[] {
  if (i.heading) return [];
  return waysFor(i).flatMap((w) => {
    const items = w.parts.map((p) => p.item);
    if (avoid.length && namedIn(avoid, { name: "", ingredients: items }).length) return [];
    return [{ text: w.parts.map((p) => partText(p, i, !!w.spoons)).join(" and "), items, note: w.note ?? "" }];
  });
}
/** Whether anything of a dish has a swap, before it is known what they leave out. */
export const hasSwaps = (all: readonly IngredientOut[]): boolean => all.some((i) => !i.heading && waysFor(i).length > 0);
