// A dish in metric or American measures: what changes, what is said to be about right, and what is left alone.
import { expect, it } from "vitest";
import { dishOut } from "../src/answers";
import { readIngredient } from "../src/ingredient";
import { inMeasures, type Measures, wordsIn } from "../src/measures";

const dish = (lines: string[], steps: string[] = []) => dishOut({ v: 1, id: "d", name: "Dish", serves: 4, ingredients: lines, steps, tags: [], at: 0 });
const lines = (to: Measures, given: string[]): string[] => inMeasures(dish(given), to).ingredients.map((i) => i.text);
const steps = (to: Measures, given: string[]): string[] => given.map((s) => wordsIn(s, to));

it("turns an American dish metric", () => {
  expect(lines("metric", ["1 lb chicken thighs, diced", "8 oz mushrooms", "2 cups all-purpose flour, sifted", "1 1/2 cups milk", "1/2 cup brown sugar", "1 stick butter, melted", "4 fl oz double cream", "2 inch piece of ginger", "2-3 lbs potatoes", "1 (14 oz) can tomatoes"])).toEqual([
    "450 g chicken thighs, diced", "225 g mushrooms", "about 240 g all-purpose flour, sifted", "360 ml milk", "about 105 g brown sugar", "115 g butter, melted", "120 ml double cream", "5 cm piece of ginger", "910–1350 g potatoes", "1 (400 g) can tomatoes",
  ]);
});
it("turns a metric dish American", () => {
  expect(lines("us", ["500 g beef mince", "1 kg potatoes", "250 g plain flour", "200 g caster sugar", "50 g butter", "250 ml milk", "200 ml double cream", "1 l vegetable stock", "30 ml olive oil", "5 ml vanilla extract", "150 g feta", "2 tins (400 g) tomatoes"])).toEqual([
    "18 oz beef mince", "2¼ lb potatoes", "about 2 cups plain flour", "about 1 cup caster sugar", "about 3½ tbsp butter", "1 cup milk", "6¾ fl oz double cream", "4¼ cups vegetable stock", "2 tbsp olive oil", "1 tsp vanilla extract", "5¼ oz feta", "2 tins (14 oz) tomatoes",
  ]);
});
it("leaves what cannot be told, and what is in those measures already", () => {
  const same = ["2 cups spinach", "1 cup almond flour", "1 cup cooked rice", "1 pint cream", "1 tsp salt", "2 tbsp oil", "3 cloves garlic", "salt to taste", "2 eggs", "200 g rice", "For the sauce:"];
  const d = dish(same); expect(inMeasures(d, "metric")).toBe(d); expect(inMeasures(d, null)).toBe(d);
  expect(lines("us", ["2 cups spinach", "3 g yeast", "1 lb beef"])).toEqual(["2 cups spinach", "3 g yeast", "1 lb beef"]);
});
it("turns the heat of an oven as ovens go, and that of meat to the degree", () => {
  expect(steps("metric", ["Heat the oven to 350°F.", "Bake at 400 degrees F for 20 minutes", "Roast at 425 F", "Cook until it reaches 165°F", "Bake at 325-350 °F"])).toEqual(["Heat the oven to 180 °C.", "Bake at 200 °C for 20 minutes", "Roast at 220 °C", "Cook until it reaches 74 °C", "Bake at 160–180 °C"]);
  expect(steps("us", ["Heat the oven to 180 °C.", "Bake at 200C", "At 220 degrees Celsius", "until 74 °C inside", "Bake at 170 °C"])).toEqual(["Heat the oven to 350 °F.", "Bake at 400 °F", "At 425 °F", "until 165 °F inside", "Bake at 340 °F"]);
});
it("turns measures in the words of a step, and leaves other numbers", () => {
  expect(steps("metric", ["Grease a 9-inch tin.", "Use a 9x13 inch pan", "Add 2 cups of water and simmer for 10 minutes.", "Stir in 1 cup of the flour", "Add 2 cups spinach", "Place them 2 inches apart"])).toEqual(["Grease a 23 cm tin.", "Use a 23 x 33 cm pan", "Add 480 ml of water and simmer for 10 minutes.", "Stir in about 120 g of the flour", "Add 2 cups spinach", "Place them 5 cm apart"]);
  expect(steps("us", ["Line a 20 cm tin", "Leave 5 cm apart", "Pour in 500 ml stock", "Cook 2 to 3 minutes, then 30 seconds"])).toEqual(["Line an 8 inch tin", "Leave 2 inches apart", "Pour in 2 cups stock", "Cook 2 to 3 minutes, then 30 seconds"]);
});
it("leaves what is said in both", () => {
  const both = ["Bake at 200 °C (400 °F).", "Heat to 350°F/180°C", "Use 8 oz (225 g) of it"];
  expect(steps("metric", both)).toEqual(both); expect(steps("us", both)).toEqual(both);
});
it("reads its own lines again, so that the steps can say what goes in", () => {
  expect(readIngredient("about 240 g all-purpose flour, sifted")).toMatchObject({ amount: { min: 240 }, unit: "g", item: "all-purpose flour", note: "sifted" });
});
