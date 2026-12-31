// A small sense of food words: which part of a shop a thing is in, one and many of a word, and which words of an ingredient
// only say how it is cut or how big it is. Pure, and only ever a guess: the person can put a thing in another group.

export const GROUPS = [
  { id: "veg", name: "Vegetables and fruit" },
  { id: "dairy", name: "Dairy and eggs" },
  { id: "grain", name: "Bread and grains" },
  { id: "meat", name: "Meat and fish" },
  { id: "spice", name: "Spices and basics" },
  { id: "home", name: "Household" },
  { id: "other", name: "Other" },
] as const;
export type GroupId = (typeof GROUPS)[number]["id"];

export const isGroup = (v: unknown): v is GroupId => GROUPS.some((g) => g.id === v);
export const groupName = (id: GroupId): string => GROUPS.find((g) => g.id === id)?.name ?? "Other";

/** Words in the singular, with commas between. A longer entry wins over a shorter one, and the last word of a name over the first. */
const FOOD: Record<Exclude<GroupId, "other">, string> = {
  veg: `onion, shallot, scallion, leek, garlic, ginger, turmeric root, tomato, potato, sweet potato, yam, carrot, beetroot, beet, radish, daikon, mooli, turnip, swede, parsnip, celeriac, celery, fennel, fennel bulb,
    cucumber, courgette, zucchini, squash, butternut squash, pumpkin, aubergine, eggplant, brinjal, baingan, okra, bhindi, bell pepper, red pepper, green pepper, yellow pepper, orange pepper, pepper pointed, capsicum,
    chilli, chili, chile, green chilli, red chilli, jalapeno, jalapeño, broccoli, cauliflower, gobi, cabbage, sprout, bean sprout, kale, spinach, palak, chard, lettuce, rocket, arugula, watercress, salad, salad leaf, pak choi, bok choy,
    asparagus, artichoke, green bean, runner bean, french bean, pea, frozen pea, mangetout, sugar snap, sweetcorn, corn, corn cob, mushroom, avocado, olive, herb, coriander, cilantro, coriander leaf, parsley, basil, mint, mint leaf, dill, chive, thyme, rosemary, sage, tarragon,
    curry leaf, methi leaf, fenugreek leaf, lemongrass, leaf, lemon, lemon juice, lemon zest, lime, lime juice, orange, orange zest, clementine, mandarin, grapefruit, apple, pear, banana, plantain, grape, melon, watermelon, mango, papaya, pineapple, kiwi, peach, nectarine, plum, apricot, cherry,
    strawberry, raspberry, blueberry, blackberry, berry, cranberry, pomegranate, fig, date, guava, lychee, passion fruit, fruit, vegetable, veg, green, tamarind, drumstick, bitter gourd, gourd, karela, lauki, arbi, cassava, rhubarb, coconut, spring onion, seaweed`,
  dairy: `milk, buttermilk, cream, sour cream, creme fraiche, crème fraîche, double cream, single cream, butter, ghee, yogurt, yoghurt, curd, dahi, labneh, kefir, cheese, cheddar, mozzarella, parmesan, feta, halloumi, ricotta, mascarpone, gruyere, gruyère, brie, goat cheese, cream cheese, cottage cheese, pecorino, gouda,
    paneer, khoya, tofu, tempeh, egg, egg yolk, egg white, margarine, custard, ice cream, soy milk, oat milk, almond milk`,
  grain: `bread, sourdough, baguette, bun, roll, bread roll, bagel, pitta, pita, naan, roti, chapati, paratha, tortilla, wrap, toast, croissant, crumpet, breadcrumb, panko, flour, atta, maida, besan, gram flour, cornflour, cornstarch, semolina, sooji, rava, rava idli, polenta, cornmeal, rice, basmati, poha, oat, porridge oat, granola, muesli, cereal,
    pasta, spaghetti, linguine, penne, fusilli, macaroni, tagliatelle, lasagne, lasagne sheet, orzo, gnocchi, noodle, vermicelli, couscous, bulgur, quinoa, barley, millet, ragi, buckwheat, farro, freekeh, cracker, lentil, dal, daal, dhal, toor dal, moong dal, chana dal, urad dal, masoor dal, chana, rajma, chickpea, bean, kidney bean, black bean, butter bean, haricot bean, cannellini bean, pinto bean, split pea, pastry, puff pastry, filo, dough, pizza base, dosa batter, papad, poppadom`,
  meat: `chicken, chicken breast, chicken thigh, turkey, duck, beef, steak, mince, minced beef, lamb, mutton, goat, pork, ham, bacon, pancetta, chorizo, sausage, salami, prosciutto, veal, liver, kebab, meat, meatball, rib, wing, breast, thigh, fish, salmon, tuna, cod, haddock, trout, mackerel, sardine, anchovy, sea bass, tilapia, rohu, pomfret, hilsa, prawn, shrimp, crab, lobster, mussel, clam, squid, octopus, scallop, seafood`,
  spice: `salt, pepper, black pepper, white pepper, peppercorn, oil, olive oil, vinegar, sugar, jaggery, honey, syrup, maple syrup, treacle, molasses, spice, cumin, coriander seed, coriander powder, ground coriander, turmeric, paprika, chilli powder, chili powder, chilli flake, chili flake, red chilli powder, cayenne, cayenne pepper, cinnamon, cardamom, clove, nutmeg, mace, saffron, star anise, allspice, garam masala, masala, curry powder, asafoetida, hing, fenugreek, kasuri methi, ajwain, nigella, sumac, zaatar, za'atar, oregano, mixed herb, dried herb, dried basil, dried thyme, dried mint, dried oregano, bay leaf, seed, mustard, mustard seed, sesame, sesame seed, poppy seed, fennel seed,
    powder, garlic powder, onion powder, ginger powder, ground ginger, stock, stock cube, vegetable stock, bouillon, broth, sauce, soy sauce, fish sauce, oyster sauce, hot sauce, ketchup, mayonnaise, mayo, tahini, miso, paste, tomato paste, tomato puree, tomato purée, puree, passata, tomato sauce, curry paste, ginger garlic paste, gochujang, harissa, pesto, pickle, jam, marmalade, peanut butter, almond butter, chutney,
    coconut milk, coconut cream, desiccated coconut, coconut oil, baking powder, baking soda, bicarbonate, bicarbonate of soda, soda, yeast, vanilla, vanilla extract, extract, essence, cocoa, cocoa powder, chocolate, chocolate chip, gelatine, gelatin, water, rose water, caper, nut, almond, cashew, walnut, pecan, pistachio, hazelnut, peanut, pine nut, raisin, sultana, currant, dried fruit, tea, coffee, sweetener, food colouring, lard, shortening`,
  home: `washing up liquid, dish soap, dishwasher tablet, soap, hand soap, detergent, laundry detergent, washing powder, fabric softener, bleach, cleaner, sponge, scourer, cloth, kitchen roll, kitchen paper, paper towel, toilet paper, toilet roll, tissue, napkin, foil, tin foil, aluminium foil, cling film, plastic wrap, baking paper, parchment, parchment paper, greaseproof paper, bin bag, bin liner, trash bag, garbage bag, freezer bag, sandwich bag,
    shampoo, conditioner, toothpaste, toothbrush, deodorant, razor, light bulb, battery, candle, match, lighter, nappy, diaper, wipe, plaster, cat food, dog food, pet food, cat litter`,
};

