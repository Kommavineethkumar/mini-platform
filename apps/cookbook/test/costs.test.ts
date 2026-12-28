// What things on the shopping list cost and where they are bought: the sums, the worker's own list, and what the shared list writes.
import { createTestHost, type TestHost } from "@mini/sdk/testing";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import manifest from "../manifest.json";
import { byPlace, costFor, costOut, type KnownOf, placesOf, readKnown, remember, totalText } from "../src/costs";
import { backTo, entryProblem, knownKey, opsBetween, readShared, type SharedEntry, type SharedValue, sharedOut } from "../src/shared";
import { changeLine, itemOut, type Line, readShopping, type Shopping } from "../src/shopping";
import type { ListOut } from "../src/worker";
import worker from "../src/worker";

const eur = (minor: number, amount = "") => ({ minor, code: "EUR", amount });
const say = (minor: number, code: string): string => `${code} ${minor / 100}`;

describe("what an amount costs", () => {
  it("follows the amount where the two can be compared", () => {
    expect(costFor("500 g", eur(300, "500 g"))).toEqual({ minor: 300, code: "EUR" });
    expect(costFor("1 kg", eur(300, "500 g"))?.minor).toBe(600);
    expect(costFor("3", eur(100, "2"))?.minor).toBe(150);
    expect(costFor("", eur(100, ""))?.minor).toBe(100);
    expect(costFor("1 cup", eur(100, "200 ml"))?.minor).toBe(120);
  });
  it("says nothing where they cannot, rather than guess", () => {
    for (const [now, then] of [["2 tins", "500 g"], ["500 g", ""], ["", "500 g"], ["200 g + 1 cup", "200 g"], ["1 l", "500 g"]]) expect(costFor(now ?? "", eur(300, then)), `${now} and ${then}`).toBeUndefined();
    expect(costFor("1 g", eur(1, "5 kg"))).toBeUndefined();
    expect(costFor("500 g", undefined)).toBeUndefined();
  });
});

describe("what is remembered", () => {
  it("keeps place and cost apart, writes a place one way, and forgets a thing with neither", () => {
    const known: KnownOf = {};
    remember(known, "Onions", "2", { from: "Metro" }); remember(known, "Rice", "1 kg", { from: " metro ", cost: { minor: 250, code: "EUR" } });
    expect(Object.values(known)).toEqual([{ name: "Onions", from: "Metro" }, { name: "Rice", from: "Metro", paid: eur(250, "1 kg") }]);
    remember(known, "onion", "2", { cost: { minor: 80, code: "EUR" } });
    expect(Object.values(known).at(-1)).toEqual({ name: "onion", from: "Metro", paid: eur(80, "2") });
    expect(placesOf(known)).toEqual(["Metro"]);
    remember(known, "Onions", "2", { from: "", cost: null });
    expect(Object.values(known).map((k) => k.name)).toEqual(["Rice"]);
  });
  it("takes them along to a new name, but not over what that one has", () => {
    const known: KnownOf = {};
    remember(known, "Onions", "2", { from: "Metro" }); remember(known, "Shallots", "2", {}, "Onions");
    expect(known).toMatchObject({ onion: { from: "Metro" } }); expect(Object.values(known).map((k) => [k.name, k.from])).toEqual([["Onions", "Metro"], ["Shallots", "Metro"]]);
    remember(known, "Leeks", "2", { from: "Market" }); remember(known, "Leeks", "2", {}, "Onions");
    expect(Object.values(known).at(-1)).toEqual({ name: "Leeks", from: "Market" });
  });
  it("lets the oldest go when there are too many, and reads past what is not one", () => {
    const known: KnownOf = {};
    for (const n of ["Onions", "Rice", "Milk"]) remember(known, n, "", { from: "Metro" }, n, 2);
    expect(Object.values(known).map((k) => k.name)).toEqual(["Rice", "Milk"]);
    expect(readKnown([null, { name: "" }, { name: "Rice" }, { name: "Rice", paid: { minor: -1, code: "EUR", amount: "" } }, { name: "Rice", paid: { minor: 5, code: "nope", amount: "" } }, { name: "Milk", from: "Metro" }])).toEqual({ milk: { name: "Milk", from: "Metro" } });
    expect(readKnown("x")).toEqual({});
  });
});

