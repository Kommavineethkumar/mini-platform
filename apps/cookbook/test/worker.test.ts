import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { checkWidgetData } from "@mini/sdk";
import { parseKeptAbout, parseKeptList } from "@mini/sdk/kept";
import { parsePageLinks } from "@mini/sdk/page-links";
import { createTestHost, type TestHost } from "@mini/sdk/testing";
import { checkLauncherScreen, launcherActionAllowed, launcherCommandsOf } from "@mini/types/launcher";
import { redactWidgetOutput } from "@mini/types/redaction";
import manifest from "../manifest.json";
import { SAMPLES } from "../src/samples";
import type { Actions, Undo } from "../src/worker";
import worker from "../src/worker";
import { mismatch } from "./schema";

const TODAY = "2026-12-24";
let host: TestHost, restore: () => void;
beforeEach(() => { host = createTestHost({ manifest, now: new Date(2026, 11, 24, 10) }); restore = host.clock.install(); });
afterEach(() => restore());

/** Runs an action and holds its answer to the manifest's schema. */
async function run<K extends keyof Actions & string>(action: K, input: Actions[K]["input"]): Promise<Awaited<Actions[K]["output"]>> {
  const out = await host.run(worker, action, input) as Awaited<Actions[K]["output"]>;
  host.clock.advance(1000);
  expect(mismatch(JSON.parse(JSON.stringify(out)), manifest.actions.find((a) => a.id === action)?.output), action).toBeNull();
  return out;
}
const refusal = async <K extends keyof Actions & string>(action: K, input: unknown): Promise<string> => {
  const before = JSON.stringify([...host.kv]);
  const message = await host.run(worker, action, input as Actions[K]["input"]).then(() => "it went through", (e: Error) => e.message);
  expect(JSON.stringify([...host.kv])).toBe(before);
  return message;
};
const back = async (r: { undo?: Undo | null }): Promise<void> => { if (!r.undo) throw new Error("nothing to undo"); expect(r.undo.title.length).toBeLessThanOrEqual(80); await host.run(worker, r.undo.action, r.undo.input); };
const add = async (name: string, ingredients: string[] = [], over = {}): Promise<string> => (await run("cookbook.dish.add.v1", { name, ingredients, ...over })).dish.id;
const names = async (query?: string): Promise<string[]> => (await run("cookbook.dishes.search.v1", query ? { query } : {})).dishes.map((d) => d.name);
const list = async (): Promise<string[]> => (await run("cookbook.shopping.list.v1", {})).groups.flatMap((g) => g.items.map((i) => `${i.ticked ? "x " : ""}${i.name}${i.amount ? `, ${i.amount}` : ""}`));
const plan = async (dish: string, date = TODAY, servings?: number): Promise<string> => (await run("cookbook.week.plan.v1", { dish, date, ...(servings ? { servings } : {}) })).meal.id;
const week = async (from?: string): Promise<string[]> => (await run("cookbook.week.get.v1", from ? { from } : {})).days.flatMap((d) => d.meals.map((m) => `${d.date.slice(5)} ${m.name}${m.servings ? ` ${m.servings}` : ""}`));

it("declares exactly the actions it has, and none that looks may change something", () => {
  expect(manifest.actions.filter((a) => a.handler === "worker").map((a) => a.id).sort()).toEqual(Object.keys(worker).sort());
  for (const a of manifest.actions) expect("preview" in a, a.id).toBe(a.sideEffect !== "none");
});

