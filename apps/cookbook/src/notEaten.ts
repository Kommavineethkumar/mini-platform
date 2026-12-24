// What the people of a team workspace or project do not eat, and which dishes have it: the rules, without a page or a room.
//
// The room "eaters" holds one entry for each person who wrote something down, `n:<person>`. Only that person's own word counts, so
// nobody can say it for someone else. Nobody is asked why. A match is found by words, so it can miss one: the app says when it
// found something, and never that a dish is fine for anyone.
import type { Dinner } from "./dinners";
import { type Dish, flat, oneLine } from "./dish";
import { foodWords } from "./food";
import { readIngredient } from "./ingredient";
import { listed } from "./sentences";
import { cleanName, type Person } from "./shared";

export const EATERS = "eaters";
export const WORDS_MAX = 20;
export const WORD_MAX = 40;
const NAME_MAX = 200;

export interface EaterValue { name: string; words: string[] }
export interface EaterEntry { id: string; value: EaterValue; by: string; at: number }
export type EaterOp = { op: "set"; id: string; value: EaterValue } | { op: "del"; id: string };
export interface Eater extends Person { words: string[] }

export const eaterKey = (person: string): string => `n:${person}`;

/** For the room: why a value is not one of ours, or null. */
export function eaterProblem(id: string, v: unknown): string | null {
  if (!/^n:.{1,200}$/.test(id)) return "id";
  const { name, words } = (v ?? {}) as Partial<EaterValue>;
  if (typeof name !== "string" || name.length > NAME_MAX) return "name";
  return Array.isArray(words) && words.length > 0 && words.length <= WORDS_MAX && words.every((w) => typeof w === "string" && w.trim() && w.length <= WORD_MAX) ? null : "words";
}

export const readEaters = (entries: readonly EaterEntry[]): Eater[] =>
  entries.filter((e) => e.id === eaterKey(e.by)).map((e) => ({ id: e.by, name: cleanName(e.value.name), words: e.value.words.map(cleanName) })).sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));

