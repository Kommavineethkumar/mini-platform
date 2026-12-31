// What a newer Cookbook wrote and this one does not know is the person's all the same: a change beside it, or in the same record, leaves it there.
import { createTestHost, type TestHost } from "@mini/sdk/testing";
import { afterEach, beforeEach, expect, it } from "vitest";
import manifest from "../manifest.json";
import worker, { type Actions } from "../src/worker";

const TODAY = "2026-12-24", PLAN = "plan:2026-12";
let host: TestHost, restore: () => void;
beforeEach(() => { host = createTestHost({ manifest, now: new Date(2026, 11, 24, 10) }); restore = host.clock.install(); });
afterEach(() => restore());
const run = async <K extends keyof Actions & string>(action: K, input: Actions[K]["input"]) => { const out = await host.run(worker, action, input) as Awaited<Actions[K]["output"]>; host.clock.advance(1000); return out; };
type Row = Record<string, unknown>;
const add = async (name: string) => (await run("cookbook.dish.add.v1", { name, ingredients: ["2 onions"] })).dish.id;
const rows = (key: string, field: string) => (host.kv.get(key) as Record<string, Row[]>)[field] ?? [];
const more = (key: string, field: string, with_: Row) => { const v = host.kv.get(key) as Record<string, Row[]>; host.kv.set(key, { ...v, [field]: (v[field] ?? []).map((r) => ({ ...r, ...with_ })), theme: "dark" }); return structuredClone(rows(key, field)); };

it("a dish keeps it when it is planned, changed, and changed back", async () => {
  const dish = await add("Dal"), key = `dish:${dish}`, newer = { ...host.kv.get(key) as Row, nutrition: { kcal: 420 } };
  host.kv.set(key, structuredClone(newer));
  await run("cookbook.week.plan.v1", { dish, date: TODAY });
  await run("cookbook.shopping.add.v1", { from: TODAY });
  expect(host.kv.get(key)).toEqual(newer);
  const { undo } = await run("cookbook.dish.update.v1", { id: dish, name: "Dal tadka" });
  expect(host.kv.get(key)).toEqual({ ...newer, name: "Dal tadka" });
  await host.run(worker, undo?.action ?? "", undo?.input);
  expect(host.kv.get(key)).toEqual(newer);
});

it("a planned meal, a line to buy and a thing at home keep it when another one is added beside them", async () => {
  const dish = await add("Dal");
  await run("cookbook.week.plan.v1", { dish, date: TODAY });
  await run("cookbook.shopping.add.v1", { text: "milk" });
  await run("cookbook.pantry.add.v1", { text: "rice" });
  const meals = more(PLAN, "meals", { guests: ["Asha"] }), lines = more("shopping", "lines", { shop: "Corner shop" }), things = more("pantry", "items", { shelf: 2 });
  await run("cookbook.week.plan.v1", { dish, date: "2026-12-26" });
  await run("cookbook.shopping.add.v1", { text: "bread" });
  await run("cookbook.pantry.add.v1", { text: "couscous" });
  for (const [key, field, was] of [[PLAN, "meals", meals], ["shopping", "lines", lines], ["pantry", "items", things]] as const) {
    expect(rows(key, field), key).toHaveLength(2);
    for (const r of was) expect(rows(key, field), key).toContainEqual(r);
    expect(host.kv.get(key), key).toMatchObject({ theme: "dark" });
  }
  const { id, date } = rows(PLAN, "meals")[0] as { id: string; date: string };
  await run("cookbook.week.change.v1", { meal: id, date, to: "2027-01-02" });
  expect(rows("plan:2027-01", "meals")).toMatchObject([{ id, guests: ["Asha"] }]);
});