describe("dishes", () => {
  it("keeps one from its fields, finds it, and reads it for more people without changing it", async () => {
    const r = await run("cookbook.dish.add.v1", { name: "Palak paneer", serves: 2, minutes: 40, ingredients: ["200 g paneer, cubed", "salt to taste"], steps: ["1. Cook for 20 minutes."], tags: ["quick"], source: "example.com/x" });
    expect(r.message).toBe("Added Palak paneer with 2 ingredients and 1 step.");
    expect(r.dish).toMatchObject({ source: "https://example.com/x", steps: ["Cook for 20 minutes."], serves: 2 });
    expect(await names("paneer quick")).toEqual(["Palak paneer"]);
    const us = await run("cookbook.dish.get.v1", { name: "palak", servings: 4, measures: "us" }); expect(us.dish.ingredients.map((i) => i.text)).toEqual(["14 oz paneer, cubed", "salt to taste"]);
    expect(await refusal("cookbook.dish.get.v1", { name: "palak", measures: "old" })).toBe("measures must be metric or us.");
    const six = await run("cookbook.dish.get.v1", { name: "palak", servings: 6 });
    expect(six.dish).toMatchObject({ serves: 2, servings: 6, unscaled: false });
    expect(six.dish.ingredients.map((i) => i.text)).toEqual(["600 g paneer, cubed", "salt to taste"]);
    expect((await run("cookbook.dish.get.v1", { id: r.dish.id })).dish.ingredients[0]).toEqual({ text: "200 g paneer, cubed", heading: false, amount: { min: 200 }, unit: "g", item: "paneer", note: "cubed" });
    await back(r);
    expect(await names()).toEqual([]);
  });
  it("keeps the page it came from where the worker runs, which has no URL", async () => {
    vi.stubGlobal("URL", undefined);
    try { expect((await run("cookbook.dish.add.v1", { name: "Dal", source: "https://example.com/dal" })).dish.source).toBe("https://example.com/dal"); } finally { vi.unstubAllGlobals(); }
  });
  it("keeps one from a whole text, and a field beside it wins", async () => {
    const r = await run("cookbook.dish.add.v1", { text: "Toast\nServes 1\nIngredients\n2 slices bread\nMethod\nToast it.", name: "Plain toast" });
    expect(r.dish).toMatchObject({ name: "Plain toast", serves: 1, steps: ["Toast it."] });
  });
  it("counts what is needed, not the headings between", async () => {
    expect((await run("cookbook.dish.add.v1", { name: "Dal", ingredients: ["For the pan:", "1 onion"] })).message).toBe("Added Dal with 1 ingredient.");
  });
  it("changes only the fields given, and undoes it unless it was changed again", async () => {
    const id = await add("Dal", ["1 cup dal"], { minutes: 30, notes: "x" });
    const a = await run("cookbook.dish.update.v1", { id, name: "Dal fry", minutes: null });
    expect(a.dish).toMatchObject({ name: "Dal fry", minutes: null, notes: "x" });
    expect(a.message).toBe("Saved Dal fry.");
    const b = await run("cookbook.dish.update.v1", { id, notes: "y" });
    await expect(back(a)).rejects.toThrow("It was changed again since, so it was left as it is.");
    await back(b);
    await back(a);
    expect((await run("cookbook.dish.get.v1", { id })).dish).toMatchObject({ name: "Dal", minutes: 30, notes: "x" });
    expect(await names()).toEqual(["Dal"]);
    expect((await run("cookbook.dish.update.v1", { id, name: "Dal" })).undo).toBeUndefined();
  });
  it("makes changes again that were undone, the first one first", async () => {
    const all = () => JSON.stringify([...["shelf", "basics", "plan:2026-12"].map((k) => host.kv.get(k)), Object.values((host.kv.get("shopping") as { lines?: object } | undefined)?.lines ?? {})]);
    const made = await run("cookbook.dish.add.v1", { name: "Dal", ingredients: ["1 cup dal"] }), stands = [all()], undos: Undo[] = [];
    const keep = (r: { undo?: Undo | null }) => { if (r.undo) undos.unshift(r.undo); stands.push(all()); };
    keep(await run("cookbook.week.plan.v1", { dish: made.dish.id, date: TODAY }));
    keep(await run("cookbook.shopping.add.v1", { text: "milk" }));
    keep(await run("cookbook.dish.delete.v1", { id: made.dish.id }));
    const turn = async (u: Undo) => (await host.run(worker, u.action, u.input) as { undo: Undo }).undo, again: Undo[] = [];
    for (const [i, u] of undos.entries()) { again.unshift(await turn(u)); expect(all()).toBe(stands[stands.length - 2 - i]); }
    for (const [i, u] of again.entries()) { await turn(u); expect(all()).toBe(stands[i + 1]); }
    for (const u of undos) await turn(u);
    expect(all()).toBe(stands[0]);
  });
  it("deletes and brings back, and the day it was planned for keeps its name meanwhile", async () => {
    const id = await add("Dal", ["1 cup dal"]);
    await plan(id);
    const r = await run("cookbook.dish.delete.v1", { name: "dal" });
    expect(r.message).toBe("Deleted Dal.");
    expect(host.kv.has(`dish:${id}`)).toBe(false);
    expect((await run("cookbook.week.get.v1", {})).days[0]?.meals[0]).toMatchObject({ name: "Dal", dish: null });
    await back(r);
    await expect(back(r)).rejects.toThrow("That can no longer be undone.");
    expect((await run("cookbook.week.get.v1", {})).days[0]?.meals[0]).toMatchObject({ name: "Dal", dish: id });
  });
  it("says what is wrong and changes nothing", async () => {
    await add("Dal fry"); await add("Dal makhani");
    expect(await refusal("cookbook.dish.add.v1", {})).toBe("Give the dish a name.");
    expect(await refusal("cookbook.dish.add.v1", { name: "dal FRY" })).toBe("You already have a dish called “dal FRY”. Use another name.");
    expect(await refusal("cookbook.dish.add.v1", { name: "X", source: "javascript:alert(1)" })).toMatch(/Give a web address/);
    expect(await refusal("cookbook.dish.add.v1", { name: "X", ingredients: "salt" })).toBe("ingredients must be a list of lines of text.");
    expect(await refusal("cookbook.dish.add.v1", { name: "X", serves: "4" })).toMatch(/whole number/);
    expect(await refusal("cookbook.dish.get.v1", { name: "dal" })).toBe("Several dishes fit “dal”: Dal fry, Dal makhani. Say which one.");
    expect(await refusal("cookbook.dish.get.v1", { name: "pie" })).toBe("There is no dish called “pie”.");
    expect(await refusal("cookbook.dish.get.v1", {})).toBe("Say which dish: its id or its name.");
    expect(await refusal("cookbook.dish.get.v1", { name: "dal fry", servings: 0 })).toBe("servings must be a whole number from 1 to 1000.");
    expect(await refusal("cookbook.dish.update.v1", { id: "nope", name: "X" })).toBe("That dish is not here any more.");
    expect(await refusal("cookbook.undo.v1", { id: "nope" })).toBe("That can no longer be undone.");
  });
  it("opens one key for the list, however many dishes there are", async () => {
    for (let i = 0; i < 60; i++) await add(`Dish ${i}`, ["1 onion", "200 g flour"]);
    host.calls.length = 0;
    const r = await run("cookbook.dishes.search.v1", { limit: 10 });
    expect([r.dishes.length, r.count, r.more, r.total]).toEqual([10, 60, 50, 60]);
    expect(host.calls).toHaveLength(1);
    expect((host.kv.get("undo") as { items: unknown[] }).items.length).toBeLessThanOrEqual(30);
  });
});