describe("adding up", () => {
  const item = (name: string, cost?: number, more = {}) => ({ name, ticked: false, ...(cost === undefined ? {} : { cost, currency: "EUR" }), ...more });
  it("says for how many things a cost is known, and what is still to buy", () => {
    expect(totalText([item("a"), item("b")], say)).toBe("");
    expect(totalText([item("a", 1.1), item("b", 2.2)], say)).toBe("About EUR 3.3 in all");
    expect(totalText([item("a", 1), item("b", 2, { ticked: true }), item("c")], say)).toBe("About EUR 3 for 2 of 3 things, EUR 1 of it still to buy");
    expect(totalText([item("a", 1), item("b", 2, { currency: "USD" })], say)).toBe("About EUR 1 + USD 2 in all");
    expect(totalText([item("a", 1, { ticked: true })], say)).toBe("About EUR 1 in all");
  });
  it("puts things under their places, ticked ones last and those without a place at the end", () => {
    const places = byPlace([{ items: [item("a", 1, { from: "Metro", ticked: true }), item("b")] }, { items: [item("c", 1, { from: "metro" }), item("d", 1, { from: "Bakery" })] }]);
    expect(places.map((p) => [p.name, p.items.map((i) => i.name)])).toEqual([["Bakery", ["d"]], ["Metro", ["c", "a"]], ["No place yet", ["b"]]]);
  });
  it("reads a cost without decimals, and one with three", () => {
    expect(costOut("", { name: "x", paid: { minor: 500, code: "JPY", amount: "" } })).toEqual({ cost: 500, currency: "JPY" });
    expect(costOut("", { name: "x", paid: { minor: 1500, code: "KWD", amount: "" } })).toEqual({ cost: 1.5, currency: "KWD" });
  });
});

describe("the person's own list", () => {
  let host: TestHost, restore: () => void;
  // biome-ignore lint/suspicious/noExplicitAny: answers of many shapes
  const run = (action: string, input: unknown): Promise<any> => host.run(worker, action, input);
  const list = (): Promise<ListOut> => run("cookbook.shopping.list.v1", {});
  const rows = async (): Promise<unknown[]> => (await list()).groups.flatMap((g) => g.items.map((i) => [i.name, i.amount, i.from, i.cost, i.currency]));
  beforeEach(() => { host = createTestHost({ manifest, now: new Date(2026, 11, 24, 10) }); restore = host.clock.install(); });
  afterEach(() => restore());

  it("keeps cost and supplier of a thing for the next list that is made from planned dishes", async () => {
    const soup = await run("cookbook.dish.add.v1", { name: "Soup", serves: 2, ingredients: ["500 g lentils", "1 onion"] });
    await run("cookbook.week.plan.v1", { date: "2026-12-24", dish: soup.dish.id });
    await run("cookbook.shopping.add.v1", {});
    const lentils = (await list()).groups.flatMap((g) => g.items).find((i) => i.name === "Lentils");
    expect(lentils).not.toHaveProperty("cost"); expect(await list()).not.toHaveProperty("total");
    const r = await run("cookbook.shopping.change.v1", { id: lentils?.id, from: "Metro", cost: 2, currency: "EUR" });
    expect(r.item).toMatchObject({ from: "Metro", cost: 2, currency: "EUR" });
    expect((await list()).total).toBe("About €2 for 1 of 2 things");
    await run("cookbook.shopping.remove.v1", { everything: true });
    await run("cookbook.week.plan.v1", { date: "2026-12-26", dish: soup.dish.id, servings: 4 });
    await run("cookbook.shopping.add.v1", { from: "2026-12-26" });
    expect((await rows()).find((x) => (x as string[])[0] === "Lentils")).toEqual(["Lentils", "1 kg", "Metro", 4, "EUR"]);
  });
  it("takes a cost and a place back, and undoes that", async () => {
    const { added: [milk] } = await run("cookbook.shopping.add.v1", { text: "2 l milk" }), id = milk.id, stands = (): string => JSON.stringify(host.kv.get("shopping")), before = stands();
    const set = await run("cookbook.shopping.change.v1", { id, from: "Corner shop", cost: 3.5, currency: "EUR" }), after = stands();
    await run(set.undo.action, set.undo.input); expect(stands()).toBe(before);
    await run("cookbook.shopping.change.v1", { id, from: "Corner shop", cost: 3.5, currency: "EUR" });
    const none = await run("cookbook.shopping.change.v1", { id, from: "", cost: null });
    expect(await rows()).toEqual([["Milk", "2 l", undefined, undefined, undefined]]); expect(stands()).toBe(before);
    await run(none.undo.action, none.undo.input); expect(stands()).toBe(after);
  });
  it("uses the currency of the list when none is given, and says what it cannot keep", async () => {
    const { added } = await run("cookbook.shopping.add.v1", { text: "milk\nrice" }), id = (name: string): string => added.find((i: { name: string }) => i.name === name).id;
    await run("cookbook.shopping.change.v1", { id: id("Milk"), cost: 100, currency: "JPY" });
    expect((await run("cookbook.shopping.change.v1", { id: id("Rice"), cost: 300 })).item).toMatchObject({ cost: 300, currency: "JPY" });
    for (const wrong of [{ cost: 0 }, { cost: -1 }, { cost: 1.5 }, { cost: 1, currency: "XYZ1" }]) await expect(run("cookbook.shopping.change.v1", { id: id("Milk"), ...wrong }), JSON.stringify(wrong)).rejects.toThrow();
    expect(await rows()).toContainEqual(["Milk", "", undefined, 100, "JPY"]);
  });
  it("leaves what a newer Mini wrote about a thing where it is", async () => {
    await run("cookbook.shopping.add.v1", { text: "milk" });
    const later = { name: "Rice", later: true };
    await host.kv.set("shopping", { ...(host.kv.get("shopping") as object), known: [later] });
    await run("cookbook.shopping.change.v1", { id: (await list()).groups[0]?.items[0]?.id, from: "Metro" });
    expect((host.kv.get("shopping") as { known: unknown[] }).known).toEqual([later, { name: "Milk", from: "Metro" }]);
  });
});

