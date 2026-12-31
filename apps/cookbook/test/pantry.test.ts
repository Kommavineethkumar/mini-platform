// What is at home: what covers what, which dishes can be cooked now, and what the shopping list leaves out for it.
import { createTestHost, type TestHost } from "@mini/sdk/testing";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import manifest from "../manifest.json";
import type { DishRow } from "../src/dish";
import { kept } from "../src/food";
import { cookNow, covers, maybeHome, useText } from "../src/pantry";
import worker, { type Actions } from "../src/worker";
import { mismatch } from "./schema";

const TODAY = "2026-12-24";
let host: TestHost, restore: () => void;
async function run<K extends keyof Actions>(id: K, input: Actions[K]["input"]): Promise<Actions[K]["output"]> {
  const out = JSON.parse(JSON.stringify(await host.run(worker, id, input)));
  expect(mismatch(out, manifest.actions.find((a) => a.id === id)?.output), id).toBeNull();
  return out;
}
const refusal = (id: keyof Actions, input: unknown): Promise<string> => host.run(worker, id, input).then(() => "", (e: Error) => e.message);
const add = async (name: string, ingredients: string[], over = {}): Promise<string> => (await run("cookbook.dish.add.v1", { name, ingredients, steps: ["Cook."], ...over })).dish.id;
const names = async (): Promise<string[]> => (await run("cookbook.pantry.get.v1", {})).things.map((t) => t.name);
const list = async (): Promise<string[]> => (await run("cookbook.shopping.list.v1", {})).groups.flatMap((g) => g.items.map((i) => i.name));
beforeEach(() => { host = createTestHost({ manifest: manifest as never, now: new Date(2026, 11, 24, 10) }); restore = host.clock.install(); });
afterEach(() => restore());

it("knows which things will do for which", () => {
  for (const [have, need] of [["Rice", "basmati rice"], ["Red lentils", "lentils"], ["Onions", "red onion"], ["Cilantro", "coriander"], ["Tinned tomatoes", "tomatoes"], ["Eggs", "egg"], ["Olive oil", "olive oil"], ["Butter", "unsalted butter"]] as const) expect(covers(have, need), `${have} for ${need}`).toBe(true);
  for (const [have, need] of [["Milk", "coconut milk"], ["Red wine", "white wine"], ["Black pepper", "red pepper"], ["Green beans", "black beans"], ["Spring onions", "onion"], ["Peanut butter", "butter"], ["Rice", "rice vinegar"]] as const) expect(covers(have, need), `${have} for ${need}`).toBe(false);
  expect([useText("2026-12-24", TODAY), useText("2026-12-26", TODAY), useText("2026-12-23", TODAY), useText(null, TODAY)]).toEqual(["Use today", "Use by Saturday", "Was to be used by yesterday", ""]);
});

describe("what is at home", () => {
  it("is added by typing, once each, and is new again when it is bought again", async () => {
    expect((await run("cookbook.pantry.add.v1", { text: "2 onions, basmati rice\n6 eggs, salt" })).message).toBe("At home now: Onions, Basmati rice and Eggs. There already: Salt.");
    expect(await names()).toEqual(["Onions", "Eggs", "Basmati rice"]);
    await run("cookbook.pantry.change.v1", { name: "eggs", low: true, use: "2026-12-26" });
    expect((await run("cookbook.pantry.get.v1", {})).things[1]).toMatchObject({ name: "Eggs", low: true, use: "2026-12-26", group: "dairy" });
    expect((await run("cookbook.pantry.add.v1", { text: "eggs" })).message).toBe("Eggs is there already.");
    expect((await run("cookbook.pantry.get.v1", {})).things[1]).toMatchObject({ low: false, use: null });
  });
  it("is used up, goes on the shopping list, and comes back with undo", async () => {
    await run("cookbook.pantry.add.v1", { text: "rice, eggs" });
    const r = await run("cookbook.pantry.remove.v1", { name: "rice", shopping: true });
    expect(r).toMatchObject({ removed: ["Rice"], count: 1, message: "Rice is used up, and on the shopping list." }); expect(await list()).toEqual(["Rice"]);
    await run("cookbook.undo.v1", { id: String(r.undo?.input.id) }); expect(await names()).toEqual(["Eggs", "Rice"]); expect(await list()).toEqual([]);
  });
  it("takes what is ticked on the list, but no soap, and undo puts it back there", async () => {
    await run("cookbook.shopping.add.v1", { text: "milk, dish soap, bread" });
    for (const name of ["milk", "dish soap"]) await run("cookbook.shopping.tick.v1", { name });
    const r = await run("cookbook.pantry.add.v1", { ticked: true });
    expect(r.message).toBe("Put 1 thing away at home."); expect(await names()).toEqual(["Milk"]); expect(await list()).toEqual(["Bread"]);
    await run("cookbook.undo.v1", { id: String(r.undo?.input.id) }); expect(await names()).toEqual([]); expect((await list()).sort()).toEqual(["Bread", "Dish soap", "Milk"]);
  });
  it("can become one of the things that are always there", async () => {
    await run("cookbook.pantry.add.v1", { text: "black pepper" });
    await run("cookbook.pantry.change.v1", { name: "black pepper", always: true });
    expect(await run("cookbook.pantry.get.v1", {})).toMatchObject({ things: [], always: ["Salt", "Water", "Oil", "Black pepper"] });
  });
  it("says what is wrong", async () => {
    expect(await refusal("cookbook.pantry.add.v1", {})).toContain("Say what is at home"); expect(await refusal("cookbook.pantry.add.v1", { ticked: true })).toBe("Nothing is ticked on the shopping list.");
    expect(await refusal("cookbook.pantry.remove.v1", { name: "rice" })).toBe("“rice” is not among what is at home."); expect(await refusal("cookbook.pantry.change.v1", { name: "rice" })).toContain("Say what changes");
  });
});

