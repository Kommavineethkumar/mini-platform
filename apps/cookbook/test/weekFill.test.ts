import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createTestHost, type TestHost } from "@mini/sdk/testing";
import manifest from "../manifest.json";
import type { DishRow } from "../src/dish";
import { choose, inTurn, isDinner } from "../src/weekFill";
import type { Actions, FillInput, Undo } from "../src/worker";
import worker from "../src/worker";
import { mismatch } from "./schema";

const TODAY = "2026-12-24", FRI = "2026-12-25", SAT = "2026-12-26", SUN = "2026-12-27";
let host: TestHost, restore: () => void;
beforeEach(() => { host = createTestHost({ manifest, now: new Date(2026, 11, 24, 10) }); restore = host.clock.install(); });
afterEach(() => restore());

async function run<K extends keyof Actions & string>(action: K, input: Actions[K]["input"]): Promise<Awaited<Actions[K]["output"]>> {
  const out = await host.run(worker, action, input) as Awaited<Actions[K]["output"]>;
  host.clock.advance(1000);
  expect(mismatch(JSON.parse(JSON.stringify(out)), manifest.actions.find((a) => a.id === action)?.output), action).toBeNull();
  return out;
}
const refusal = async (input: unknown, action: keyof Actions & string = "cookbook.week.fill.v1"): Promise<string> => {
  const before = JSON.stringify([...host.kv]), message = await host.run(worker, action, input as never).then(() => "it went through", (e: Error) => e.message);
  expect(JSON.stringify([...host.kv])).toBe(before);
  return message;
};
const add = async (name: string, minutes: number | null, ingredients = ["1 onion"], over = {}): Promise<string> => (await run("cookbook.dish.add.v1", { name, minutes, ingredients, ...over })).dish.id;
const week = async (): Promise<string[]> => (await run("cookbook.week.get.v1", {})).days.flatMap((d) => d.meals.map((m) => `${d.date.slice(8)} ${m.name}`));
const list = async (): Promise<string[]> => (await run("cookbook.shopping.list.v1", {})).groups.flatMap((g) => g.items.map((i) => `${i.name}${i.amount ? `, ${i.amount}` : ""}`));
const fill = (input: FillInput) => run("cookbook.week.fill.v1", input);
const back = (r: { undo?: Undo }) => { if (!r.undo) throw new Error("nothing to undo"); return host.run(worker, r.undo.action, r.undo.input); };

const row = (id: string, minutes: number | null = 30, tags: string[] = []): DishRow => ({ id, name: id, serves: 4, minutes, tags, items: [] });

describe("which dish goes where", () => {
  it("gives a quick dish to the evening with the least time, not to a free one before it", () => {
    const { picks, empty } = choose([TODAY, FRI, SAT], new Map([[SAT, 15], [FRI, 30]]), [row("a", 15), row("b", 30), row("c", 90)], TODAY);
    expect(picks).toEqual([{ date: TODAY, dish: "c" }, { date: FRI, dish: "b" }, { date: SAT, dish: "a" }]);
    expect(empty).toEqual([]);
  });
  it("leaves a busy evening empty when nothing is known to be quick enough, and says of dishes without a time", () => {
    expect(choose([FRI], new Map([[FRI, 20]]), [row("a", 45), row("b", null)], TODAY)).toEqual({ picks: [], empty: [{ date: FRI, when: "tomorrow", why: "No other dish is known to take 20 minutes or less. 1 dish has no time written down." }] });
  });
  it("plans no dish twice", () => {
    expect(choose([TODAY, FRI], new Map(), [row("a")], TODAY)).toEqual({ picks: [{ date: TODAY, dish: "a" }], empty: [{ date: FRI, when: "tomorrow", why: "There is no other dish to pick." }] });
  });
  it("starts with what was not cooked lately, and takes no dessert for a dinner", () => {
    expect(inTurn([row("a"), row("b"), row("c")], new Map([["a", "2026-12-20"], ["b", "2026-12-10"]])).map((r) => r.id)).toEqual(["c", "b", "a"]);
    expect([row("a", 5, ["Desserts"]), row("b", 5, ["quick"]), row("c", 5, ["sauce"])].map(isDinner)).toEqual([false, true, false]);
  });
});