describe("the shared list", () => {
  let at = 0;
  const entry = (id: string, value: unknown): SharedEntry => ({ id, value: value as SharedValue, by: "asha", at: ++at });
  const line: Line = { id: "a", name: "Onions", group: "veg", at: 1, parts: [{ text: "2 onions", n: 2 }] } as Line;
  const list = (known: KnownOf = {}): Shopping => ({ lines: { a: structuredClone(line) }, meals: {}, groups: {}, known });

  it("writes a place and a cost as one entry of the thing, and reads it back for everyone", () => {
    const was = list(), now = structuredClone(was);
    changeLine(now, now.lines.a as Line, { from: "Metro", cost: { minor: 80, code: "EUR" } });
    const ops = opsBetween(was, now, "Asha");
    expect(ops).toEqual([{ op: "set", id: knownKey("Onions"), value: { name: "Onions", from: "Metro", paid: eur(80, "2") } }]);
    const value = (ops[0] as { value: unknown }).value;
    expect(entryProblem(knownKey("Onions"), value)).toBeNull(); expect(entryProblem(knownKey("Onions"), { name: "Onions" })).toBe("known");
    const { id: _, ...onions } = line, read = readShared([entry("l:a", onions), entry(knownKey("Onions"), value)]);
    expect(sharedOut(read, "ben", "2026-12-24").groups[0]?.items[0]).toMatchObject({ from: "Metro", cost: 0.8, currency: "EUR" });
  });
  it("undoes it, unless a teammate said something else since", () => {
    const was = list(), made = list(readKnown([{ name: "Onions", from: "Metro" }])), theirs = list(readKnown([{ name: "Onions", from: "Market" }]));
    expect(opsBetween(made, backTo(was, made, made), "")).toEqual([{ op: "del", id: knownKey("Onions") }]);
    const back = backTo(was, made, theirs); expect([back.known, back.kept, back.all]).toEqual([theirs.known, 1, 1]);
    expect(backTo(made, was, was).known).toEqual(made.known);
  });
  it("costs a line by what is known of its thing", () => {
    const s = readShopping({ lines: [line], known: [{ name: "onion", from: "Metro", paid: eur(50, "1") }] });
    expect(itemOut(line, "2026-12-24", s.known)).toMatchObject({ from: "Metro", cost: 1, currency: "EUR" });
  });
});
