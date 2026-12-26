// What a cost was for, in a few plain kinds: what the person chose for it, else what they chose for the same words in this group, else a
// short list of common words, else Other. A guess is never stored, so a better one later changes nothing that was kept. Pure.

export const KINDS = ["food", "groceries", "stay", "transport", "home", "fun", "other"] as const;
export type Kind = (typeof KINDS)[number];
export const KIND_NAMES: Record<Kind, string> = { food: "Food and drinks", groceries: "Groceries", stay: "Places to stay", transport: "Getting around", home: "Home and bills", fun: "Fun", other: "Other" };
export const isKind = (v: unknown): v is Kind => KINDS.some((k) => k === v);
/** As it may be stored. One this version does not know, from a later one, is kept and counts as not chosen. */
export const isStoredKind = (v: unknown): v is string => typeof v === "string" && /^[a-z]{1,20}$/.test(v);

/** Whole words only, plurals included. Words that could mean two of them, like gas, tickets or bill, are left out. */
const WORDS: Record<Exclude<Kind, "other">, string> = {
  food: "food lunch dinner breakfast brunch supper snack coffee tea chai cafe latte espresso cappuccino juice bakery cake pizza burger sandwich sushi curry noodle ramen biryani dosa thali taco kebab restaurant takeaway takeout canteen beer wine drink cocktail pub bar icecream gelato bbq barbecue swiggy zomato deliveroo doordash",
  groceries: "grocery supermarket vegetable veggies fruit milk bread eggs kirana tesco lidl aldi rewe edeka carrefour sainsburys waitrose spar bigbasket blinkit",
  stay: "hotel hostel airbnb guesthouse homestay resort villa cottage cabin campsite camping accommodation lodge lodging",
  transport: "bus train metro subway tram taxi cab auto rickshaw uber ola lyft bolt fuel petrol diesel parking toll ferry flight car van scooter bike airport vignette",
  home: "rent mortgage maintenance plumber electrician electricity heating internet wifi broadband furniture ikea cleaning cleaner maid detergent bulb laundry repair",
  fun: "movie cinema film concert game museum theatre theater party zoo aquarium karaoke bowling spa ski skiing surfing snorkeling safari netflix spotify festival",
};
const BY_WORD = new Map(Object.entries(WORDS).flatMap(([kind, words]) => words.split(" ").map((w) => [w, kind as Kind] as const)));

const wordsOf = (text: string): string[] => (text.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase().replace(/['’]/g, "").match(/[\p{L}\p{N}]+/gu) ?? []).filter((w) => !/^\d+$/.test(w));
const keyOf = (what: string): string => wordsOf(what).join(" ");
const single = (w: string): string[] => [w, w.replace(/s$/, ""), w.replace(/es$/, ""), w.replace(/ies$/, "y")];

/** What the words alone say. Words of two kinds, as in “taxi to dinner”, say neither. */
export function guessKind(what: string): Kind {
  const found = new Set(wordsOf(what).flatMap((w) => single(w).flatMap((x) => BY_WORD.get(x) ?? []).slice(0, 1)));
  // “Food from the supermarket” is groceries.
  if (found.size === 2 && found.has("food") && found.has("groceries")) return "groceries";
  const [only] = found;
  return only && found.size === 1 ? only : "other";
}

interface Said { what: string; category?: string }
/** What was chosen before for the same words. `costs`: newest first, so the last choice counts. */
export function chosenIn(costs: readonly Said[]): ReadonlyMap<string, Kind> {
  const out = new Map<string, Kind>();
  for (const c of costs) { const key = keyOf(c.what); if (key && isKind(c.category) && !out.has(key)) out.set(key, c.category); }
  return out;
}
/** The kind of a cost that nobody chose one for. */
export const usualKind = (what: string, chosen: ReadonlyMap<string, Kind>): Kind => chosen.get(keyOf(what)) ?? guessKind(what);
export const kindOf = (c: Said, chosen: ReadonlyMap<string, Kind>): Kind => (isKind(c.category) ? c.category : usualKind(c.what, chosen));