describe("what can be cooked now", () => {
  it("puts what is ready first, then what uses things soon, and leaves out foods to avoid", async () => {
    await add("Omelette", ["3 eggs", "20 g butter", "Salt"], { minutes: 10 }); await add("Khichdi", ["200 g basmati rice", "100 g lentils", "Salt and pepper"], { minutes: 30 });
    await add("Saag", ["400 g spinach", "1 onion", "200 g paneer", "1 lime"], { minutes: 25 }); await add("Satay", ["2 tbsp peanut butter", "1 lime"], { minutes: 5 });
    expect(await run("cookbook.cook.now.v1", {})).toEqual({ dishes: [], ready: 0, atHome: 0 });
    expect((await run("cookbook.pantry.get.v1", {})).maybe.slice(0, 1)).toEqual(["Lime"]);
    await run("cookbook.pantry.add.v1", { text: "rice, red lentils, eggs, butter, spinach, onions" }); await run("cookbook.pantry.change.v1", { name: "spinach", use: "2026-12-25" }); await run("cookbook.avoid.change.v1", { add: ["peanuts"] });
    const r = await run("cookbook.cook.now.v1", {});
    expect(r).toMatchObject({ ready: 1, atHome: 6 });
    expect(r.dishes.map((d) => [d.name, d.missing, d.soon])).toEqual([["Omelette", [], []], ["Khichdi", ["pepper"], []], ["Saag", ["paneer", "lime"], ["Spinach"]]]);
    expect((await run("cookbook.cook.now.v1", { missing: 0 })).dishes.map((d) => d.name)).toEqual(["Omelette"]);
  });
});

describe("shopping with something at home", () => {
  it("leaves out what is there and says so, and buys what runs low", async () => {
    const dish = await add("Khichdi", ["200 g basmati rice", "100 g lentils", "Salt", "1 onion"]);
    await run("cookbook.pantry.add.v1", { text: "rice, onions" }); await run("cookbook.pantry.change.v1", { name: "onions", low: true });
    const r = await run("cookbook.shopping.add.v1", { dish });
    expect(r).toMatchObject({ atHome: ["basmati rice"], leftOut: ["salt"], message: "Added 2 things for Khichdi. At home already: basmati rice. Left out, because you always have it: salt." }); expect((await list()).sort()).toEqual(["Lentils", "Onion"]);
    await run("cookbook.week.plan.v1", { dish, date: TODAY }); expect((await run("cookbook.week.needs.v1", { from: TODAY })).atHome).toEqual(["basmati rice"]);
  });
});

it("leaves a list it cannot read as it is", async () => {
  host.kv.set("pantry", [5]);
  expect(await refusal("cookbook.pantry.add.v1", { text: "rice" })).toContain("What you have at home could not be read."); expect(host.kv.get("pantry")).toEqual([5]);
});

it("asks once whether a food is at home, however many dishes need it", () => {
  let asked = 0;
  const things = ["red lentils", "rice"].map((name, i) => ({ id: `t${i}`, at: i, use: "2026-12-20", get name() { asked++; return name; } }));
  const dishes = Array.from({ length: 300 }, (_, i): DishRow => ({ id: `d${i}`, name: `Dish ${i}`, serves: 2, minutes: 20, tags: [], items: ["lentils", "basmati rice", "carrots", "salt"] }) as unknown as DishRow);
  expect(cookNow(dishes, ["salt"], things, "2026-12-20")[0]).toMatchObject({ missing: ["carrots"], soon: ["red lentils", "rice"] });
  expect(maybeHome(dishes, ["salt"], things, 5)).toEqual(["Carrots"]);
  expect(asked).toBeLessThan(50);
});
it("forgets what it remembered when that is too much, and says the same again", () => {
  const done: string[] = [], up = kept((t) => { done.push(t); return t.toUpperCase(); }, 2);
  expect(["a", "a", "b", "c", "a", "a"].map(up)).toEqual(["A", "A", "B", "C", "A", "A"]);
  expect(done).toEqual(["a", "b", "c", "a"]);
});