const GROUP_OF = new Map<string, GroupId>();
for (const [group, words] of Object.entries(FOOD) as [GroupId, string][]) for (const w of words.split(",")) GROUP_OF.set(w.trim().replace(/\s+/g, " "), group);

const wordsOf = (name: string): string[] => name.toLowerCase().match(/[\p{L}\p{M}\p{N}'’]+/gu) ?? [];

// ------------------------------------------------------------------ one and many

const ENDS_IN_VE = new Set(["olive", "clove", "chive", "endive"]);

/** One of a word: "tomatoes" is tomato, "leaves" is leaf. Only used to compare words and to say one of something known. */
function singular(word: string): string {
  const w = word.toLowerCase();
  if (w.length < 4 || !w.endsWith("s") || /(ss|us|is)$/.test(w) || GROUP_OF.has(w)) return word;
  const cut = (n: number, add = ""): string => word.slice(0, -n) + add;
  if (w === "chillies" || w === "chilies") return cut(2);
  if (w.endsWith("ies")) return w.length > 4 ? cut(3, "y") : cut(1);
  if (w.endsWith("ves") && !ENDS_IN_VE.has(w.slice(0, -1))) return cut(3, "f");
  return /(oes|ches|shes|xes|sses)$/.test(w) ? cut(2) : cut(1);
}

/** The words of a name, each as one of it: to look for a food in a line. */
export const foodWords = (name: string): string[] => wordsOf(name).map((w) => singular(w).toLowerCase());

function plural(word: string): string {
  const w = word.toLowerCase();
  if (w.endsWith("s")) return word;
  if (w === "leaf" || w === "loaf") return `${word.slice(0, -1)}ves`;
  if (/[^aeiou]y$/.test(w)) return `${word.slice(0, -1)}ies`;
  return word + (/(ch|sh|x|to|go|lli)$/.test(w) ? "es" : "s");
}

/** Words that end a name and are counted, though they are no food alone. */
const COUNTED = new Set(["yolk", "white", "stick", "fillet", "wedge", "floret", "cube", "half", "stalk", "slice", "piece"]);
/** Whether a plain "1 onion, 2 onions" is safe for this word: only for words we know. */
const known = (word: string): boolean => { const one = singular(word).toLowerCase(); return GROUP_OF.has(one) || COUNTED.has(one); };

/** A counted thing for its number: "onion" and 3 is "onions". Words we do not know stay as they were written. */
export function countWord(item: string, n: number): string {
  const at = /[\p{L}\p{M}]+$/u.exec(item);
  if (!at || !known(at[0]) || /\bor\b/.test(item)) return item;
  return item.slice(0, at.index) + (n > 1 ? plural(singular(at[0])) : singular(at[0]));
}

/** A name inside a sentence: "Onion" is "onion", and a name we do not know keeps its capital. */
export function inSentence(name: string): string {
  const first = /^\p{Lu}[\p{Ll}\p{M}]+/u.exec(name)?.[0];
  return first && (known(first) || LEADING.test(`${first} `)) ? name.charAt(0).toLowerCase() + name.slice(1) : name;
}

// ------------------------------------------------------------------ what to buy

/** Words that say the size, state or cut of a thing, not what to buy. */
const HOW = "boneless|skinless|extra|very|large|medium|medium-sized|small|big|good|ripe|fresh|freshly|finely|roughly|coarsely|thinly|thickly|lightly|chopped|sliced|diced|minced|grated|crushed|peeled|cubed|shredded|torn|halved|quartered|beaten|melted|softened|cooked|boiled|washed|drained|heaped|level|cold|warm|hot|lukewarm|boiling";
const LEADING = new RegExp(`^(?:(?:${HOW})[\\s,]+(?:and\\s+)?)+`, "i");
/** "minced beef" and "chopped tomatoes" from a tin are things of their own. */
const OWN = /^(minced (beef|lamb|pork|chicken|turkey|meat)|(chopped|crushed) tomatoes|cooked (ham|chicken|rice|beetroot|prawns)|shredded wheat|hot sauce|hot dog)/i;

/** What to look for in the shop: "large ripe tomatoes" is "tomatoes", "freshly ground black pepper" is "black pepper". */
export function shopName(item: string): string {
  const bare = item.replace(/\bfreshly ground\b\s*/i, "");
  const name = OWN.test(bare) ? bare : bare.replace(LEADING, "");
  return (name || item).trim();
}

/** Other names of one thing in the shop, so that two recipes from two countries do not put it on the list twice. Only names that mean
 *  the same everywhere: "red pepper" can be a vegetable or a spice, so it is not here. */
const ALIKE: Record<string, string> = Object.fromEntries(Object.entries({
  coriander: "cilantro, coriander leaf, cilantro leaf", "spring onion": "scallion, green onion", aubergine: "eggplant, brinjal, baingan", courgette: "zucchini", "bell pepper": "capsicum",
  chilli: "chili, chile", "red chilli": "red chili, red chile", "green chilli": "green chili, green chile", "chilli powder": "chili powder", "chilli flake": "chili flake", yogurt: "yoghurt", prawn: "shrimp",
  chickpea: "garbanzo, garbanzo bean", cornflour: "cornstarch, corn starch", rocket: "arugula", "plain flour": "all purpose flour", "soy sauce": "soya sauce", garlic: "garlic clove", beetroot: "beet",
  "ground cumin": "cumin powder", "ground coriander": "coriander powder", turmeric: "ground turmeric, turmeric powder",
}).flatMap(([one, others]) => others.split(", ").map((o) => [o, one])));
export const alike = (key: string): string => (Object.hasOwn(ALIKE, key) ? ALIKE[key] as string : key);

/** Remembers what `work` made of a text. The same few foods are asked for again and again, by every dish and for every thing at home. */
export function kept<T>(work: (text: string) => T, most = 5000): (text: string) => T {
  const had = new Map<string, T>();
  return (text) => {
    const was = had.get(text);
    if (was !== undefined) return was;
    if (had.size >= most) had.clear();
    const made = work(text);
    had.set(text, made);
    return made;
  };
}

/** Two names with one key are one thing on the list: "Onions" and "onion", "Cilantro" and "coriander". */
export const foodKey = kept((name: string): string => {
  const words = wordsOf(shopName(name));
  const last = words.pop();
  return last ? alike([...words, singular(last)].join(" ")) : name.trim().toLowerCase();
});

/** "tinned tomatoes", "canned black beans", "beans in a tin". */
const IN_TIN = /^(?:\S+ )?(?:tinned|canned|jarred)\b|\bin a (?:tin|can|jar)$/i;

/** The part of the shop: the longest known words win, then the ones nearest to the end of the name. */
export function guessGroup(name: string, inTin = false): GroupId {
  const words = wordsOf(name).map((w) => singular(w));
  // "400 g tinned tomatoes" says it in the name.
  if (IN_TIN.test(name)) inTin = true;
  for (let len = Math.min(4, words.length); len > 0; len--) {
    for (let end = words.length; end >= len; end--) {
      const hit = GROUP_OF.get(words.slice(end - len, end).join(" "));
      // Tomatoes, beans or fish in a tin are on the shelf with the basics.
      if (hit) return inTin && hit !== "home" ? "spice" : hit;
    }
  }
  return inTin ? "spice" : "other";
}

// ------------------------------------------------------------------ always at home

/** Words before salt, water or oil that do not make it another thing to buy. */
const SAME = /^(sea|table|rock|kosher|flaky|fine|coarse|cooking|vegetable|sunflower|rapeseed|canola|olive|virgin|neutral|tap|cold|iced|ice|warm|hot|lukewarm|boiling)$/;

/** Whether something is one of the basics the person always has: itself, or a plain kind of it ("sea salt", "olive oil"). */
export function isBasic(name: string, basics: readonly string[]): boolean {
  const key = foodKey(name);
  return basics.some((b) => {
    const basic = foodKey(b);
    if (key === basic) return true;
    if (!key.endsWith(` ${basic}`)) return false;
    return key.slice(0, -basic.length).trim().split(" ").every((w) => SAME.test(w) || w === "extra");
  });
}

/** An ingredient that names two things of which one is a basic, taken apart: "salt and pepper". */
export function apart(name: string, basics: readonly string[]): string[] {
  const parts = name.split(/\s+(?:and|&)\s+/i);
  return parts.length > 1 && parts.some((p) => isBasic(p, basics)) ? parts : [name];
}
