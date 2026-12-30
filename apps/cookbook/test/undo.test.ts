// Taking a change back when something else was changed after it, by the person, on another device or by the Agent: only that change goes.
import { createTestHost, type TestHost } from "@mini/sdk/testing";
import { afterEach, beforeEach, expect, it } from "vitest";
import manifest from "../manifest.json";
import type { Actions, Undo } from "../src/worker";
import worker from "../src/worker";

let host: TestHost, restore: () => void;
beforeEach(() => { host = createTestHost({ manifest, now: new Date(2026, 11, 24, 10) }); restore = host.clock.install(); });
afterEach(() => restore());
async function run<K extends keyof Actions & string>(action: K, input: Actions[K]["input"]): Promise<Awaited<Actions[K]["output"]>> {
  const out = await host.run(worker, action, input) as Awaited<Actions[K]["output"]>;
  host.clock.advance(1000);
  return out;
}
const back = async (r: { undo?: Undo | null }) => { if (!r.undo) throw new Error("nothing to undo"); return await host.run(worker, r.undo.action, r.undo.input) as { undo: Undo }; };
const list = async (): Promise<string[]> => (await run("cookbook.shopping.list.v1", {})).groups.flatMap((g) => g.items.map((i) => `${i.ticked ? "x " : ""}${i.name}${i.amount ? `, ${i.amount}` : ""}`));
const home = async () => (await run("cookbook.pantry.get.v1", {})).things.map((t) => t.name).sort();

it("what came home since stays there", async () => {
  await run("cookbook.pantry.add.v1", { text: "rice, eggs" });
  const used = await run("cookbook.pantry.remove.v1", { name: "rice" });
  await run("cookbook.pantry.add.v1", { text: "milk" });
  await run("cookbook.pantry.change.v1", { name: "eggs", low: true });
  const again = await back(used);
  expect(await home()).toEqual(["Eggs", "Milk", "Rice"]);
  expect((await run("cookbook.pantry.get.v1", {})).things.find((t) => t.name === "Eggs")).toMatchObject({ low: true });
  await run("cookbook.pantry.add.v1", { text: "flour" });
  await back(again);
  expect(await home()).toEqual(["Eggs", "Flour", "Milk"]);
});

it("a food that was written down since is still left out, and a basic added since is still there", async () => {
  const nuts = await run("cookbook.avoid.change.v1", { add: ["mushrooms"] });
  await run("cookbook.avoid.change.v1", { add: ["peanuts"] });
  await back(nuts);
  expect((await run("cookbook.avoid.get.v1", {})).items).toEqual(["peanuts"]);
  const flour = await run("cookbook.basics.set.v1", { items: ["Salt", "Oil", "Flour"] });
  await run("cookbook.basics.set.v1", { items: ["Salt", "Oil", "Flour", "Sugar"] });
  await back(flour);
  expect((await run("cookbook.basics.get.v1", {})).items).toEqual(["Salt", "Water", "Oil", "Sugar"]);
});

it("what was asked for since stays on the shopping list, in the same line too", async () => {
  await run("cookbook.dish.add.v1", { name: "Dal", ingredients: ["2 onions", "200 g lentils"] });
  const dal = await run("cookbook.shopping.add.v1", { dish: "Dal" });
  await run("cookbook.shopping.add.v1", { text: "3 onions" });
  expect(await list()).toEqual(["Onions, 5", "Lentils, 200 g"]);
  const again = await back(dal);
  expect(await list()).toEqual(["Onions, 3"]);
  await back(again);
  expect((await list()).sort()).toEqual(["Lentils, 200 g", "Onions, 5"]);
});

it("a line that grew and is ticked since stays ticked, with what it was before", async () => {
  await run("cookbook.shopping.add.v1", { text: "2 onions" });
  const more = await run("cookbook.shopping.add.v1", { text: "3 onions" });
  await run("cookbook.shopping.tick.v1", { name: "onions" });
  await back(more);
  expect(await list()).toEqual(["x Onions, 2"]);
});

it("a line that was taken off since does not come back with an undo of something before it", async () => {
  const milk = await run("cookbook.shopping.add.v1", { text: "milk" }), more = await run("cookbook.shopping.add.v1", { text: "2 l milk" });
  await run("cookbook.shopping.remove.v1", { ids: milk.added.map((i) => i.id) });
  await back(more);
  expect(await list()).toEqual([]);
});

it("what was kept by an older Cookbook, without what the change left, is still taken back whole", async () => {
  await run("cookbook.pantry.add.v1", { text: "rice, eggs" });
  const used = await run("cookbook.pantry.remove.v1", { name: "rice" });
  const kept = host.kv.get("undo") as { items: { made?: unknown }[] };
  host.kv.set("undo", { ...kept, items: kept.items.map(({ made: _made, ...k }) => k) });
  await back(used);
  expect(await home()).toEqual(["Eggs", "Rice"]);
});
