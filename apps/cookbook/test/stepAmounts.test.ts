// "For this step": which ingredients a step names, and how much of each.
import { describe, expect, it } from "vitest";
import { clockText, inOrder, share, spokenLeft } from "../src/cookTimer";
import { readIngredient } from "../src/ingredient";
import { servedTo } from "../src/servedTo";
import { needsOf, needText } from "../src/stepAmounts";
import type { DishOut } from "../src/answers";

const read = (lines: string[], steps: string[]): string[][] => {
  const list = lines.map(readIngredient);
  return needsOf(steps, list.map((i) => ({ item: i.item, heading: !!i.head }))).map((needs) => needs.map((n) => { const t = needText(n, list[n.n]?.text ?? ""); return [t.amount, t.item, t.note && `(${t.note})`].filter(Boolean).join(" "); }));
};

describe("what a step needs", () => {
  it("takes the longest name first, so that sesame oil is not the oil", () => {
    expect(read(["2 tbsp oil", "1 tsp sesame oil", "4 spring onions", "1 onion"], ["Heat the oil and fry the onion.", "Stir in the sesame oil and spring onions."])).toEqual([["2 tbsp oil", "1 onion"], ["1 tsp sesame oil", "4 spring onions"]]);
  });
  it("knows a short name, a cut and another word for the same thing", () => {
    expect(read(["8 chicken thighs", "250 g red lentils", "1 tsp cumin seeds", "1 handful cilantro"], ["Brown the chicken with the cumin.", "Add the lentils. Scatter the coriander over it."])).toEqual([["8 chicken thighs", "1 tsp cumin seeds"], ["250 g red lentils", "1 handful cilantro"]]);
  });
  it("says a half, and only names what is left", () => {
    expect(read(["1 lime", "200 g butter"], ["Mash it with half of the lime and most of the butter.", "Squeeze over the rest of the lime.", "Add the remaining butter."])).toEqual([["½ lime (half of it)", "butter (some of the 200 g)"], ["lime (some of the 1)"], ["butter (some of the 200 g)"]]);
  });
  it("does not say again what went in whole, nor guess at a sauce", () => {
    expect(read(["200 g pasta", "2 tbsp soy sauce", "For the top:"], ["Boil the pasta.", "Toss the pasta in the sauce for the top."])).toEqual([["200 g pasta"], []]);
  });
  it("takes all of them where the step says so", () => {
    expect(read(["1 egg", "200 g flour", "1 pinch salt"], ["Whisk the egg.", "Add the remaining ingredients."])).toEqual([["1 egg"], ["200 g flour", "1 pinch salt"]]);
    expect(needsOf([], [])).toEqual([]);
  });
});

it("reads a timer to the second, and says it in minutes", () => {
  expect([0, 400, 65_000, 3_720_000].map(clockText)).toEqual(["0:00", "0:01", "1:05", "1:02:00"]);
  expect([20_000, 60_000, 3_720_000].map(spokenLeft)).toEqual(["less than a minute", "1 minute", "1 hour 2 minutes"]);
  const t = (id: string, at: number, left?: number) => ({ timer: { id, step: 0, minutes: 10, at, ...(left === undefined ? {} : { left }) } }), now = 10_000_000;
  expect(inOrder([t("later", now + 9), t("paused", now - 5, 100), t("up", now - 5), t("next", now + 3), t("old", now - 31 * 60_000)], now).map((r) => r.timer.id)).toEqual(["up", "next", "later", "paused"]);
  expect(share(t("a", now + 300_000).timer, now)).toBe(0.5); expect(share(t("a", now + 900_000).timer, now)).toBe(1);
});

it("changes a shared dish for another number of people from its lines", () => {
  const line = (text: string, heading = false) => { const i = readIngredient(text); return { text, heading, amount: i.amount ?? null, unit: i.unit ?? null, item: i.item, note: i.note ?? null }; };
  const dish = { id: "a", name: "Dal", serves: 4, servings: 2, minutes: null, steps: [], notes: null, source: null, tags: [], unscaled: false, ingredients: [line("For the pan", true), line("200 g lentils"), line("1 onion, chopped")] } as DishOut;
  expect(servedTo(dish, 2)).toBe(dish);
  expect(servedTo(dish, 6)).toMatchObject({ servings: 6, serves: 4, ingredients: [{ text: "For the pan", heading: true }, { text: "600 g lentils" }, { text: "3 onions, chopped" }] });
});
