// Which category a new entry probably belongs to: what the person chose for the same words before, else a short list of
// common words, else Other. Pure.
import { BUILT_IN, OTHER, type Category, type Entry } from "./book";

/** Common words by category id. Whole words only, plurals included. */
const WORDS: Record<string, string> = {
  food: "food lunch dinner breakfast brunch supper snack coffee tea chai cafe latte espresso cappuccino juice water milk bread bakery cake pizza burger sandwich sushi curry noodles biryani dosa thali groceries grocery supermarket market vegetables veggies fruit meat fish eggs rice kirana restaurant takeaway takeout delivery canteen beer wine pub bar swiggy zomato tesco lidl aldi",
  transport: "transport bus train metro tube subway tram taxi cab auto rickshaw uber ola lyft bolt fuel petrol diesel gas parking toll ferry bike scooter mechanic tyre tyres tires",
  home: "home rent mortgage maintenance plumber electrician furniture ikea cleaning cleaner maid detergent bulb paint garden repair repairs",
  bills: "bill electricity power internet wifi broadband phone mobile recharge insurance tax taxes council sewage heating subscription bank fee fees loan emi",
  health: "health doctor dentist pharmacy medicine medicines chemist hospital clinic gym yoga physio glasses vitamins tablets haircut",
  fun: "fun movie movies cinema film concert game games netflix spotify theatre theater museum party book books hobby zoo",
  shopping: "shopping clothes shoes shirt jeans dress jacket amazon flipkart electronics laptop headphones charger bag",
  travel: "travel hotel hostel flight flights airbnb visa passport luggage airport holiday",
  gifts: "gift gifts present flowers donation charity birthday wedding",
};
const BY_WORD = new Map(Object.entries(WORDS).flatMap(([cat, words]) => words.split(" ").map((w) => [w, cat] as const)));

/** The words that say what something is: lower case, without accents, numbers or marks. */
function wordsOf(text: string): string[] {
  return (text.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? []).filter((w) => !/^\d+$/.test(w));
}

/** Two descriptions of the same shop: "TESCO STORES 3021" and "Tesco Stores 4410". */
export const sameWords = (a: string, b: string): boolean => { const key = wordsOf(a).join(" "); return key !== "" && key === wordsOf(b).join(" "); };

/** What was chosen before: the words, and the category's id. Newest first, each set of words once. */
export type Learned = [words: string, cat: string][];
const LEARNED_MAX = 600;

export function learn(entries: readonly Entry[]): Learned {
  const seen = new Map<string, string>();
  for (const e of [...entries].sort((a, b) => b.at - a.at)) {
    const key = wordsOf(e.what).join(" ");
    if (key && !seen.has(key)) seen.set(key, e.cat);
    if (seen.size >= LEARNED_MAX) break;
  }
  return [...seen];
}

/** The category the person chose for exactly these words before, if it is still in use. */
export function chosenBefore(what: string, learned: Learned, categories: readonly Category[]): string | undefined {
  const key = wordsOf(what).join(" "), cat = key ? learned.find(([k]) => k === key)?.[1] : undefined;
  return categories.some((c) => c.id === cat && !c.hidden) ? cat : undefined;
}

const within = (few: readonly string[], many: readonly string[]): boolean => few.every((w) => many.includes(w));

/**
 * The category's id. The person's own choice counts for the same words, then for an earlier description that holds all of
 * these words or that these words hold ("uber" after "uber airport"): the one with the most words in common, the newest of those.
 */
export function guessCategory(what: string, learned: Learned, categories: readonly Category[]): string {
  const words = wordsOf(what);
  const usable = (id: string | undefined): id is string => id !== undefined && categories.some((c) => c.id === id && !c.hidden);
  if (!words.length) return OTHER;
  const same = chosenBefore(what, learned, categories);
  if (same) return same;
  let best: { cat: string; shared: number } | null = null;
  for (const [k, cat] of learned) {
    const other = k.split(" ");
    if (!within(other, words) && !within(words, other)) continue;
    const shared = Math.min(other.length, words.length);
    if (usable(cat) && (!best || shared > best.shared)) best = { cat, shared };
  }
  if (best) return best.cat;
  // A category the person named whose name is in the text, then the common words.
  const named = categories.find((c) => !c.hidden && !BUILT_IN.some((b) => b.name === c.name) && wordsOf(c.name).length > 0 && within(wordsOf(c.name), words));
  if (named) return named.id;
  const common = words.map((w) => BY_WORD.get(w) ?? BY_WORD.get(w.replace(/s$/, ""))).find(usable);
  return common ?? OTHER;
}
