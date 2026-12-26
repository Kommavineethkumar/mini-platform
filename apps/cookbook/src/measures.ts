// A dish in the measures of one's own kitchen: metric (g, ml, °C) or American (cups, oz, °F). Only what is shown changes: the saved
// dish, and what is put on the shopping list, stay as written. A cup is turned into grams only for things whose weight is well known,
// and then it says "about". What cannot be told, like a cup of spinach or a pint, stays as it was written. Pure.
import { type Amount, amountText, friendly, NUMBER, readNumber, readUnit, roundMetric, type UnitId } from "./amount";
import type { DishOut, IngredientOut } from "./answers";
import { foodWords } from "./food";
import { readIngredient } from "./ingredient";

export type Measures = "metric" | "us";
export const isMeasures = (v: unknown): v is Measures => v === "metric" || v === "us";

const CUP_ML = 240, OZ_G = 28.35, FLOZ_ML = 29.57, SPOON_ML = 15, INCH_CM = 2.54;
/** Grams in an American cup. Null: it ends in a known word and is something else. */
const CUP_G: Record<string, number | null> = {
  flour: 120, "almond flour": null, "coconut flour": null, "chickpea flour": null, "gram flour": null, "rice flour": null, "corn flour": 120, cornflour: 120, cornstarch: 120, "corn starch": 120, sugar: 200, "brown sugar": 213, "icing sugar": 115,
  "powdered sugar": 115, "confectioner sugar": 115, butter: 227, "peanut butter": 270, "almond butter": null, "nut butter": null, "cashew butter": null, "apple butter": null, rice: 190, "cooked rice": null, "cauliflower rice": null, "puffed rice": null, "wild rice": null,
  "rolled oat": 90, "porridge oat": 90, cocoa: 85, "cocoa powder": 85, honey: 340, "golden syrup": 340, "maple syrup": 315, yogurt: 240, yoghurt: 240, "sour cream": 230, lentil: 200, "cooked lentil": null, "chocolate chip": 170, raisin: 150, sultana: 150,
};
const LIQUID = new Set(["water", "milk", "cream", "stock", "broth", "juice", "wine", "beer", "oil", "vinegar", "buttermilk", "passata", "coffee", "tea", "cider", "syrup"]);
const NOT_LIQUID = new Set(["ice cream", "sour cream", "whipped cream", "clotted cream"]);