describe("the week", () => {
  it("plans dishes and lines, moves, changes and removes them, each with a way back", async () => {
    const id = await add("Dal", ["1 cup dal"], { serves: 3 });
    const a = await run("cookbook.week.plan.v1", { dish: "dal", date: "2026-12-26" });
    expect(a.message).toBe("Planned Dal for 3, Saturday.");
    expect((await run("cookbook.week.plan.v1", { text: "Leftovers" })).message).toBe("Planned Leftovers, today.");
    const moved = await run("cookbook.week.change.v1", { meal: a.meal.id, date: "2026-12-26", to: "2026-12-25", servings: 6 });
    expect(moved.message).toBe("Moved Dal to tomorrow, for 6.");
    expect(await week()).toEqual(["12-24 Leftovers", "12-25 Dal 6"]);
    await back(moved);
    expect(await week()).toEqual(["12-24 Leftovers", "12-26 Dal 3"]);
    const gone = await run("cookbook.week.remove.v1", { meal: a.meal.id, date: "2026-12-26" });
    expect(gone.message).toBe("Took Dal off Saturday.");
    await back(gone);
    expect(await week("2026-12-20")).toEqual(["12-24 Leftovers", "12-26 Dal 3"]);
    expect((await run("cookbook.week.plan.v1", { dish: id })).meal).toMatchObject({ date: TODAY, dish: id, servings: 3 });
  });
  it("moves over the end of a month and a year, and back", async () => {
    const id = await plan(await add("Dal"), "2026-12-31");
    const r = await run("cookbook.week.change.v1", { meal: id, date: "2026-12-31", to: "2027-01-02" });
    expect(host.kv.has("plan:2026-12")).toBe(false);
    expect(await week("2026-12-30")).toEqual(["01-02 Dal 4"]);
    await back(r);
    expect(host.kv.has("plan:2027-01")).toBe(false);
    expect(await week("2026-12-30")).toEqual(["12-31 Dal 4"]);
  });
  it("says what is wrong", async () => {
    expect(await refusal("cookbook.week.plan.v1", {})).toBe("Say what to plan: a dish, or text like “Leftovers”.");
    expect(await refusal("cookbook.week.plan.v1", { dish: "pie" })).toBe("There is no dish called “pie”. To plan it without a dish, give it as text.");
    expect(await refusal("cookbook.week.plan.v1", { text: "x", date: "2026-02-30" })).toBe("date must be a real day written like 2026-12-24.");
    expect(await refusal("cookbook.week.get.v1", { from: "monday" })).toBe("from must be a real day written like 2026-12-24.");
    const line = (await run("cookbook.week.plan.v1", { text: "Eating out" })).meal.id;
    expect(await refusal("cookbook.week.change.v1", { meal: line, date: TODAY, servings: 3 })).toBe("Only a dish has servings.");
    expect(await refusal("cookbook.week.change.v1", { meal: line, date: "2026-12-25", to: TODAY })).toBe("That is not on this day any more.");
    expect(await refusal("cookbook.week.remove.v1", { meal: "nope", date: TODAY })).toBe("That is not on this day any more.");
  });
});

