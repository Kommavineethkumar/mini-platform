// What can stand in for something that has run out, and how much of it.
import { expect, it } from "vitest";
import { dishOut, type IngredientOut } from "../src/answers";
import { hasSwaps, swapsFor } from "../src/swaps";

const read = (line: string): IngredientOut => dishOut({ v: 1, id: "d", name: "Dish", serves: 4, ingredients: [line], steps: [], tags: [], at: 0 }).ingredients[0] as IngredientOut;
const ways = (line: string, avoid: string[] = []): string[] => swapsFor(read(line), avoid).map((s) => s.text);

it("says how much of the other thing it takes", () => {
  expect(ways("1 cup buttermilk")[0]).toBe("1 cup milk and 1 tbsp lemon juice");
  expect(ways("2 eggs, beaten")).toEqual(["2 tbsp ground flaxseed and 6 tbsp water", "120 g mashed banana"]);
  expect(ways("2 cups self-raising flour")).toEqual(["2 cups plain flour and 1 tbsp baking powder"]); expect(ways("240 g self-raising flour")).toEqual(["240 g plain flour and 1 tbsp baking powder"]);
  expect(ways("2 tsp baking powder")).toEqual(["½ tsp baking soda and 1 tsp cream of tartar"]);
  expect(ways("1 tbsp cornflour")[0]).toBe("2 tbsp plain flour"); expect(ways("3 cloves garlic")).toEqual(["⅓ tsp garlic powder"]);
  expect(ways("1 tbsp fresh basil, torn")).toEqual(["1 tsp dried basil"]);
});
it("names no amount where one would be a guess", () => {
  expect(ways("1 bunch coriander")).toEqual(["dried coriander"]); expect(ways("20 g parsley leaves")).toEqual(["dried parsley"]); expect(ways("butter, for frying")[0]).toBe("sunflower oil"); expect(ways("2 inch piece of ginger")).toEqual(["ground ginger"]);
});
it("knows a thing from another one that ends in the same word", () => {
  for (const line of ["2 tbsp peanut butter", "400 ml coconut milk", "1 tsp ground coriander", "1 tsp ground ginger", "1 tsp dried thyme", "100 g ice cream", "1 tsp coriander seeds", "1 tsp oregano", "2 egg yolks", "1 tin condensed milk", "2 onions", "200 g dark chocolate"]) expect(ways(line), line).toEqual([]);
  expect(ways("200 ml double cream")).toHaveLength(2); expect(ways("50 g unsalted butter")).toHaveLength(2);
});
it("does not offer what they leave out", () => {
  expect(ways("1 cup buttermilk", ["dairy"])).toEqual([]); expect(ways("1 tbsp cornflour", ["gluten"])).toEqual(["1 tbsp arrowroot"]); expect(ways("200 ml milk", ["soya"])).toEqual(["200 ml oat milk"]); expect(ways("200 g ricotta", ["dairy"])).toEqual([]);
});
it("is only there for a dish that has one", () => { expect(hasSwaps([read("2 onions"), read("1 egg")])).toBe(true); expect(hasSwaps([read("2 onions"), read("For the sauce:")])).toBe(false); });