describe("a week in one step", () => {
  it("keeps what is planned, gives the busy evening a quick dish, joins the shopping, and takes all of it back at once", async () => {
    await add("Biryani", 90, ["500 g rice", "2 onions", "1 bunch cilantro"]);
    await add("Omelette", 10, ["3 eggs", "1 onion", "1 tbsp coriander"]);
    await add("Dal", 40, ["250 g red lentils", "1 onion", "salt"]);
    await run("cookbook.week.plan.v1", { dish: "Dal", date: FRI });
    await run("cookbook.week.plan.v1", { text: "Eating out", date: SUN });
    await run("cookbook.shopping.add.v1", { text: "1 kg rice" });
    const before = JSON.stringify([await week(), await list()]);
    const r = await fill({ days: 4, busy: [{ date: SAT, minutes: 20 }], shopping: true });
    expect(await week()).toEqual(["24 Biryani", "25 Dal", "26 Omelette", "27 Eating out"]);
    expect(r.kept.map((k) => k.name)).toEqual(["Dal", "Eating out"]);
    expect(await list()).toEqual(["Onion, 4", "Cilantro, 1 bunch + 1 tbsp", "Eggs, 3", "Rice, 1.5 kg", "Red lentils, 250 g"]);
    expect(r.shopping).toEqual({ added: expect.arrayContaining(["Rice, 1.5 kg", "Onion, 4", "Cilantro, 1 bunch + 1 tbsp", "Red lentils, 250 g", "Eggs, 3"]), already: [], leftOut: ["salt"], atHome: [], notAdded: [], left: 5 });
    expect(r.message).toBe("Planned Biryani (today), Omelette (Saturday). Kept what was there: Dal (tomorrow) and Eating out (Sunday). Added 5 things for 3 dishes. Left out, because you always have it: salt.");
    await back(r);
    expect(JSON.stringify([await week(), await list()])).toBe(before);
  });
  it("does nothing twice when it is asked again", async () => {
    await add("Dal", 40, ["1 onion"]);
    await fill({ days: 1, shopping: true });
    const r = await fill({ days: 1, shopping: true });
    expect([await week(), await list()]).toEqual([["24 Dal"], ["Onion, 1"]]);
    expect(r.shopping?.already).toEqual(["Dal (today)"]);
    expect(r.undo).toBeUndefined();
  });
  it("leaves days out, takes only the dishes given in their order, and plans for so many people", async () => {
    await add("A", 10); await add("B", 10); await add("C", 10);
    const r = await fill({ days: 3, skip: [FRI], dishes: ["C", "A"], servings: 2 });
    expect(r.planned.map((m) => `${m.date} ${m.name} ${m.servings}`)).toEqual([`${TODAY} C 2`, `${SAT} A 2`]);
    expect([r.empty, r.shopping]).toEqual([[], undefined]);
    expect(await list()).toEqual([]);
  });
  it("says when a dinner they chose takes too long for a busy evening, and leaves it", async () => {
    await add("Roast", 150);
    await run("cookbook.week.plan.v1", { dish: "Roast", date: FRI });
    const r = await fill({ days: 2, busy: [{ date: FRI }] });
    expect(r.kept).toMatchObject([{ name: "Roast", tooLong: true }]);
    expect(r.message).toContain("Roast takes 2 hours 30 minutes, and tomorrow is a busy evening.");
    expect(await week()).toEqual(["25 Roast"]);
  });
  it("never plans a day that is over", async () => {
    await add("Dal", 40);
    expect((await fill({ from: "2026-12-21", days: 4 })).planned.map((m) => m.date)).toEqual([TODAY]);
    expect(await refusal({ from: "2026-12-01", days: 3 })).toBe("Those days are over. Plan from today on.");
  });
  it("refuses what it cannot go by, and changes nothing", async () => {
    expect(await refusal({})).toBe("There are no dishes in the cookbook yet. Add a few first.");
    await add("Dal", 40);
    expect(await refusal({ days: 2, busy: [{ date: SUN }] })).toBe("2026-12-27 in busy is not one of the days to plan, 2026-12-24 to 2026-12-25.");
    expect(await refusal({ busy: [{ date: FRI, minutes: 0 }] })).toContain("busy must be a list");
    expect(await refusal({ busy: "Friday" })).toContain("busy must be a list");
    expect(await refusal({ skip: ["Friday"] })).toContain("must be a real day");
    expect(await refusal({ dishes: ["Pasta"] })).toBe("There is no dish called “Pasta”.");
    expect(await refusal({ avoid: "nuts" })).toContain("must be a list of foods");
  });
});

