// The days a dish was cooked: written down once a day, how it went, and what follows for the plan and for what to cook now.
import { createTestHost, type TestHost } from "@mini/sdk/testing";
import { afterEach, beforeEach, expect, it } from "vitest";
import manifest from "../manifest.json";
import { type CookedOut, histories, historyText, months, mostOften } from "../src/cooked";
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
const add = async (name: string, over = {}): Promise<string> => (await run("cookbook.dish.add.v1", { name, ingredients: ["2 onions"], steps: ["Cook."], ...over })).dish.id;
beforeEach(() => { host = createTestHost({ manifest: manifest as never, now: new Date(2026, 11, 24, 10) }); restore = host.clock.install(); });
afterEach(() => restore());

it("writes a day down once, adds what is said to it, and takes it back", async () => {
  const dal = await add("Dal");
  expect((await run("cookbook.cooked.add.v1", { dish: "Dal", servings: 4 })).message).toBe("Dal: cooked today.");
  const again = await run("cookbook.cooked.add.v1", { dish: dal, verdict: "loved" });
  expect(again).toMatchObject({ message: "Dal: cooked today. Loved it.", cooked: { servings: 4, verdict: "loved", when: "today" } });
  await run("cookbook.cooked.add.v1", { dish: dal, date: "2026-12-20" });
  expect((await run("cookbook.cooked.list.v1", {})).cooked.map((c) => [c.date, c.verdict])).toEqual([[TODAY, "loved"], ["2026-12-20", null]]);
  const r = await run("cookbook.cooked.change.v1", { id: again.cooked.id, verdict: null }); expect(r.cooked.verdict).toBeNull();
  await run("cookbook.undo.v1", { id: String(r.undo?.input.id) }); expect((await run("cookbook.cooked.list.v1", { dish: "dal", limit: 1 })).cooked[0]?.verdict).toBe("loved");
  const gone = await run("cookbook.cooked.remove.v1", { id: again.cooked.id }); expect((await run("cookbook.cooked.list.v1", {})).count).toBe(1);
  await run("cookbook.undo.v1", { id: String(gone.undo?.input.id) }); expect((await run("cookbook.cooked.list.v1", {})).count).toBe(2);
});
it("keeps the name of a dish that is deleted, and says what is wrong", async () => {
  const dal = await add("Dal"); await run("cookbook.cooked.add.v1", { dish: dal }); await run("cookbook.dish.delete.v1", { id: dal });
  expect((await run("cookbook.cooked.list.v1", {})).cooked[0]?.name).toBe("Dal");
  await add("Soup");
  expect(await refusal("cookbook.cooked.add.v1", { dish: "Soup", date: "2026-12-25" })).toBe("That day is still to come. Plan the dish for it.");
  expect(await refusal("cookbook.cooked.add.v1", { dish: "Soup", verdict: "bad" })).toBe("verdict must be one of these: loved, good, no.");
  host.kv.set("cooked", [5]); expect(await refusal("cookbook.cooked.add.v1", { dish: "Soup" })).toContain("The days you cooked could not be read."); expect(host.kv.get("cooked")).toEqual([5]);
});
it("does not plan what they do not want again, and gives the others their turn", async () => {
  await add("Dal"); await add("Pie"); await add("Soup");
  await run("cookbook.cooked.add.v1", { dish: "Pie", date: "2026-12-10", verdict: "no" }); await run("cookbook.cooked.add.v1", { dish: "Dal", date: "2026-12-22" });
  expect((await run("cookbook.week.fill.v1", { days: 7 })).planned.map((m) => m.name)).toEqual(["Soup", "Dal"]);
  await run("cookbook.pantry.add.v1", { text: "onions" }); await run("cookbook.cooked.add.v1", { dish: "Soup", date: "2026-12-20", verdict: "loved" });
  expect((await run("cookbook.cook.now.v1", {})).dishes.map((d) => d.name)).toEqual(["Soup", "Dal", "Pie"]);
});
it("says how often and when, by dish and by month", () => {
  const day = (dish: string, date: string, verdict: CookedOut["verdict"] = null): CookedOut & { at: number } => ({ id: dish + date, dish, name: dish, date, when: date, servings: null, verdict, at: 0 });
  const all = [day("a", "2026-12-24"), day("a", "2026-12-03", "loved"), day("b", "2026-12-01"), day("a", "2026-11-30", "no")], h = histories(all);
  expect(h.get("a")).toEqual({ times: 3, last: "2026-12-24", verdict: "loved" });
  expect([historyText(h.get("a"), TODAY), historyText(h.get("b"), TODAY), historyText(undefined, TODAY)]).toEqual(["Cooked 3 times, last today", expect.stringMatching(/^Cooked once, on Tuesday /), ""]);
  expect(months(all).map((m) => [m.month, m.days.length])).toEqual([["2026-12", 3], ["2026-11", 1]]); expect(mostOften(h, 3).map(([id]) => id)).toEqual(["a"]);
});