/** Words that say how someone eats. What that leaves out differs from person to person, so it is for them to say. */
const WAYS = new Set(["vegetarian", "veggie", "vegan", "pescatarian", "halal", "kosher", "jain", "keto", "coeliac", "celiac", "diabetic"]);
/** What was typed, one word or name each. Throws what the person can put right. */
export function readWords(text: string): string[] {
  const seen = new Set<string>();
  const words = text.split(/[,;\n]/).map((w) => cleanWord(w)).filter((w) => { const k = flat(w); if (!w || seen.has(k)) return false; seen.add(k); return true; });
  const way = words.find((w) => WAYS.has(flat(w))), long = words.find((w) => w.length > WORD_MAX);
  if (way) throw new Error(`Mini looks for foods. In place of “${way}”, write what you do not eat, like meat, fish.`);
  if (long) throw new Error(`Keep each one to ${WORD_MAX} characters, with commas between them.`);
  if (words.length > WORDS_MAX) throw new Error(`You can write down up to ${WORDS_MAX}. A group like meat or nuts counts as one.`);
  return words;
}
const cleanWord = (w: string): string => oneLine(w).replace(/[.!]+$/, "").replace(/^(?:and|no|any)\s+/i, "");
/** The same for foods as an assistant passes them on: "peanut allergy" and "allergic to peanuts" are about peanuts. Without this they would match nothing. */
export const readFoods = (said: readonly string[]): string[] => readWords(said.join(",").split(/[,;\n]/).map((w) => cleanWord(w).replace(/^(?:(?:i am|i'm|is) )?(?:(?:severely|very|mildly) )?(?:allergic|intolerant) to (?:any |all )?/i, "").replace(/(?:[\s-]+(?:allergy|allergies|allergic|intolerance|intolerant|free))+$/i, "")).join(","));

// ------------------------------------------------------------------ groups

const POULTRY = "chicken, turkey, duck, goose, quail, poultry";
const PORK = "pork, ham, bacon, pancetta, chorizo, salami, prosciutto, gammon, lardon, lard, guanciale, nduja, pepperoni, mortadella";
const BEEF = "beef, steak, veal, oxtail, brisket, bresaola, pastrami, mince, hamburger";
const FISH = "fish, salmon, tuna, cod, haddock, mackerel, sardine, anchovy, trout, tilapia, sea bass, bass, halibut, sole, herring, hake, pollock, pollack, monkfish, swordfish, rohu, hilsa, pomfret, caviar, roe, bonito, worcestershire sauce";
const SHELLFISH = "shellfish, prawn, shrimp, crab, lobster, crayfish, langoustine, mussel, clam, oyster, scallop, squid, calamari, octopus, cockle, scampi";
/** What a group is made of. A person who writes the group means all of these; one who writes "salmon" means salmon. */
const KINDS: Record<string, string> = {
  meat: `meat, ${POULTRY}, ${PORK}, ${BEEF}, lamb, mutton, goat, venison, rabbit, sausage, meatball, kebab, liver, kidney, keema, hot dog, burger, gelatine, gelatin`,
  "red meat": `red meat, ${BEEF}, ${PORK}, lamb, mutton, goat, venison, keema`,
  poultry: POULTRY, pork: PORK, beef: BEEF, fish: FISH, shellfish: SHELLFISH, seafood: `seafood, ${FISH}, ${SHELLFISH}`,
  nut: "nut, almond, cashew, walnut, pistachio, hazelnut, pecan, macadamia, brazil nut, peanut, groundnut, marzipan, praline, frangipane, nutella, satay, pesto",
  peanut: "peanut, groundnut, satay",
  dairy: "dairy, milk, buttermilk, cream, creme fraiche, butter, ghee, yogurt, yoghurt, curd, dahi, raita, lassi, labneh, kefir, cheese, cheddar, mozzarella, parmesan, pecorino, feta, halloumi, ricotta, mascarpone, gruyere, brie, camembert, gouda, paneer, khoya, whey, custard, bechamel",
  cheese: "cheese, cheddar, mozzarella, parmesan, pecorino, feta, halloumi, ricotta, mascarpone, gruyere, brie, camembert, gouda, paneer",
  egg: "egg, mayonnaise, mayo, aioli, meringue, omelette, omelet, frittata, custard",
  gluten: "gluten, wheat, flour, bread, breadcrumb, panko, pasta, spaghetti, linguine, penne, fusilli, macaroni, tagliatelle, lasagne, lasagna, orzo, gnocchi, noodle, ramen, udon, vermicelli, couscous, bulgur, barley, rye, spelt, farro, freekeh, seitan, semolina, sooji, suji, rava, atta, maida, naan, roti, chapati, paratha, puri, pitta, pita, bagel, baguette, bun, brioche, sourdough, croissant, crouton, cracker, biscuit, tortilla, wrap, pastry, filo, pizza, beer, soy sauce",
  alcohol: "alcohol, wine, beer, cider, brandy, rum, vodka, whisky, whiskey, sherry, port, vermouth, marsala, mirin, sake, liqueur, bourbon",
  soy: "soy, soya, tofu, tempeh, edamame, miso, tamari", sesame: "sesame, tahini, hummus, houmous, halva",
  lentil: "lentil, dal, daal, dhal", coriander: "coriander, cilantro", aubergine: "aubergine, eggplant, brinjal, baingan", courgette: "courgette, zucchini", chilli: "chilli, chili, chile, jalapeno, cayenne", prawn: "prawn, shrimp, scampi",
};
const SAME: Record<string, string> = {
  lactose: "dairy", "dairy product": "dairy", "milk product": "dairy", wheat: "gluten", "tree nut": "nut", groundnut: "peanut", soya: "soy", cilantro: "coriander", eggplant: "aubergine", brinjal: "aubergine", zucchini: "courgette", chili: "chilli", chile: "chilli", shrimp: "prawn", dal: "lentil",
};
/** Names in which a word is not what it is alone. The words before the bar still count, those after it do not: "coconut |milk". */
const NOT = `coconut |milk, coconut |cream, coconut |yogurt, coconut |yoghurt, coconut |butter, coconut |flour, almond |milk, oat |milk, soy |milk, soya |milk, rice |milk, cashew |milk, hazelnut |milk, cashew |cream, oat |cream, soy |cream, soya |cream, soy |yogurt, soya |yoghurt,
  peanut |butter, almond |butter, cashew |butter, nut |butter, cocoa |butter, shea |butter, apple |butter, |butter bean, |butter lettuce, |cream of tartar, |cream cracker,
  rice |flour, corn |flour, gram |flour, chickpea |flour, almond |flour, tapioca |flour, potato |flour, buckwheat |flour, millet |flour, jowar |flour, bajra |flour, ragi |flour, urad |flour, besan |flour, rice |noodle, glass |noodle, konjac |noodle, rice |vermicelli, rice |paper, corn |tortilla, rice |cracker, jowar |roti, bajra |roti, ragi |roti, rice |wrap,
  |oyster mushroom, |beef tomato, |goat cheese, |goat milk, |goat curd, |duck egg, |quail egg, |goose egg, |chicken of the woods, |crab apple, |port salut, |kidney bean, |hamburger bun, |burger bun, |hot dog bun, bean |burger, mushroom |burger, halloumi |burger, paneer |burger, bean |curd, lemon |curd, soy |mince, soya |mince, quorn |mince,
  black |pepper, white |pepper, cayenne |pepper, sweet |potato, |olive oil, |sugar snap, |wine vinegar, |cider vinegar, ginger |beer, root |beer, vanilla |bean, coffee |bean`
  .split(",").map((phrase) => { const [before = "", after = ""] = phrase.trim().split("|"), whole = oneLine(before + after).split(" "), kept = oneLine(before) ? oneLine(before).split(" ").length : 0; return { whole, from: kept, to: kept ? whole.length : 1 }; });
/** "Vegan sausage": the words after it are not what they say. */
const INSTEAD: Record<string, readonly string[]> = {
  vegan: ["meat", "seafood", "dairy", "egg"], "plant based": ["meat", "seafood", "dairy", "egg"], vegetarian: ["meat", "seafood"], veggie: ["meat", "seafood"], meatless: ["meat"], eggless: ["egg"],
};

/** Each word as one of it and without accents. */
const plain = (s: string): string[] => foodWords(flat(s)).map((w) => w.replace(/^(roti|chapati|puri)s$/, "$1"));
const list = (words: string): string[][] => words.split(",").map((w) => plain(w));
const TERMS = new Map(Object.entries(KINDS).map(([kind, words]) => [kind, list(words)]));
const one = (word: string): string => plain(word).join(" ");
const at = (words: readonly string[], term: readonly string[]): number => (term.length ? words.findIndex((_, i) => term.every((t, n) => words[i + n] === t)) : -1);

/** The words of one line, with those that are something else taken out, and the groups it says it is without. */
function readLine(line: string): { words: string[]; bare: string[]; without: Set<string> } {
  const words = plain(line), bare = [...words], without = new Set<string>(), joined = ` ${words.join(" ")} `;
  for (const n of NOT) for (let i = 0; i < words.length; i++) if (n.whole.every((w, k) => words[i + k] === w)) bare.fill("", i + n.from, Math.min(i + n.to, bare.length));
  words.forEach((w, i) => {
    const next = words[i + 1];
    if (w === "free" && i && next !== "range") without.add(words[i - 1] as string);
    if (w === "without" && next) without.add(next);
  });
  for (const [way, kinds] of Object.entries(INSTEAD)) if (joined.includes(` ${way} `)) for (const k of kinds) without.add(k);
  return { words, bare, without };
}
type Read = ReturnType<typeof readLine>;

function has({ words, bare, without }: Read, word: string): boolean {
  const said = one(word), kind = SAME[said] ?? said, terms = TERMS.get(kind) ?? [said.split(" ")];
  // A line without a whole group is without each part of it: "dairy free cheese".
  const free = [...without].flatMap((k) => [k, ...(TERMS.get(k) ?? []).map((t) => t.join(" "))]);
  return !free.includes(said) && !free.includes(kind) && terms.some((t) => !free.includes(t.join(" ")) && (at(bare, t) >= 0 || (t.length > 1 && at(words, t) >= 0)));
}

// ------------------------------------------------------------------ in a dish

export interface Clash extends Person { /** Which of their words, as they wrote them. */ words: string[] }
export interface Food { name: string; /** What it is made of, one thing each. */ items: readonly string[] }

/** The lines of a dish that name something to eat. */
export const foodsIn = (ingredients: readonly string[]): string[] => ingredients.map(readIngredient).filter((i) => !i.head).map((i) => i.text);

/** Who does not eat something in it. The name counts too: a dinner can be only a name. */
export function clashes(eaters: readonly Eater[], food: Food): Clash[] {
  if (!eaters.length) return [];
  const lines = [food.name, ...food.items].map(readLine);
  return eaters.flatMap((e) => { const words = e.words.filter((w) => lines.some((l) => has(l, w))); return words.length ? [{ id: e.id, name: e.name, words }] : []; });
}

type Written = Partial<Pick<Dish, "ingredients" | "steps" | "tags" | "notes">>;
/** Everything that was written of a dish besides its name. Missing a food costs more than leaving out a dish too many. */
export const wordsIn = (d: Written): string[] => [...(d.ingredients ?? []), ...(d.steps ?? []), ...(d.tags ?? []), ...(d.notes ?? "").split("\n")];
/** Which of these foods a dish names, as the person wrote them. */
export const namedIn = (foods: readonly string[], d: Written & { name: string }): string[] => clashes([{ id: "", name: "", words: [...foods] }], { name: d.name, items: wordsIn(d) })[0]?.words ?? [];

/** "nuts", "nuts or eggs" */
const either = (words: readonly string[]): string => (words.length < 2 ? words.join("") : `${words.slice(0, -1).join(", ")} or ${words.at(-1)}`);
const small = (w: string): string => (/^\p{Lu}[\p{Ll}\p{M} ]+$/u.test(w) ? w.charAt(0).toLowerCase() + w.slice(1) : w);
/** "Ben does not eat nuts" */
export const eaterText = (c: Pick<Clash, "id" | "name" | "words">, me: string): string => `${c.id === me ? "You do" : `${c.name} does`} not eat ${either(c.words.map(small))}`;
/** Everyone in one short line, the person themselves first. */
export function clashText(all: readonly Clash[], me: string): string {
  const [a, b, ...rest] = [...all.filter((c) => c.id === me), ...all.filter((c) => c.id !== me)];
  if (!a) return "";
  return !b ? eaterText(a, me) : rest.length ? `${all.length} people do not eat something in it` : `${eaterText(a, me)}, ${eaterText(b, me).replace(/^You/, "you")}`;
}

/** The line for a dish someone is about to plan, or "". */
export type NotFor = (food: Food) => string;
/** For one's own week, with the foods to leave out there: "Names nuts". */
export const namedText = (foods: readonly string[]): NotFor => ({ name, items }) => { const names = namedIn(foods, { name, ingredients: [...items] }); return names.length ? `Names ${listed(names)}` : ""; };
/** The same for a dinner on the shared week. Whoever said they are not in for it is left out. */
export function dinnerClashes(eaters: readonly Eater[], { name, dish, eats }: Pick<Dinner, "name" | "dish" | "eats">): Clash[] {
  return clashes(eaters.filter((e) => !eats.no.some((p) => p.id === e.id)), { name, items: foodsIn(dish?.ingredients ?? []) });
}
