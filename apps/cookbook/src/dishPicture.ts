// A picture for a dish, from the words of its name: a soup, a salad, something with eggs. Anything else is a pot, in a colour of its own.
import { type KindPicture, toneOf } from "@mini/kit";
import { cakeGlyph, coffeeGlyph, eggGlyph, leafGlyph, potGlyph, saladGlyph, soupGlyph, utensilsGlyph } from "@mini/kit/src/parts/homeGlyphs";

const WORDS: readonly [glyph: string, words: string][] = [
  [cakeGlyph, "cake pie tart brownie cookies pudding dessert halwa kheer payasam sweet pancakes"],
  [soupGlyph, "soup stew dal daal curry sambar rasam broth ramen chilli chili korma masala"],
  [saladGlyph, "salad slaw raita bowl"],
  [eggGlyph, "egg eggs omelette omelet frittata bhurji"],
  [coffeeGlyph, "coffee tea chai smoothie lassi juice shake"],
  [leafGlyph, "vegetable vegetables greens spinach palak beans sabzi poriyal"],
  [utensilsGlyph, "pasta spaghetti noodles pizza burger sandwich toast tacos rice biryani pulao dosa idli roti paratha fry"],
];
const BY_WORD = new Map(WORDS.flatMap(([glyph, words]) => words.split(" ").map((w) => [w, glyph] as const)));

export function dishPicture(name: string): KindPicture {
  const said = name.toLowerCase().match(/\p{L}+/gu) ?? [];
  return { glyph: said.map((w) => BY_WORD.get(w)).find(Boolean) ?? potGlyph, tone: toneOf(name) };
}
