// What is stored but cannot be read is never written over: made-up damage in storage, and the real actions on top of it.
import { createTestHost, type TestHost } from "@mini/sdk/testing";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import manifest from "../manifest.json";
import worker, { type Actions } from "../src/worker";

const TODAY = "2026-12-24";
let host: TestHost, restore: () => void;
beforeEach(() => { host = createTestHost({ manifest, now: new Date(2026, 11, 24, 10) }); restore = host.clock.install(); });
afterEach(() => restore());
const run = async <K extends keyof Actions & string>(action: K, input: Actions[K]["input"]) => { const out = await host.run(worker, action, input) as Awaited<Actions[K]["output"]>; host.clock.advance(1000); return out; };
const add = async (name: string, ingredients = ["2 onions"]) => (await run("cookbook.dish.add.v1", { name, ingredients })).dish.id;
const names = async () => (await run("cookbook.dishes.search.v1", {})).dishes.map((d) => d.name);
const said = (what: string) => `${what} could not be read. Nothing was changed, and what was kept is still there. An update of Cookbook, or a backup, may bring it back.`;
const CUT = "{\"v\":1,\"", NEWER = { v: 2, byId: { a: { name: "Dal" } } };

describe.each([["cut short", CUT], ["from a newer version", NEWER]])("something %s is left as it is, and the person is told", (_how, damage) => {
  const untouched = async (key: string, what: string, change: () => Promise<unknown>) => {
    host.kv.set(key, structuredClone(damage));
    const all = structuredClone([...host.kv]);
    await expect(change()).rejects.toThrow(said(what));
    expect([...host.kv]).toEqual(all);
  };
  it("the list of dishes", async () => {
    await add("Dal");
    await untouched("shelf", "Your list of dishes", () => add("Soup"));
    await untouched("shelf", "Your list of dishes", () => run("cookbook.import.v1", { name: "f", dishes: [{ name: "Soup", ingredients: ["1 egg"] }] }));
  });
  it("a month of planned meals", async () => {
    const dish = await add("Dal");
    await run("cookbook.week.plan.v1", { dish, date: TODAY });
    await untouched("plan:2026-12", "What you planned for December 2026", () => run("cookbook.week.plan.v1", { dish, date: "2026-12-26" }));
    // Another month is no trouble.
    await run("cookbook.week.plan.v1", { dish, date: "2027-01-05" });
    expect(host.kv.get("plan:2026-12")).toEqual(damage);
  });
  it("the shopping list, which does not stop the week from being planned", async () => {
    const dish = await add("Dal");
    await run("cookbook.shopping.add.v1", { text: "milk" });
    await untouched("shopping", "Your shopping list", () => run("cookbook.shopping.add.v1", { text: "bread" }));
    await run("cookbook.week.plan.v1", { dish, date: TODAY });
    expect(host.kv.get("shopping")).toEqual(damage);
  });
  it("what the person always has at home", async () => {
    await untouched("basics", "What you always have at home", () => run("cookbook.basics.set.v1", { items: ["salt"] }));
  });
  it("a dish, when what the week needs is put on the list", async () => {
    const dish = await add("Dal"), other = await add("Soup");
    for (const d of [dish, other]) await run("cookbook.week.plan.v1", { dish: d, date: TODAY });
    host.kv.set(`dish:${dish}`, structuredClone(damage));
    await run("cookbook.shopping.add.v1", { from: TODAY });
    expect(host.kv.get(`dish:${dish}`)).toEqual(damage);
    expect(await names()).toContain("Dal");
  });
});

it("one row that cannot be read goes along untouched, among dishes, planned meals and things to buy", async () => {
  const dish = await add("Dal");
  await run("cookbook.week.plan.v1", { dish, date: TODAY });
  await run("cookbook.shopping.add.v1", { text: "milk" });
  const odd = { shelf: { id: "d_odd", title: "Biryani" }, "plan:2026-12": { id: "m_odd", day: "2026-12-30", name: "Guests" }, shopping: { id: "l_odd", label: "Candles" } };
  const lists = { shelf: "rows", "plan:2026-12": "meals", shopping: "lines" } as const;
  for (const [key, row] of Object.entries(odd)) { const v = host.kv.get(key) as Record<string, unknown[]>, f = lists[key as keyof typeof lists]; host.kv.set(key, { ...v, [f]: [row, ...(v[f] ?? [])] }); }
  await add("Soup");
  const { meal } = await run("cookbook.week.plan.v1", { dish, date: "2026-12-27" });
  await run("cookbook.shopping.add.v1", { text: "bread" });
  const rows = (key: keyof typeof lists) => (host.kv.get(key) as Record<string, unknown[]>)[lists[key]];
  for (const [key, row] of Object.entries(odd)) expect(rows(key as keyof typeof lists), key).toContainEqual(row);
  // Also when every meal beside it goes.
  for (const m of (rows("plan:2026-12") as { id: string; date: string }[]).filter((x) => x.id !== "m_odd")) await run("cookbook.week.remove.v1", { meal: m.id, date: m.date });
  expect(rows("plan:2026-12")).toEqual([odd["plan:2026-12"]]);
  expect(meal.name).toBe("Dal");
});