describe("shopping", () => {
  const dinners = async (): Promise<void> => {
    await add("Palak paneer", ["200 g paneer, cubed", "2 onions", "2 tbsp oil", "Salt to taste"]);
    await add("Mattar paneer", ["0.5 kg paneer", "3 onions", "1 cup peas", "salt"], { serves: 4 });
    await plan("Palak paneer", "2026-12-24");
    await plan("Mattar paneer", "2026-12-26");
  };
  it("adds a week once, with the same things added up and the basics left out", async () => {
    await dinners();
    const r = await run("cookbook.shopping.add.v1", {});
    expect(r.message).toBe("Added 3 things for 2 dishes. Left out, because you always have them: oil and salt.");
    expect(await list()).toEqual(["Onions, 5", "Peas, 1 cup", "Paneer, 700 g"]);
    const again = await run("cookbook.shopping.add.v1", {});
    expect(again.message).toBe("Palak paneer (today) and Mattar paneer (Saturday) were already on your list.");
    expect(again.added).toEqual([]);
    expect(again.undo).toBeUndefined();
    expect(await list()).toEqual(["Onions, 5", "Peas, 1 cup", "Paneer, 700 g"]);
    await back(r);
    expect(await list()).toEqual([]);
    expect((await run("cookbook.week.needs.v1", {})).meals.map((m) => m.state)).toEqual(["new", "new"]);
  });
  it("adds only what is new, also after the first things were bought and cleared", async () => {
    await dinners();
    await run("cookbook.shopping.add.v1", { from: TODAY, days: 1 });
    await run("cookbook.shopping.tick.v1", { name: "paneer" });
    await run("cookbook.shopping.remove.v1", { ticked: true });
    expect((await run("cookbook.week.needs.v1", {})).meals).toMatchObject([{ name: "Palak paneer", when: "today", state: "there", shoppedFor: 4 }, { name: "Mattar paneer", state: "new", shoppedFor: null }]);
    const r = await run("cookbook.shopping.add.v1", {});
    expect(r.message).toBe("Added 3 things for Mattar paneer. Palak paneer (today) was already on your list. Left out, because you always have it: salt.");
    expect(await list()).toEqual(["Onions, 5", "Peas, 1 cup", "Paneer, 500 g"]);
  });
  it("replaces a dinner that is asked for again, and never doubles it", async () => {
    await dinners();
    await run("cookbook.shopping.add.v1", {});
    const { days } = await run("cookbook.week.get.v1", {}), meal = days[0]?.meals[0]?.id ?? "";
    await run("cookbook.week.change.v1", { meal, date: TODAY, servings: 8 });
    expect((await run("cookbook.week.needs.v1", { days: 1 })).meals[0]).toMatchObject({ state: "changed", servings: 8, shoppedFor: 4 });
    await run("cookbook.shopping.add.v1", { meals: [meal], again: true });
    expect(await list()).toEqual(["Onions, 7", "Peas, 1 cup", "Paneer, 900 g"]);
  });
  it("adds one dish for some people, and does not add it twice unasked", async () => {
    await dinners();
    expect((await run("cookbook.shopping.add.v1", { dish: "palak", servings: 6 })).message).toBe("Added 2 things for Palak paneer. Left out, because you always have them: oil and salt.");
    expect((await run("cookbook.shopping.add.v1", { dish: "palak" })).message).toBe("Palak paneer is already on your list.");
    expect(await list()).toEqual(["Onions, 3", "Paneer, 300 g"]);
    await run("cookbook.shopping.add.v1", { dish: "palak", again: true });
    expect(await list()).toEqual(["Onions, 5", "Paneer, 500 g"]);
  });
  it("takes what is typed and says what became of it", async () => {
    expect((await run("cookbook.shopping.add.v1", { text: "2 onions" })).message).toBe("Added Onions, 2.");
    expect((await run("cookbook.shopping.add.v1", { text: "3 onions" })).message).toBe("Added to Onions: 5 in all.");
    expect((await run("cookbook.shopping.add.v1", { text: "Onion" })).message).toBe("Onions is already on your list.");
    expect((await run("cookbook.shopping.add.v1", { text: "milk, bread, onions" })).message).toBe("Added 2 things. Already there: Onions.");
    const salt = await run("cookbook.shopping.add.v1", { text: "salt" });
    expect(salt.message).toBe("Added Salt.");
    await back(salt);
    expect(await list()).toEqual(["Onions, 5", "Milk", "Bread"]);
  });
  it("ticks by name or id, puts ticked things last, and clears them with a way back", async () => {
    await run("cookbook.shopping.add.v1", { text: "2 onions\ncarrots\nred onions" });
    const r = await run("cookbook.shopping.tick.v1", { name: "onion" });
    expect(r.message).toBe("Ticked Onions. 2 things left.");
    expect(await list()).toEqual(["Carrots", "Red onions", "x Onions, 2"]);
    // Ticked again on a card that had not caught up: nothing changed, so there is nothing to take back.
    expect((await run("cookbook.shopping.tick.v1", { id: r.item.id, ticked: true })).undo).toBeNull();
    await back(r);
    await run("cookbook.shopping.tick.v1", { name: "carrot" });
    await run("cookbook.shopping.tick.v1", { name: "red onion" });
    expect((await run("cookbook.shopping.tick.v1", { name: "onions" })).message).toBe("Ticked Onions. That was the last one.");
    const cleared = await run("cookbook.shopping.remove.v1", { ticked: true });
    expect(cleared.message).toBe("Took 3 ticked things off the list.");
    expect(await list()).toEqual([]);
    await back(cleared);
    expect(await list()).toEqual(["x Carrots", "x Red onions", "x Onions, 2"]);
  });
  it("changes amount, name and group of a line, and says where it went", async () => {
    const id = (await run("cookbook.shopping.add.v1", { text: "quux" })).added[0]?.id ?? "";
    const r = await run("cookbook.shopping.change.v1", { id, amount: "2 packets", group: "Household" });
    expect(r.message).toBe("Quux, 2 packets is now under Household.");
    expect(r.item).toMatchObject({ group: "home", amount: "2 packets" });
    await back(r);
    expect(await list()).toEqual(["Quux"]);
    expect(await refusal("cookbook.shopping.change.v1", { id, group: "Cellar" })).toMatch(/There is no group “Cellar”/);
    expect(await refusal("cookbook.shopping.change.v1", { id, name: " " })).toBe("Give it a name.");
  });
  it("empties the list, and then the week can be added as if for the first time", async () => {
    await dinners();
    await run("cookbook.shopping.add.v1", {});
    const r = await run("cookbook.shopping.remove.v1", { everything: true });
    expect(r).toMatchObject({ message: "Emptied the shopping list.", removed: 3, left: 0 });
    expect((await run("cookbook.week.needs.v1", {})).meals.every((m) => m.state === "new")).toBe(true);
    await back(r);
    expect((await run("cookbook.week.needs.v1", {})).meals.every((m) => m.state === "there")).toBe(true);
  });
  it("keeps the list of basics", async () => {
    expect((await run("cookbook.basics.get.v1", {})).items).toEqual(["Salt", "Water", "Oil"]);
    const r = await run("cookbook.basics.set.v1", { items: ["salt", "Salt", " onions "] });
    expect(r.items).toEqual(["Salt", "Onions"]);
    await dinners();
    expect((await run("cookbook.shopping.add.v1", { dish: "palak" })).leftOut).toEqual(["onions", "salt"]);
    await back(r);
    expect((await run("cookbook.basics.get.v1", {})).items).toEqual(["Salt", "Water", "Oil"]);
  });
  it("says what is wrong", async () => {
    expect(await refusal("cookbook.shopping.add.v1", { text: "  " })).toBe("Say what to buy, like “2 onions” or “milk”.");
    expect(await refusal("cookbook.shopping.add.v1", {})).toBe("No dish is planned from today on. Plan one first, or say what to buy.");
    expect(await refusal("cookbook.shopping.add.v1", { days: 90 })).toBe("days must be a whole number from 1 to 31.");
    expect(await refusal("cookbook.shopping.tick.v1", { name: "milk" })).toBe("“milk” is not on the shopping list.");
    expect(await refusal("cookbook.shopping.tick.v1", { id: "nope" })).toBe("That is not on the shopping list any more.");
    expect(await refusal("cookbook.shopping.remove.v1", {})).toBe("Say what to take off: ids, ticked or everything.");
    expect(await refusal("cookbook.shopping.remove.v1", { ticked: true })).toBe("Nothing is ticked.");
    await run("cookbook.shopping.add.v1", { text: "red onions\nspring onions" });
    expect(await refusal("cookbook.shopping.tick.v1", { name: "onions" })).toBe("Several things fit “onions”: Red onions and Spring onions. Say which one.");
    expect(await refusal("cookbook.basics.set.v1", { items: "salt" })).toBe("items must be a list of names, like Salt.");
    expect(await refusal("cookbook.shopping.add.v1", { text: Array.from({ length: 401 }, (_, i) => `q${"abcdefghij"[i % 10]}${"abcdefghij"[Math.floor(i / 10) % 10]}${"abcdefghij"[Math.floor(i / 100)]}`).join("\n") })).toMatch(/holds up to 400 things/);
  });
  it("keeps both of two changes made at the same moment", async () => {
    await Promise.all([run("cookbook.shopping.add.v1", { text: "milk" }), run("cookbook.shopping.add.v1", { text: "bread" }), run("cookbook.dish.add.v1", { name: "Dal" })]);
    expect((await list()).sort()).toEqual(["Bread", "Milk"]);
    expect(await names()).toEqual(["Dal"]);
  });
});

