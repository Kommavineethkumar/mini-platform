import { describe, expect, it } from "vitest";
import { clashes, clashText, type Eater, eaterKey, eaterProblem, foodsIn, readEaters, readWords } from "../src/notEaten";

const ben = (...words: string[]): Eater => ({ id: "ben", name: "Ben", words });
/** Whether a dish with this one line has what Ben wrote down. */
const found = (word: string, line: string): boolean => clashes([ben(word)], { name: "Dinner", items: [line] }).length > 0;

describe("what someone does not eat, in the lines of a dish", () => {
  it.each([
    ["onions", "2 red onions, sliced"], ["Onion", "1 tsp onion powder"], ["nuts", "50 g cashews"], ["nuts", "2 tbsp peanut butter"], ["dairy", "200 g paneer"], ["dairy", "1 tin custard"], ["lactose", "300 ml milk"], ["milk", "300 ml milk"],
    ["gluten", "400 g spaghetti"], ["gluten", "2 tbsp plain flour"], ["wheat", "4 rotis"], ["meat", "500 ml chicken stock"], ["pork", "100 g pancetta"], ["fish", "4 anchovies"], ["seafood", "200 g prawns"], ["shellfish", "2 tbsp oyster sauce"],
    ["eggs", "6 eggs, free range"], ["egg", "250 g egg noodles"], ["Jalapeño", "1 jalapeno"], ["coriander", "a bunch of cilantro"], ["alcohol", "150 ml red wine"], ["prawns", "300 g shrimp"], ["soy sauce", "2 tbsp soy sauce"], ["dairy", "200 ml lactose-free milk"],
    ["gluten", "2 slices of wheat-free rye bread"], ["coconut milk", "1 tin coconut milk"],
  ])("finds %s in %s", (word, line) => { expect(found(word, line)).toBe(true); });
  it.each([
    ["dairy", "1 tin coconut milk"], ["milk", "200 ml oat milk"], ["dairy", "2 tbsp peanut butter"], ["dairy", "1 tin butter beans"], ["nuts", "1 butternut squash"], ["nuts", "1 pinch of nutmeg"], ["eggs", "2 eggplants"], ["gluten", "100 g rice flour"], ["gluten", "200 g rice noodles"],
    ["gluten", "300 g gluten-free pasta"], ["eggs", "4 tbsp egg-free mayonnaise"], ["dairy", "100 g dairy-free cheese"], ["meat", "4 vegan sausages"], ["meat", "2 vegetarian burgers"], ["shellfish", "200 g oyster mushrooms"], ["meat", "2 beef tomatoes"], ["meat", "100 g goat cheese"], ["olives", "2 tbsp olive oil"],
    ["cheese", "300 ml milk"], ["salmon", "200 g tuna"], ["peppers", "1 tsp black pepper"], ["potatoes", "2 sweet potatoes"], ["alcohol", "1 tbsp white wine vinegar"], ["lactose", "200 ml lactose-free milk"], ["ham", "1 graham biscuit"],
  ])("does not take %s from %s", (word, line) => { expect(found(word, line)).toBe(false); });
  it("reads the name too, since a dinner can be only a name", () => {
    expect(clashes([ben("fish")], { name: "Fish and chips", items: [] })).toEqual([{ id: "ben", name: "Ben", words: ["fish"] }]);
    expect(clashes([ben("fish")], { name: "Eating out", items: [] })).toEqual([]);
  });
  it("reads each line of a dish but not its headings", () => { expect(foodsIn(["For the cheese sauce:", "2 onions, chopped"])).toEqual(["2 onions, chopped"]); });
});

describe("saying it", () => {
  const all = (...eaters: Eater[]): string => clashText(clashes(eaters, { name: "Dal", items: ["2 Onions", "50 g butter", "1 egg"] }), "ben");
  it("names one or two people with their own words, you first, and counts more", () => {
    const asha = { id: "asha", name: "Asha", words: ["Butter", "eggs", "fish"] }, cara = { id: "cara", name: "Cara", words: ["egg"] };
    expect(all(asha)).toBe("Asha does not eat butter or eggs");
    expect(all(asha, ben("onion"))).toBe("You do not eat onion, Asha does not eat butter or eggs");
    expect(all(cara, asha, ben("onion"))).toBe("3 people do not eat something in it");
    expect(all(ben("fish"))).toBe("");
  });
});

describe("writing it down", () => {
  it("reads words with commas between, each once", () => { expect(readWords(" Onions, no nuts;onions\n any fish., ")).toEqual(["Onions", "nuts", "fish"]); });
  it("asks for foods where someone says how they eat", () => { expect(() => readWords("Vegetarian")).toThrow("Mini looks for foods. In place of “Vegetarian”, write what you do not eat, like meat, fish."); });
  it("refuses more or longer words than it keeps", () => {
    expect(() => readWords("x".repeat(41))).toThrow("Keep each one to 40 characters, with commas between them.");
    expect(() => readWords(Array.from({ length: 21 }, (_, i) => `food ${i}`).join(","))).toThrow("You can write down up to 20. A group like meat or nuts counts as one.");
  });
  it("takes only what someone said about themselves", () => {
    const value = { name: "Ben", words: ["fish"] };
    expect(readEaters([{ id: eaterKey("ben"), value, by: "ben", at: 1 }, { id: eaterKey("cara"), value: { ...value, name: "Cara" }, by: "ben", at: 1 }])).toEqual([{ id: "ben", ...value }]);
  });
  it.each([["x:ben", { name: "Ben", words: ["fish"] }, "id"], ["n:ben", null, "name"], ["n:ben", { name: "Ben", words: [] }, "words"], ["n:ben", { name: "Ben", words: [3] }, "words"], ["n:ben", { name: "Ben", words: ["fish"] }, null]])("checks what is in the room: %s %j", (id, value, why) => { expect(eaterProblem(id, value)).toBe(why); });
});
