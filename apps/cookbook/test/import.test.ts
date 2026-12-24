import { createTestHost, type TestHost } from "@mini/sdk/testing";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import manifest from "../manifest.json";
import type { Actions } from "../src/worker";
import worker from "../src/worker";
import { mismatch } from "./schema";

let host: TestHost, restore: () => void;
beforeEach(() => { host = createTestHost({ manifest, now: new Date(2026, 11, 24, 10) }); restore = host.clock.install(); });
afterEach(() => restore());
async function run<K extends keyof Actions & string>(action: K, input: Actions[K]["input"]): Promise<Awaited<Actions[K]["output"]>> {
  const out = await host.run(worker, action, input) as Awaited<Actions[K]["output"]>;
  host.clock.advance(1000);
  expect(mismatch(JSON.parse(JSON.stringify(out)), manifest.actions.find((a) => a.id === action)?.output), action).toBeNull();
  return out;
}
const dishes = (n: number, from = 1) => Array.from({ length: n }, (_, i) => ({ name: `Dish ${i + from}`, ingredients: ["1 egg"], steps: ["Cook."] }));
const search = () => run("cookbook.dishes.search.v1", { limit: 1000 });

describe("importing recipes", () => {
  it("adds part by part, skips names that are there, and takes all of it back", async () => {
    await run("cookbook.dish.add.v1", { name: "dish 3" });
    const a = await run("cookbook.import.v1", { name: "My.paprikarecipes", dishes: dishes(50) });
    expect(a).toMatchObject({ added: 49, alreadyHere: 1 });
    expect(await run("cookbook.import.v1", { import: a.import, name: "My.paprikarecipes", dishes: dishes(20, 45) })).toMatchObject({ added: 14, alreadyHere: 6, import: a.import });
    expect((await search()).total).toBe(64);
    expect((await run("cookbook.import.last.v1", {})).last).toMatchObject({ name: "My.paprikarecipes", dishes: 63 });
    expect(await run("cookbook.import.undo.v1", { import: a.import ?? "" })).toEqual({ removed: 63, message: "Took back 63 dishes from My.paprikarecipes." });
    expect((await search()).dishes.map((d) => d.name)).toEqual(["dish 3"]);
    expect([...host.kv.keys()].filter((k) => k.startsWith("import:"))).toEqual([]);
  });
  it("leaves what was changed, deleted or planned since", async () => {
    const a = await run("cookbook.import.v1", { name: "f", dishes: dishes(4) }), ids = (await search()).dishes.map((d) => d.id);
    await run("cookbook.dish.update.v1", { id: ids[0] ?? "", notes: "Good" });
    await run("cookbook.dish.delete.v1", { id: ids[1] ?? "" });
    await run("cookbook.week.plan.v1", { dish: ids[2] ?? "", date: "2027-02-03" });
    expect(await run("cookbook.import.undo.v1", { import: a.import ?? "" })).toEqual({ removed: 1, message: "Took back 1 dish from f. 3 you planned, changed or deleted since were left as they are." });
    expect((await search()).dishes.map((d) => d.name)).toEqual(["Dish 1", "Dish 3"]);
    expect((await run("cookbook.week.get.v1", { from: "2027-02-03" })).days[0]?.meals[0]).toMatchObject({ name: "Dish 3", dish: ids[2] });
  });
  it("nothing new leaves nothing behind, and only the last five are kept", async () => {
    await run("cookbook.import.v1", { name: "f0", dishes: dishes(1) });
    expect(await run("cookbook.import.v1", { name: "again", dishes: dishes(1) })).toEqual({ added: 0, alreadyHere: 1 });
    for (let i = 1; i < 7; i++) await run("cookbook.import.v1", { name: `f${i}`, dishes: dishes(1, i + 1) });
    expect([...host.kv.keys()].filter((k) => k.startsWith("import:"))).toHaveLength(5);
  });
  it.each([
    [{ dishes: [] }, "Import 1 to 50"], [{ dishes: dishes(51) }, "Import 1 to 50"], [{ dishes: [{ ingredients: ["x"] }] }, "Give every dish a name"], [{ dishes: [null] }, "Give every dish a name"],
    [{ dishes: [{ name: "x", source: "javascript:alert(1)" }] }, "Give a web address"], [{ dishes: [{ name: "x", steps: ["y".repeat(2001)] }] }, "A step can be up to"],
    [{ import: "__proto__", dishes: dishes(1) }, "not known"], [{ import: "i_12345678901234", dishes: dishes(1) }, "taken back meanwhile"],
  ])("refuses %j", async (input, words) => {
    await expect(host.run(worker, "cookbook.import.v1", input)).rejects.toThrow(words);
    expect(host.kv.size).toBe(0);
  });
  it("gives whole dishes for an export, as they were written", async () => {
    const { dish } = await run("cookbook.dish.add.v1", { name: "X", ingredients: ["For the sauce", "1 1/2 cups milk"], source: "https://example.com/x" });
    expect((await run("cookbook.dishes.export.v1", { ids: [dish.id, "d_gone"] })).dishes).toEqual([{ id: dish.id, name: "X", serves: 4, ingredients: ["For the sauce", "1 1/2 cups milk"], steps: [], tags: [], source: "https://example.com/x" }]);
  });
});