const endsOf = (item: string): string[] => { const w = foodWords(item.replace(/['’]/g, "")); return [w.slice(-2).join(" "), w.at(-1) ?? ""]; };
function cupWeight(item: string): number | null { for (const name of endsOf(item)) if (Object.hasOwn(CUP_G, name)) return CUP_G[name] ?? null; return null; }
const isLiquid = (item: string): boolean => { const [two = "", one = ""] = endsOf(item); return !NOT_LIQUID.has(two) && LIQUID.has(one); };

// ------------------------------------------------------------------ one amount

interface Turned { amount: Amount; unit: UnitId; /** It is a weight for a volume, or the other way round. */ about?: true }
const each = (a: Amount, by: number, round: (n: number) => number): Amount => { const min = round(a.min * by), max = a.max === undefined ? min : round(a.max * by); return max > min ? { min, max } : { min }; };
const near = (n: number, close = 0.05): boolean => Math.abs(friendly(n) - n) <= n * close;
const metric = (a: Amount, by: number, small: "g" | "ml"): Turned =>
  roundMetric(a.min * by) >= 1000 ? { amount: each(a, by, (n) => roundMetric(n) / 1000), unit: small === "g" ? "kg" : "l" } : { amount: each(a, by, roundMetric), unit: small };
const GRAMS: Partial<Record<UnitId, number>> = { g: 1, kg: 1000 }, MILLILITRES: Partial<Record<UnitId, number>> = { ml: 1, cl: 10, dl: 100, l: 1000 };

function ounces(a: Amount, grams: number): Turned | null {
  const oz = (a.min * grams) / OZ_G;
  // Under a quarter of an ounce no kitchen scale helps: it stays in grams.
  if (oz < 0.23) return null;
  return oz >= 15.5 && near(oz / 16, 0.03) ? { amount: each(a, grams / OZ_G / 16, friendly), unit: "lb" } : { amount: each(a, grams / OZ_G, friendly), unit: "oz" };
}
/** Cups where a cup measure has that part, else what `or` says. */
function cups(a: Amount, ml: number, or: () => Turned | null): Turned | null {
  const n = (a.min * ml) / CUP_ML;
  if (n >= 0.24 && near(n)) return { amount: each(a, ml / CUP_ML, friendly), unit: "cup" };
  const spoons = n * (CUP_ML / SPOON_ML);
  if (n < 0.24 && spoons >= 0.95 && near(spoons, 0.08)) return { amount: each(a, ml / SPOON_ML, friendly), unit: "tbsp" };
  if (spoons < 0.95) return { amount: each(a, ml / 5, friendly), unit: "tsp" };
  return or();
}

/** An amount in other measures, or null when it is said in them already or cannot be told. */
export function turned(a: Amount, unit: UnitId, item: string, to: Measures): Turned | null {
  const weight = cupWeight(item);
  if (to === "metric") {
    switch (unit) {
      case "oz": return metric(a, OZ_G, "g");
      case "lb": return metric(a, OZ_G * 16, "g");
      case "floz": return metric(a, FLOZ_ML, "ml");
      case "stick": return endsOf(item)[1] === "butter" ? metric(a, 113, "g") : null;
      case "cup": return weight ? { ...metric(a, weight, "g"), about: true } : isLiquid(item) ? metric(a, CUP_ML, "ml") : null;
      case "inch": return { amount: each(a, INCH_CM, (n) => (n < 5 ? Math.max(0.5, Math.round(n * 2) / 2) : Math.round(n))), unit: "cm" };
      default: return null;
    }
  }
  const grams = GRAMS[unit], ml = MILLILITRES[unit];
  if (grams) {
    if (!weight || a.min * grams < 5) return ounces(a, grams);
    const t = cups(a, (grams / weight) * CUP_ML, () => ounces(a, grams));
    return t && t.unit !== "oz" && t.unit !== "lb" ? { ...t, about: true } : t;
  }
  if (ml) return cups(a, ml, () => ({ amount: each(a, ml / FLOZ_ML, friendly), unit: "floz" }));
  return unit === "cm" ? { amount: each(a, 1 / INCH_CM, (n) => (n >= 5 ? Math.round(n) : friendly(n))), unit: "inch" } : null;
}

// ------------------------------------------------------------------ how hot

const toF = (c: number): number => { const f = (c * 9) / 5 + 32, oven = Math.round(f / 25) * 25; return c >= 120 ? (Math.abs(oven - f) <= 8 ? oven : Math.round(f / 5) * 5) : Math.round(f); };
/** An oven goes in tens. Below that, as for meat that is done, every degree counts. */
const toC = (f: number): number => { const c = ((f - 32) * 5) / 9; return f >= 248 ? Math.round(c / 10) * 10 : Math.round(c); };

// ------------------------------------------------------------------ words of a step

const NUM = NUMBER, DEGREE = "\\s*(?:°\\s*|º\\s*|degrees?\\s+)?(C|F|[Cc]elsius|[Cc]entigrade|[Ff]ahrenheit)(?![\\p{L}\\d])", HEAT = `(\\d{2,3})(?:\\s*(?:°\\s*[CF]?)?\\s*(-|–|to)\\s*(\\d{2,3}))?${DEGREE}`;
const HEATS = new RegExp(`(?<![\\d.,])${HEAT}`, "gu");
const UNIT = "g|gm|grams?|kg|kilos?|kilograms?|ml|millilit(?:re|er)s?|cl|dl|l|lit(?:re|er)s?|oz|ounces?|lbs?|pounds?|fl\\.?\\s?oz|fluid ounces?|cups?|inch(?:es)?|cm|centimet(?:re|er)s?";
const MEASURE = new RegExp(`(?<![\\d.,/\\p{L}])(${NUM})(?:\\s*(-|–|to|x|×|by)\\s*(${NUM}))?(\\s*-?\\s*)(${UNIT})(?![\\p{L}\\d])`, "gu");
/** The same said twice: "200 °C (400 °F)", "8 oz/225 g". It is left as it is: both kitchens can read it. */
const twice = (all: string, at: number, length: number): boolean => { const after = all.slice(at + length, at + length + 24), before = all.slice(Math.max(0, at - 14), at); return /^\s*(?:\(|\/|or )\s*(?:about |approx\.? )?[\d½¼¾⅓⅔.]+[\s-]*(?:°|º|g\b|kg|ml|cl|l\b|oz|lb|fl|cups?|cm|inch|C\b|F\b|degrees)/.test(after) || /(?:°\s*[CF]?|\b(?:g|kg|ml|cl|l|oz|lb|cups?|cm|inch|inches|[CF]))\s*(?:\(|\/|or )\s*(?:about )?$/.test(before); };
const unitOf = (word: string): UnitId | null => (/^fl/i.test(word) ? "floz" : /^centimet/i.test(word) ? "cm" : readUnit(word));

export function wordsIn(text: string, to: Measures): string {
  const heat = text.replace(HEATS, (all: string, low: string, dash: string | undefined, high: string | undefined, deg: string, at: number) => {
    const is = /^f/i.test(deg) ? "us" : "metric";
    if (is === to || twice(text, at, all.length)) return all;
    const turn = to === "us" ? toF : toC, from = turn(Number(low)), up = high === undefined ? from : turn(Number(high));
    return `${from}${up > from ? (dash === "to" ? ` to ${up}` : `–${up}`) : ""} °${to === "us" ? "F" : "C"}`;
  });
  const said = heat.replace(MEASURE, (all: string, low: string, dash: string | undefined, high: string | undefined, _gap: string, word: string, at: number) => {
    const unit = unitOf(word), min = readNumber(low), max = high === undefined ? undefined : readNumber(high) ?? undefined;
    if (!unit || min === null || twice(heat, at, all.length)) return all;
    // What it is of: "2 cups of the warm water, then" is water.
    const item = (/^\s+(?:of\s+)?(?:the\s+)?([\p{L}'’ -]+)/u.exec(heat.slice(at + all.length))?.[1] ?? "").split(/\s+(?:and|or|to|in|into|with|for|until|over|then|on|from|at|plus)\s/)[0]?.trim() ?? "";
    const by = dash && /^(?:x|×|by)$/.test(dash);
    if (by) {
      const a = turned({ min }, unit, item, to), b = max === undefined ? null : turned({ min: max }, unit, item, to);
      return a && b ? `${amountText(a.amount)} ${dash} ${amountText(b.amount)} ${b.unit === "inch" ? "inch" : "cm"}` : all;
    }
    const t = turned(max !== undefined && max > min ? { min, max } : { min }, unit, item, to);
    if (!t) return all;
    // "A 9 inch tin", but "2 inches apart".
    const one = t.unit === "inch" && /^\s+(?!apart|long|wide|thick|deep|high|across|of\b|from|above|below|in\b)\p{L}/u.test(heat.slice(at + all.length));
    return `${t.about ? "about " : ""}${one ? `${amountText(t.amount)} inch` : amountText(t.amount, t.unit)}`;
  });
  // "An 8 inch tin" and "a 20 cm tin".
  return said === text ? text : said.replace(/\b([Aa])n?(?= (\d+)½? (?:cm|inch)\b)/g, (_all, a: string, n: string) => (/^(?:8|1[18]$)/.test(n) ? `${a}n` : a));
}

// ------------------------------------------------------------------ a whole dish

function lineIn(i: IngredientOut, to: Measures): IngredientOut {
  if (i.heading) return i;
  const read = readIngredient(i.text), t = read.amount && read.unit ? turned(read.amount, read.unit, read.item, to) : null;
  if (t) {
    const said = `${t.about ? "about " : ""}${amountText(t.amount, t.unit)} ${read.item}`;
    return { ...i, text: read.note ? `${said}, ${read.note}` : said, amount: t.amount, unit: t.unit, item: read.item, note: read.note ?? null };
  }
  // "2 tins (400 g)": what one of them holds. A line that was not read is turned as words are.
  const text = read.amount && read.unit && !read.size ? i.text : wordsIn(i.text, to);
  return text === i.text ? i : { ...i, text };
}
/** The dish as it reads in these measures; the same one when nothing of it changes. */
export function inMeasures(dish: DishOut, to: Measures | null): DishOut {
  if (!to) return dish;
  const ingredients = dish.ingredients.map((i) => lineIn(i, to)), steps = dish.steps.map((s) => wordsIn(s, to));
  return ingredients.every((i, n) => i === dish.ingredients[n]) && steps.every((s, n) => s === dish.steps[n]) ? dish : { ...dish, ingredients, steps };
}