describe("in the rest of Mini", () => {
  it("has launcher commands that Mini can run", () => { expect(launcherCommandsOf(manifest)).toHaveLength(2); });
  it("answers “Find a dish” with every dish and only allowed steps", async () => {
    const empty = await run("cookbook.launcher.dishes.v1", {});
    expect(checkLauncherScreen(empty)).toBeNull();
    for (const s of SAMPLES.slice(0, 3)) await run("cookbook.dish.add.v1", s);
    expect(await run("cookbook.launcher.dishes.v1", { query: "sesame" })).toMatchObject({ items: [{ title: "Egg fried rice" }] });
    const s = await run("cookbook.launcher.dishes.v1", {});
    expect(checkLauncherScreen(s)).toBeNull();
    if (s.screen !== "list" || !("items" in s) || !s.items) throw new Error("a list of items");
    expect(s.items.map((i) => i.title)).toEqual(["Egg fried rice", "Paneer and peas", "Red lentil soup with lemon"]);
    for (const a of s.items.flatMap((i) => i.actions ?? [])) {
      expect(launcherActionAllowed(manifest, a), a.title).toBe(true);
      if (a.do === "run") await host.run(worker, a.action, a.input);
    }
    expect(await week()).toHaveLength(3);
  });
  it("shows tonight's dinner and how much is left to buy", async () => {
    const none = await run("cookbook.widget.tonight.v1", {});
    expect(checkWidgetData(none)).toBeNull();
    expect(none).toMatchObject({ kind: "empty", empty: { text: "Nothing planned for tonight" } });
    await add("Dal", ["1 cup dal", "2 onions"], { minutes: 30 });
    await plan("Dal", TODAY, 2);
    await plan("Dal", "2026-12-25");
    await run("cookbook.shopping.add.v1", { days: 1 });
    const w = await run("cookbook.widget.tonight.v1", {});
    expect(checkWidgetData(w)).toBeNull();
    expect(w).toMatchObject({ kind: "list", items: [{ title: "Dal", subtitle: "For 2 · 30 minutes" }], footer: { text: "2 things to buy" } });
  });
  it("plans dinner from the box: a dish by its name, anything else as it was typed", async () => {
    await add("Dal", ["1 cup dal"], { minutes: 30 });
    const box = (await run("cookbook.widget.tonight.v1", {})).add;
    for (const words of ["dal", "Leftovers"]) await host.run(worker, box?.id ?? "", { ...box?.input, [box?.field ?? ""]: words });
    expect((await run("cookbook.widget.tonight.v1", {})).items).toMatchObject([{ title: "Dal", icon: "book" }, { title: "Leftovers", icon: "note" }]);
    await run("cookbook.week.plan.v1", { date: "2026-12-26", text: "Dal" });
    expect(await week()).toContain("12-26 Dal"); // as a line: a dish would say for how many
  });
  it("is a shopping list to tick off and add to, with Undo and a glance that is a count", async () => {
    const widget = async () => { const w = await run("cookbook.widget.shopping.v1", {}); expect(checkWidgetData(w)).toBeNull(); return w; };
    const none = await widget(), box = none.add;
    expect(none).toMatchObject({ kind: "empty", empty: { text: "Nothing to buy." }, glance: { text: "Nothing to buy" } });
    await host.run(worker, box?.id ?? "", { [box?.field ?? ""]: "2 onions, milk" });
    const w = await widget();
    expect(w).toMatchObject({ kind: "list", value: 2, subtitle: "to buy", glance: { text: "2 to buy" } });
    const onions = w.items?.find((i) => /onion/i.test(i.title));
    expect(onions).toMatchObject({ badge: "2", action: { icon: "check", done: "Ticked off" } });
    await host.run(worker, onions?.action?.id ?? "", onions?.action?.input);
    expect(await widget()).toMatchObject({ value: 1, glance: { text: "1 to buy" } });
    await host.run(worker, onions?.action?.undo?.id ?? "", onions?.action?.undo?.input);
    expect(await widget()).toEqual(w);
    for (const ctx of [{ surface: "topbar" as const }, { presenting: true }, { locked: true }]) expect(JSON.stringify(redactWidgetOutput(w, "private", ctx))).not.toMatch(/onion|milk/i);
    for (const x of manifest.widgets) expect(checkWidgetData(x.preview), x.id).toBeNull();
  });
  it("shows no word of the person's where others may look, and has a believable preview", async () => {
    await run("cookbook.week.plan.v1", { text: "Secret supper" });
    const w = await run("cookbook.widget.tonight.v1", {}), [widget] = manifest.widgets;
    for (const ctx of [{ surface: "topbar" as const }, { presenting: true }, { locked: true }, { surface: "team" as const }]) expect(JSON.stringify(redactWidgetOutput(w, widget?.privacy, ctx)), JSON.stringify(ctx)).not.toMatch(/Secret/);
    expect(checkWidgetData(widget?.preview)).toBeNull();
  });
});