describe("foods to leave out", () => {
  const satay = (): Promise<string> => add("Satay", 20, ["400 g chicken", "3 tbsp peanut butter"]);

  it("never picks a dish that names one, wherever it is written, nor one nobody wrote down what is in", async () => {
    await satay();
    await add("Noodles", 15, ["200 g noodles"], { steps: ["Scatter roasted groundnuts on top."] });
    await add("Slaw", 15, ["1 cabbage"], { notes: "Mum adds peanuts." });
    await add("Mystery stew", 15, []);
    await add("Dal", 40, ["250 g red lentils"]);
    const r = await fill({ days: 3, avoid: ["peanut allergy"], shopping: true });
    expect(await week()).toEqual(["24 Dal"]);
    expect(r).toMatchObject({ avoid: ["peanut"], leftOut: [{ name: "Noodles", names: ["peanut"] }, { name: "Satay", names: ["peanut"] }, { name: "Slaw", names: ["peanut"] }], unchecked: ["Mystery stew"] });
    expect(r.message).toContain("Mini looked for peanut by name and can miss some, so check the labels.");
    // Said once, for this time: it is not kept as a rule.
    expect((await run("cookbook.avoid.get.v1", {})).items).toEqual([]);
  });
  it("counts what was kept every time, also when nobody says it again", async () => {
    await satay(); await add("Dal", 40);
    await run("cookbook.avoid.change.v1", { add: ["peanuts"] });
    const r = await fill({ days: 2, avoid: ["fish"] });
    expect(r.avoid).toEqual(["peanuts", "fish"]);
    expect(await week()).toEqual(["24 Dal"]);
  });
  it("also counts what this person wrote for their team, and nobody else's word", async () => {
    await satay(); await add("Omelette", 10, ["2 eggs"]);
    host = createTestHost({ manifest, now: new Date(2026, 11, 24, 10), kv: Object.fromEntries(host.kv), context: { workspace: "w1", account: "acc" } } as Parameters<typeof createTestHost>[0]);
    const { collabScopeKey } = await import("@mini/types"), scope = collabScopeKey("workspace", { account: "acc", workspaceId: "w1" }), at = `collab/v1/t/${scope}/eaters`;
    host.kv.set(`me:${scope}`, { v: 1, id: "u1", on: TODAY, in: "Flat 4" });
    host.kv.set(`${at}/meta`, { v: 1 });
    host.kv.set(`${at}/e/n:u1`, { value: { name: "Asha", words: ["peanuts"] }, seq: 1, by: "u1", at: 1 });
    host.kv.set(`${at}/e/n:u2`, { value: { name: "Ben", words: ["eggs"] }, seq: 1, by: "u2", at: 1 });
    const r = await fill({ days: 2 });
    expect([r.avoid, r.planned.map((m) => m.name)]).toEqual([["peanuts"], ["Omelette"]]);
  });
  it("leaves a dinner they chose themselves, says what it names, and buys nothing for it", async () => {
    await satay();
    await run("cookbook.week.plan.v1", { dish: "Satay", date: FRI });
    const r = await fill({ days: 2, avoid: ["peanuts"], shopping: true });
    expect(await week()).toEqual(["25 Satay"]);
    expect(await list()).toEqual([]);
    expect(r.shopping?.notAdded).toEqual(["Satay (tomorrow)"]);
    expect(r.message).toContain("Look at Satay (tomorrow): it has peanuts.");
  });
  it("asks which foods instead of guessing what a way of eating leaves out", async () => {
    await add("Dal", 40);
    for (const way of ["vegan", "coeliac", "Vegetarian"]) expect(await refusal({ avoid: [way] })).toMatch(/In place of “.*”, write what you do not eat, like meat, fish\. Ask the person which foods\./);
    expect(await refusal({ add: ["halal"] }, "cookbook.avoid.change.v1")).toContain("Ask the person which foods.");
  });
  it("reads a food however it is said", async () => {
    for (const said of ["allergic to peanuts", "Peanut allergy", "peanut-free", "I'm allergic to peanuts", "no peanuts", "very allergic to any peanuts"]) {
      const r = await run("cookbook.avoid.change.v1", { add: [said] });
      expect(r.items.map((w) => w.toLowerCase().replace(/s$/, "")), said).toEqual(["peanut"]);
      await back(r);
    }
    expect((await run("cookbook.avoid.change.v1", { add: ["lactose intolerant"] })).items).toEqual(["lactose"]);
  });
  it("is kept until the person takes it off, by name, and can be taken back", async () => {
    await satay();
    await run("cookbook.week.plan.v1", { dish: "Satay", date: FRI });
    const r = await run("cookbook.avoid.change.v1", { add: ["peanuts", "Peanuts", "fish"] });
    expect(r).toMatchObject({ items: ["peanuts", "fish"], planned: ["Satay (tomorrow)"], message: "Mini leaves out dishes with peanuts and fish. Already planned with it: Satay (tomorrow)." });
    expect((await run("cookbook.week.get.v1", {}))).toMatchObject({ avoid: ["peanuts", "fish"], days: [{}, { meals: [{ notFor: "Has peanuts" }] }, {}, {}, {}, {}, {}] });
    expect(await refusal({ remove: ["eggs"] }, "cookbook.avoid.change.v1")).toBe("“eggs” is not one of the foods to leave out. They are: peanuts and fish.");
    expect(await refusal({}, "cookbook.avoid.change.v1")).toBe("Say which foods to add or to remove.");
    const off = await run("cookbook.avoid.change.v1", { remove: ["Fish"] });
    expect(off.items).toEqual(["peanuts"]);
    await back(off);
    expect((await run("cookbook.avoid.get.v1", {})).items).toEqual(["peanuts", "fish"]);
  });
  it("still plans a dish they name themselves, and says so", async () => {
    await satay();
    await run("cookbook.avoid.change.v1", { add: ["peanuts"] });
    expect((await run("cookbook.week.plan.v1", { dish: "Satay" })).message).toBe("Planned Satay for 4, today. It has peanuts, which you leave out.");
  });
});