it("reads junk in storage as nothing, and does not write over it", async () => {
  for (const key of ["shelf", "shopping", "basics", "undo", "plan:2026-12"]) host.kv.set(key, [5]);
  expect(await names()).toEqual([]);
  expect(await list()).toEqual([]);
  expect(await week()).toEqual([]);
  expect(await refusal("cookbook.dish.add.v1", { name: "Dal" })).toContain("Your list of dishes could not be read.");
  host.kv.delete("shelf");
  await add("Dal");
  expect(await names()).toEqual(["Dal"]);
});

it("adds up what to buy for some days with what is left on the list, and changes nothing", async () => {
  expect(await run("cookbook.shopping.needed.v1", {})).toMatchObject({ from: TODAY, to: "2026-12-30", dinners: [], count: 0, text: "" });
  await plan(await add("Dal", ["2 onions", "200 g lentils", "salt"], { serves: 2 }), "2026-12-25", 4);
  await plan(await add("Soup", ["1 onion"], { serves: 2 }), "2027-01-20", 2);
  await run("cookbook.shopping.add.v1", { text: "milk\n1 onion\nbread" });
  await run("cookbook.shopping.tick.v1", { name: "bread" });
  const before = JSON.stringify([...host.kv]);
  const r = await run("cookbook.shopping.needed.v1", { days: 3 });
  expect(JSON.stringify([...host.kv])).toBe(before);
  expect(r).toMatchObject({ to: "2026-12-26", dinners: ["Dal (tomorrow)"], count: 3, leftOut: ["salt"] });
  expect(r.text.split("\n").filter((l) => l.startsWith("- "))).toEqual(["- [ ] Onion, 5", "- [ ] Milk", "- [ ] Lentils, 400 g"]);
  // On the list already: added up once.
  await run("cookbook.shopping.add.v1", { days: 3 });
  expect((await run("cookbook.shopping.needed.v1", { days: 3 })).text).toBe(r.text);
  expect(await refusal("cookbook.shopping.needed.v1", { days: 0 })).toContain("from 1 to 31");
});

describe("on Notes' shelf", () => {
  const shelf = async (input = {}) => { const r = await run("cookbook.kept.list.v1", input); expect(parseKeptList(JSON.parse(JSON.stringify(r)))).toEqual(r); return r; };
  const about = async (url: string) => { const r = await run("cookbook.kept.about.v1", { subject: { kind: "page", url } }); expect(parseKeptAbout(JSON.parse(JSON.stringify(r)))).toEqual(r); return r.sections.flatMap((s) => s.items.map((i) => i.title)); };
  it("lists dishes, the newest first, page by page, and finds them by words", async () => {
    expect(await shelf()).toEqual({ sources: [{ id: "dishes", label: "Dishes", icon: "book", count: 0 }], items: [], total: 0 });
    const dal = await add("Dal", ["1 cup red lentils", "1 onion"], { minutes: 30, tags: ["soup"] }); await add("Toast"); await add("X".repeat(120), Array.from({ length: 60 }, (_, i) => `${i + 1} g thing number ${i}`));
    const first = await shelf({ limit: 2 });
    expect(first.items.map((i) => i.title.slice(0, 5))).toEqual(["XXXXX", "Toast"]);
    expect(first).toMatchObject({ total: 3, nextCursor: "2" });
    expect(await shelf({ limit: 2, cursor: "2" })).toMatchObject({ total: 3, items: [{ id: dal, title: "Dal", snippet: "30 minutes · red lentils, onion", badge: "soup", open: { view: "main", params: { dish: dal } } }] });
    expect((await shelf({ query: "lentil" })).items.map((i) => i.title)).toEqual(["Dal"]);
    expect(await shelf({ source: "other" })).toMatchObject({ sources: [{ count: 3 }], items: [] });
    expect(await refusal("cookbook.kept.list.v1", { limit: 0 })).toContain("limit must be");
    expect(await refusal("cookbook.kept.list.v1", { cursor: "x" })).toContain("cursor must be");
  });
  it("knows which dishes came from a page, also those kept before it wrote that down on the shelf", async () => {
    const id = await add("Dal", [], { source: "https://www.example.com/dal/?utm_source=x" });
    await add("Toast", [], { source: "https://example.com/toast" });
    const now = host.kv.get("shelf") as { rows: Record<string, unknown>[] };
    host.kv.set("shelf", { v: 1, rows: now.rows.map(({ page: _, ...row }) => row) });
    expect(await about("https://www.example.com/dal#steps")).toEqual(["Dal"]);
    await run("cookbook.dish.update.v1", { id, source: null });
    expect(await about("https://www.example.com/dal")).toEqual([]);
    expect(await about("https://example.com/toast")).toEqual(["Toast"]);
    for (const subject of [{ kind: "page", url: "javascript:x" }, { kind: "chat", chatId: "c" }, { kind: "document", path: "a.pdf" }, null]) expect(await host.run(worker, "cookbook.kept.about.v1", { subject })).toEqual({ sections: [] });
  });
  it("keeps where a dish came from out of the lists that never said it", async () => {
    await add("Dal", [], { source: "https://example.com/dal" });
    expect((await run("cookbook.dishes.search.v1", {})).dishes[0]).not.toHaveProperty("page");
  });
});

describe("cookbook.linked.items.v1", () => {
  const PERSON = { kind: "app", appId: "dev.mini.platform" } as const;
  const ask = async (input: Actions["cookbook.linked.items.v1"]["input"], caller: Parameters<TestHost["run"]>[3]) => {
    const out = JSON.parse(JSON.stringify(await host.run(worker, "cookbook.linked.items.v1", input, caller)));
    expect(mismatch(out, manifest.actions.find((a) => a.id === "cookbook.linked.items.v1")?.output)).toBeNull();
    return out;
  };
  it("names dishes by their key or by words, and leaves out one that is gone", async () => {
    const dal = await add("Dal", ["1 cup dal"], { minutes: 30 }), toast = await add("Toast");
    const row = { key: `mine:${dal}`, title: "Dal", kind: "Dish", detail: "30 minutes" };
    expect(await ask({ keys: [`mine:${dal}`, dal, "mine:gone"] }, { actor: PERSON })).toEqual({ items: [row] });
    expect(await ask({ query: "dal" }, { actor: { kind: "agent", runId: "run_1", appId: "dev.mini.assistant" } })).toEqual({ items: [row] });
    expect(await ask({ query: "toast" }, { actor: PERSON })).toEqual({ items: [{ key: `mine:${toast}`, title: "Toast", kind: "Dish" }] });
    await run("cookbook.dish.delete.v1", { id: dal });
    expect(await ask({ keys: [`mine:${dal}`] }, { actor: PERSON })).toEqual({ items: [] });
  });
  it("refuses another app", async () => { await expect(ask({ query: "dal" }, { actor: { kind: "app", appId: "dev.acme.spy" } })).rejects.toMatchObject({ code: "forbidden" }); });
});

describe("the pages dishes came from, for the Browser", () => {
  const BROWSER = { kind: "app", appId: "dev.mini.browser" } as const;
  const links = async () => {
    const out = JSON.parse(JSON.stringify(await host.run(worker, "cookbook.page.links.v1", {}, { actor: BROWSER })));
    expect(mismatch(out, manifest.actions.find((a) => a.id === "cookbook.page.links.v1")?.output)).toBeNull();
    expect(parsePageLinks(out)).toEqual(out);
    return out;
  };
  it("names each dish with a page, also one kept before the shelf wrote that down, and lets a deleted one go", async () => {
    const dal = await add("Dal", [], { source: "https://example.com/dal?id=4" });
    await add("Toast");
    const gone = await add("Soup", [], { source: "https://example.com/soup" });
    await run("cookbook.dish.delete.v1", { id: gone });
    const item = { id: dal, title: "Dal", kind: "Dish", open: { view: "main", params: { dish: dal } }, pages: ["https://example.com/dal?id=4"] };
    expect(await links()).toEqual({ items: [item] });
    const now = host.kv.get("shelf") as { rows: Record<string, unknown>[] };
    host.kv.set("shelf", { v: 1, rows: now.rows.map(({ page: _, ...row }) => row) });
    const before = JSON.stringify([...host.kv]);
    expect(await links()).toEqual({ items: [item] });
    expect(JSON.stringify([...host.kv])).toBe(before);
  });
  it("tells nobody else", async () => {
    await add("Dal", [], { source: "https://example.com/dal" });
    for (const caller of [{}, { actor: BROWSER, task: "run_1" }, { actor: { kind: "agent", runId: "run_1", appId: "dev.mini.browser" } as const }, { actor: { kind: "app", appId: "dev.mini.notes" } as const }]) {
      expect(await host.run(worker, "cookbook.page.links.v1", {}, caller)).toEqual({ items: [] });
    }
  });
});

describe("more than a week", () => {
  it("gives as many days as asked, and refuses what is no number of days", async () => {
    const h = createTestHost({ manifest, now: new Date(2026, 11, 24, 10) }), back = h.clock.install();
    try {
      const w = await h.run<{ from: string; to: string; days: unknown[] }>(worker, "cookbook.week.get.v1", { from: "2026-12-01", days: 31 });
      expect([w.from, w.to, w.days.length]).toEqual(["2026-12-01", "2026-12-31", 31]);
      await expect(h.run(worker, "cookbook.week.get.v1", { days: 32 })).rejects.toThrow(/1 to 31/);
    } finally { back(); }
  });
});
