import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { checkWidgetData } from "@mini/sdk";
import { createTestHost, type TestHost } from "@mini/sdk/testing";
import { checkLauncherScreen, launcherActionAllowed, launcherCommandsOf, type LauncherItem, launcherSearchOf } from "@mini/types/launcher";
import { redactWidgetOutput } from "@mini/types/redaction";
import manifest from "../manifest.json";
import type { Actions } from "../src/worker";
import worker from "../src/worker";
import { mismatch } from "./schema";

let host: TestHost, restore: () => void;
const start = (now = new Date(2026, 11, 20, 10), kv: Record<string, unknown> = {}): void => { host = createTestHost({ manifest, now, kv }); restore = host.clock.install(); };
beforeEach(() => start());
afterEach(() => restore());

/** Runs an action and holds its answer to the manifest's schema. */
async function run<K extends keyof Actions & string>(action: K, input: Actions[K]["input"]): Promise<Awaited<Actions[K]["output"]>> {
  const out = await host.run(worker, action, input) as Awaited<Actions[K]["output"]>;
  host.clock.advance(1000);
  expect(mismatch(JSON.parse(JSON.stringify(out)), manifest.actions.find((a) => a.id === action)?.output), action).toBeNull();
  return out;
}
/** The sentence an action refuses with, having changed nothing. */
const refusal = async <K extends keyof Actions & string>(action: K, input: unknown): Promise<string> => {
  const before = JSON.stringify([...host.kv]);
  const message = await host.run(worker, action, input as Actions[K]["input"]).then(() => "it went through", (e: Error) => e.message);
  expect(JSON.stringify([...host.kv])).toBe(before);
  return message;
};
const takeBack = (undo: { action: string; input: Record<string, unknown> }): Promise<unknown> => run(undo.action as keyof Actions, undo.input as never);
const goa = async (people = ["Ana", "Ben", "Carla"], name = "Goa", currency = "INR"): Promise<string> => (await run("sharedcosts.group.add.v1", { name, people, currency })).group.id;
const states = async (group?: string): Promise<string[]> => (await run("sharedcosts.balances.v1", group ? { group } : {})).people.map((p) => p.state);
const whats = async (group?: string): Promise<string[]> => (await run("sharedcosts.costs.list.v1", group ? { group } : {})).entries.map((e) => e.what);
/** Everything kept, without the times that move with every change. */
const kept = (): object => Object.fromEntries([...host.kv].filter(([k]) => !k.startsWith("trash:")).map(([k, v]) => [k, { ...structuredClone(v as object), changed: 0 }]));

it("declares exactly the actions it has, and none that looks may change something", () => {
  expect(manifest.actions.filter((a) => a.handler === "worker").map((a) => a.id).sort()).toEqual(Object.keys(worker).sort());
  for (const a of manifest.actions) expect("preview" in a, a.id).toBe(a.sideEffect !== "none");
});

describe("a group", () => {
  it("has me and the others, in the currency used last", async () => {
    const r = await run("sharedcosts.group.add.v1", { name: "  Weekend  in Goa ", people: ["Ana", " Ben "], currency: "inr" });
    expect(r.group).toMatchObject({ name: "Weekend in Goa", people: ["Me", "Ana", "Ben"], currency: "INR", state: "No costs yet", mine: "You are even" });
    expect(r.message).toBe("Made Weekend in Goa, with 3 people.");
    expect((await run("sharedcosts.group.add.v1", { name: "Flat", people: ["Dan"] })).group.currency).toBe("INR");
    expect((await run("sharedcosts.groups.list.v1", {})).groups.map((g) => g.name)).toEqual(["Flat", "Weekend in Goa"]);
  });
  it("starts in the currency of the computer's time zone", async () => {
    const zone = vi.spyOn(Intl.DateTimeFormat.prototype, "resolvedOptions").mockReturnValue({ timeZone: "Asia/Tokyo" } as Intl.ResolvedDateTimeFormatOptions);
    try { expect((await run("sharedcosts.groups.list.v1", {})).currency).toBe("JPY"); } finally { zone.mockRestore(); }
  });
  it.each([
    [{ name: " ", people: ["Ana"] }, "Give the group a name, like Weekend in Goa."],
    [{ name: "x".repeat(61), people: ["Ana"] }, "A group's name can be up to 60 characters."],
    [{ name: "Goa", people: [] }, "Add at least one other person."],
    [{ name: "Goa", people: "Ana" }, "people is a list of names, without your own."],
    [{ name: "Goa", people: ["Ana", "ana"] }, "Ana is in the group already. Add something to tell them apart, like Ana B."],
    [{ name: "Goa", people: ["Me", "Ana"] }, "You are in the group already. Give the others by their names."],
    [{ name: "Goa", people: Array.from({ length: 30 }, (_, i) => `P${i}`) }, "A group can have up to 30 people."],
    [{ name: "Goa", people: ["Ana"], currency: "RUPEES" }, "The currency is a three-letter code in use today, like INR, EUR or USD."],
  ])("is refused: %j", async (input, words) => { expect(await refusal("sharedcosts.group.add.v1", input)).toBe(words); });
  it("is renamed, archived and brought back, each with an undo", async () => {
    const group = await goa();
    const renamed = await run("sharedcosts.group.update.v1", { group, name: "Goa 2026" });
    expect(renamed.group.name).toBe("Goa 2026");
    await takeBack(renamed.undo);
    const put = await run("sharedcosts.group.update.v1", { group: "goa", archived: true });
    expect(put.message).toBe("Archived Goa.");
    expect(await run("sharedcosts.groups.list.v1", {})).toMatchObject({ groups: [], archived: 1 });
    expect((await run("sharedcosts.groups.list.v1", { archived: true })).groups).toHaveLength(1);
    expect(await refusal("sharedcosts.cost.add.v1", { group: "Goa", what: "Tea", amount: 5 })).toBe("“Goa” is archived. Take it out of the archive first.");
    await takeBack(put.undo);
    expect((await run("sharedcosts.groups.list.v1", {})).groups[0]).toMatchObject({ name: "Goa", archived: false });
  });
  it("changes its currency only while it has no costs", async () => {
    const group = await goa();
    await run("sharedcosts.group.update.v1", { group, currency: "EUR" });
    await run("sharedcosts.group.update.v1", { group, budget: "1200.50" });
    expect(await refusal("sharedcosts.group.update.v1", { group, budget: "a lot" })).toBeTruthy();
    expect(await refusal("sharedcosts.group.update.v1", { group, budget: -5 })).toBeTruthy();
    // An amount means nothing in another currency, so it goes, and undo brings it back with the old one.
    const other = await run("sharedcosts.group.update.v1", { group, currency: "JPY" });
    expect(other.group.budget).toBeUndefined();
    expect(other.message).toContain("The budget was in the old currency, so it was taken away.");
    expect((await takeBack(other.undo) as { group: unknown }).group).toMatchObject({ currency: "EUR", budget: { amount: 1200.5, left: 1200.5, text: "The budget is €1,200.50" } });
    await run("sharedcosts.cost.add.v1", { group, what: "Tea", amount: 5 });
    expect(await refusal("sharedcosts.group.update.v1", { group, currency: "USD" })).toContain("The currency stays as it is once a group has costs.");
    expect((await run("sharedcosts.group.update.v1", { group, currency: "EUR", name: "Goa 2" })).group.name).toBe("Goa 2");
  });
  it("brings a deleted cost back only in the currency it was written down in", async () => {
    const group = await goa(["Ana"], "Kyoto", "JPY"), { entry } = await run("sharedcosts.cost.add.v1", { what: "Tea", amount: 1200 });
    const gone = await run("sharedcosts.entry.delete.v1", { id: entry.id }), moved = await run("sharedcosts.group.update.v1", { group, currency: "USD" });
    // 1,200 yen came back as 12 dollars.
    expect(await refusal("sharedcosts.entry.restore.v1", { id: entry.id })).toBe("That was written down in JPY, and “Kyoto” is in USD now. Change its currency back to JPY first.");
    const cola = await run("sharedcosts.cost.add.v1", { what: "Cola", amount: 2.5 }), late = await run("sharedcosts.entry.delete.v1", { id: cola.entry.id });
    expect((await takeBack(late.undo) as { entry: unknown }).entry).toMatchObject({ amount: 2.5, currency: "USD" });
    await run("sharedcosts.entry.delete.v1", { id: cola.entry.id });
    await takeBack(moved.undo);
    expect((await takeBack(gone.undo) as { entry: unknown }).entry).toMatchObject({ amount: 1200, currency: "JPY" });
    expect(await refusal("sharedcosts.entry.restore.v1", { id: cola.entry.id })).toContain("That was written down in USD");
  });
  it("is deleted with its costs, comes back whole, and is let go after a week", async () => {
    const group = await goa();
    await run("sharedcosts.cost.add.v1", { what: "Boat", amount: 3000 });
    const before = kept(), gone = await run("sharedcosts.group.delete.v1", { group });
    expect((await run("sharedcosts.groups.list.v1", { archived: true })).groups).toEqual([]);
    expect(await refusal("sharedcosts.balances.v1", { group })).toContain("There is no group yet");
    await takeBack(gone.undo);
    expect(kept()).toEqual(before);
    await run("sharedcosts.group.delete.v1", { group });
    host.clock.advance(8 * 86_400_000);
    await goa(["Zoe"], "New");
    expect([...host.kv.keys()].filter((k) => k.includes(group))).toEqual([]);
  });
  it("is found by name, and asked for when it is not clear", async () => {
    expect(await refusal("sharedcosts.balances.v1", {})).toBe("There is no group yet. Make one first, with the people who share the costs.");
    await goa(["Ana"], "Flat 12");
    expect(await states()).toEqual(["You are even", "Ana is even"]);
    await goa(["Ben"], "Flat 14");
    expect(await refusal("sharedcosts.cost.add.v1", { what: "Tea", amount: 5 })).toBe("Which group? There are “Flat 14” and “Flat 12”.");
    expect(await refusal("sharedcosts.balances.v1", { group: "flat" })).toBe("“flat” could be “Flat 14” or “Flat 12”. Give the full name.");
    expect(await refusal("sharedcosts.balances.v1", { group: "Rome" })).toBe("There is no group “Rome”. There are “Flat 14” and “Flat 12”.");
    expect(await states("FLAT 12")).toHaveLength(2);
    const twin = await goa(["Cem"], "Flat 12");
    expect(await refusal("sharedcosts.balances.v1", { group: "Flat 12" })).toContain(`There are several groups called “Flat 12”. Give the id: ${twin} (with Cem) or`);
    await run("sharedcosts.group.update.v1", { group: twin, archived: true });
    expect(await states("flat 12")).toEqual(["You are even", "Ana is even"]);
  });
});

describe("a trip's costs", () => {
  it("know their trip by its id, until the link is taken away or put back", async () => {
    const made = await run("sharedcosts.group.add.v1", { name: "Goa", people: ["Ana"], currency: "INR", trip: "mb1x0ab" });
    expect(made.group.trip).toBe("mb1x0ab");
    const flat = await run("sharedcosts.group.add.v1", { name: "Flat", people: ["Ana"] });
    expect(flat.group).not.toHaveProperty("trip");
    const linked = await run("sharedcosts.group.update.v1", { group: flat.group.id, trip: "t_2" });
    expect((await run("sharedcosts.balances.v1", { group: flat.group.id })).trip).toBe("t_2");
    await takeBack(linked.undo);
    expect((await run("sharedcosts.groups.list.v1", {})).groups.map((g) => [g.name, g.trip])).toEqual(expect.arrayContaining([["Goa", "mb1x0ab"], ["Flat", undefined]]));
    expect((await run("sharedcosts.cost.add.v1", { group: made.group.id, what: "Taxi", amount: 90 })).group.trip).toBe("mb1x0ab");
    expect(await refusal("sharedcosts.group.update.v1", { group: flat.group.id, trip: "../x" })).toContain("trip is a trip's id");
  });
});

describe("costs", () => {
  it("are paid by me for everyone when nothing else is said, as from the launcher", async () => {
    await goa();
    const r = await run("sharedcosts.cost.add.v1", { what: "Dinner", amount: "1250" });
    expect(r.entry).toMatchObject({ kind: "cost", date: "2026-12-20", amount: 1250, value: 1250, paid: [{ person: "Me", amount: 1250 }], about: "You paid, for everyone" });
    expect(r.entry.shares?.map((s) => s.part)).toEqual([312.5, 312.5, 312.5, 312.5]);
    expect(r.message).toBe("Added Dinner, ₹1,250, in Goa.");
    expect(r.group).toMatchObject({ mine: "You get back ₹937.50", state: "3 payments to settle", total: 1250 });
    await takeBack(r.undo);
    expect(await whats()).toEqual([]);
    const add = launcherCommandsOf(manifest).find((c) => c.id === "add");
    expect([add?.action, add?.arguments?.map((a) => a.name)]).toEqual(["sharedcosts.cost.add.v1", ["what", "amount", "group"]]);
  });
  it("can be changed and put back when a rate given as a number has three decimals", async () => {
    await goa();
    const { entry } = await run("sharedcosts.cost.add.v1", { what: "Museum", amount: 40, currency: "EUR", rate: 91.255 });
    expect(entry.value).toBe(3650.2);
    const r = await run("sharedcosts.cost.update.v1", { id: entry.id, what: "Gallery" });
    expect(r.entry).toMatchObject({ what: "Gallery", value: 3650.2, rate: "91.2550" });
    await takeBack(r.undo);
    expect(await whats()).toEqual(["Museum"]);
  });
  it("say what is wrong with a currency that is no text, and stay as they were", async () => {
    await goa();
    const { entry } = await run("sharedcosts.cost.add.v1", { what: "Tea", amount: 5 }), before = kept(), wrong = "The currency is a three-letter code in use today";
    expect(await refusal("sharedcosts.cost.add.v1", { what: "Museum", amount: 40, currency: null })).toContain(wrong);
    expect(await refusal("sharedcosts.cost.update.v1", { id: entry.id, currency: null })).toContain(wrong);
    expect(kept()).toEqual(before);
  });
  it("are split by who had what, changed, and put back", async () => {
    await goa();
    const r = await run("sharedcosts.cost.add.v1", { what: "Dinner", amount: 1100, items: [{ what: "Pizza", amount: 600, for: ["Me", "Ana"] }, { what: "Wine", amount: 400, for: ["Ben"] }] });
    expect(r.entry).toMatchObject({ split: "amounts", about: "You paid, for you, Ana and Ben, by who had what", items: [{ what: "Pizza", amount: 600, for: ["Me", "Ana"] }, { what: "Wine", amount: 400, for: ["Ben"] }] });
    expect(r.entry.shares?.map((s) => s.part)).toEqual([330, 330, 440]);
    const u = await run("sharedcosts.cost.update.v1", { id: r.entry.id, split: "equally" });
    expect(u.entry.items).toBeUndefined();
    expect(u.entry.shares).toHaveLength(4);
    await takeBack(u.undo);
    expect((await run("sharedcosts.costs.list.v1", { group: "Goa" })).entries[0]).toEqual(r.entry);
  });
  it("keep each month under its own key, and move with the day", async () => {
    const group = await goa(), { entry } = await run("sharedcosts.cost.add.v1", { what: "Rent", amount: 300, date: "2026-11-30" });
    await run("sharedcosts.cost.add.v1", { what: "Tea", amount: 5 });
    expect([...host.kv.keys()].filter((k) => k.startsWith("costs:")).sort()).toEqual([`costs:${group}:2026-11`, `costs:${group}:2026-12`]);
    const before = kept(), moved = await run("sharedcosts.cost.update.v1", { id: entry.id, date: "2026-12-01" });
    expect(moved.message).toBe("Saved Rent, ₹300, 1 December, in Goa.");
    expect(host.kv.has(`costs:${group}:2026-11`)).toBe(false);
    expect(await whats()).toEqual(["Tea", "Rent"]);
    await takeBack(moved.undo);
    expect(kept()).toEqual(before);
  });
  it("is in the group's currency again when the change to another one is taken back", async () => {
    await goa();
    const { entry } = await run("sharedcosts.cost.add.v1", { what: "Dinner", amount: 1200 }), before = kept();
    const changed = await run("sharedcosts.cost.update.v1", { id: entry.id, amount: 40, currency: "EUR", rate: 90 });
    expect(changed.entry).toMatchObject({ amount: 40, currency: "EUR", value: 3600 });
    await takeBack(changed.undo);
    expect(kept()).toEqual(before);
  });
  it("go back to another foreign currency with its rate, also when the rate or its way round is the same for both", async () => {
    await goa();
    const was = { what: "Fuel", amount: 5000, currency: "JPY", rate: "0.55", rateOtherWay: true }, { entry } = await run("sharedcosts.cost.add.v1", was), before = kept();
    const other = await run("sharedcosts.cost.update.v1", { id: entry.id, currency: "KRW", rate: "16", rateOtherWay: true });
    // The way round was lost, and the yen came back at another worth.
    expect((await takeBack(other.undo) as { entry: unknown }).entry).toMatchObject({ currency: "JPY", rate: "0.55", rateOtherWay: true, value: entry.value });
    expect(kept()).toEqual(before);
    const same = await run("sharedcosts.cost.update.v1", { id: entry.id, currency: "KRW", rate: "0.55", rateOtherWay: true });
    await takeBack(same.undo);
    expect(kept()).toEqual(before);
  });
  it("change field by field, and go back exactly", async () => {
    await goa();
    const { entry } = await run("sharedcosts.cost.add.v1", { what: "Taxi", amount: 40, currency: "EUR", rate: 90.5, paid: [{ person: "Ana", amount: 10 }, { person: "Me", amount: 30 }], split: "percent", shares: [{ person: "Ana", value: 25 }, { person: "Ben", value: 75 }], note: "airport" });
    const before = kept();
    const r = await run("sharedcosts.cost.update.v1", { id: entry.id, amount: 50, paidBy: "Ben", split: "equally", note: "" });
    expect(r.entry).toMatchObject({ amount: 50, value: 4525, currency: "EUR", rate: "90.5", paid: [{ person: "Ben", amount: 50 }], split: "equally" });
    expect(r.entry.shares).toHaveLength(4);
    expect(r.entry.note).toBeUndefined();
    await takeBack(r.undo);
    expect(kept()).toEqual(before);
    expect(await refusal("sharedcosts.cost.update.v1", { id: entry.id, amount: 50 })).toBe("What was paid adds up to €40. €10 of €50 is missing.");
    expect(await refusal("sharedcosts.cost.update.v1", { id: "nope" })).toContain("id is needed");
    expect(await refusal("sharedcosts.cost.update.v1", { id: "g_x.nope", amount: 5 })).toBe("That group is not here any more.");
    expect(await refusal("sharedcosts.payment.update.v1", { id: entry.id })).toContain("That is a cost.");
  });
  it("are deleted and brought back, for a week", async () => {
    await goa();
    const { entry } = await run("sharedcosts.cost.add.v1", { what: "Boat", amount: 3000 }), before = kept();
    const gone = await run("sharedcosts.entry.delete.v1", { id: entry.id });
    expect(gone.message).toBe("Deleted Boat, ₹3,000, in Goa.");
    expect(gone.group.state).toBe("No costs yet");
    await takeBack(gone.undo);
    expect(kept()).toEqual(before);
    expect(await refusal("sharedcosts.entry.restore.v1", { id: entry.id })).toBe("That entry can no longer be brought back.");
    await run("sharedcosts.entry.delete.v1", { id: entry.id });
    host.clock.advance(8 * 86_400_000);
    expect(await refusal("sharedcosts.entry.restore.v1", { id: entry.id })).toBe("That entry can no longer be brought back.");
  });
  it("remember who paid last, and forget nothing when two are written at once", async () => {
    await goa();
    await Promise.all(["A", "B", "C"].map((what) => host.run(worker, "sharedcosts.cost.add.v1", { what, amount: 9, paidBy: "Ben" })));
    const list = await run("sharedcosts.costs.list.v1", {});
    expect(list.entries.map((e) => e.what).sort()).toEqual(["A", "B", "C"]);
    expect(list).toMatchObject({ lastPayer: "Ben", total: 27 });
  });
  it("list the newest first, and say how many were left out", async () => {
    await goa();
    for (const [what, date] of [["old", "2026-10-01"], ["new", "2026-12-19"], ["mid", "2026-11-01"]] as const) await run("sharedcosts.cost.add.v1", { what, amount: 5, date });
    expect(await run("sharedcosts.costs.list.v1", { limit: 2 })).toMatchObject({ entries: [{ what: "new" }, { what: "mid" }], more: 1, costs: 3 });
  });
});

describe("a cost that comes every month", () => {
  it("is added again when the person says so, with a way back, and stops when they say that", async () => {
    await goa(["Ana"], "Flat");
    const { entry, undo } = await run("sharedcosts.cost.add.v1", { what: "Rent", amount: 900, date: "2026-10-31", paidBy: "Ana", monthly: true, note: "By bank" });
    expect(entry.monthly).toBe(true);
    const list = async () => (await run("sharedcosts.costs.list.v1", {})).entries.map((e) => [e.date, e.next]);
    expect(await list()).toEqual([["2026-10-31", "2026-11-30"]]);
    const again = await run("sharedcosts.cost.again.v1", { id: entry.id });
    expect(again.entry).toMatchObject({ what: "Rent", amount: 900, date: "2026-11-30", monthly: true, note: "By bank", paid: [{ person: "Ana", amount: 900 }] });
    expect(again.message).toBe("Added Rent, ₹900, 30 November, in Flat.");
    expect(await list()).toEqual([["2026-11-30", "2026-12-31"], ["2026-10-31", undefined]]);
    expect(await refusal("sharedcosts.cost.again.v1", { id: entry.id })).toBe("Rent is there already for that month.");
    await takeBack(again.undo);
    expect(await list()).toEqual([["2026-10-31", "2026-11-30"]]);
    // Taken back, it can be added once more.
    const { entry: november } = await run("sharedcosts.cost.again.v1", { id: entry.id });
    const changed = await run("sharedcosts.cost.update.v1", { id: november.id, amount: 950 });
    expect(await list()).toEqual([["2026-11-30", "2026-12-31"], ["2026-10-31", undefined]]);
    await takeBack(changed.undo);
    const stopped = await run("sharedcosts.cost.update.v1", { id: november.id, monthly: false });
    expect(stopped.entry).not.toHaveProperty("monthly");
    expect(await list()).toEqual([["2026-11-30", undefined], ["2026-10-31", undefined]]);
    expect(await refusal("sharedcosts.cost.again.v1", { id: november.id })).toBe("That does not come every month.");
    await takeBack(stopped.undo);
    expect(await list()).toEqual([["2026-11-30", "2026-12-31"], ["2026-10-31", undefined]]);
    await takeBack(undo);
  });
  it("is split without whoever has left when it is split equally, and says so when they stay in it", async () => {
    const group = await goa(["Ana", "Ben"], "Flat"), add = async (x: object) => (await run("sharedcosts.cost.add.v1", { amount: 900, date: "2026-11-01", monthly: true, what: "Rent", ...x })).entry.id;
    const rent = await add({}), net = await add({ what: "Net", split: "parts", shares: [{ person: "Me", value: 1 }, { person: "Ben", value: 2 }] }), power = await add({ what: "Power", paidBy: "Ben" });
    const left = await run("sharedcosts.person.save.v1", { group, person: "Ben", name: "Ben", hasLeft: true });
    // Only those it would have to guess at are still to be changed.
    expect(left.message).toMatch(/stays\. (Net and Power|Power and Net) still come every month with Ben in it: change that too\.$/);
    const next = async (id: string) => { const r = await run("sharedcosts.cost.again.v1", { id }); return [r.entry.shares?.map((s) => [s.person, s.part]), r.message]; };
    expect(await next(rent)).toEqual([[["Me", 450], ["Ana", 450]], "Added Rent, ₹900, 1 December, in Flat. It is split without Ben, who has left."]);
    expect(await next(net)).toEqual([[["Me", 300], ["Ben", 600]], "Added Net, ₹900, 1 December, in Flat. Ben has left and is still in it: change it if that is not right."]);
    expect(await next(power)).toEqual([[["Me", 300], ["Ana", 300], ["Ben", 300]], "Added Power, ₹900, 1 December, in Flat. Ben has left and is still in it: change it if that is not right."]);
    // Without anybody left to split it with, it is as it was.
    const own = await add({ what: "Gym", for: ["Ben"] });
    expect((await next(own))[0]).toEqual([["Ben", 900]]);
  });
  it("is no payment, and none is added to a group that is put away", async () => {
    const group = await goa(["Ana"], "Flat"), { entry } = await run("sharedcosts.cost.add.v1", { what: "Rent", amount: 900, monthly: true });
    const { entry: paid } = await run("sharedcosts.payment.add.v1", { from: "Me", to: "Ana", amount: 5 });
    expect(await refusal("sharedcosts.cost.again.v1", { id: paid.id })).toBe("That does not come every month.");
    await run("sharedcosts.group.update.v1", { group, archived: true });
    expect(await refusal("sharedcosts.cost.again.v1", { id: entry.id })).toBe("“Flat” is archived. Take it out of the archive first.");
  });
});

describe("settling", () => {
  it("records payments until everyone is even", async () => {
    await goa();
    await run("sharedcosts.cost.add.v1", { what: "Dinner", amount: 100, paidBy: "Ana" });
    const { payments } = await run("sharedcosts.balances.v1", {});
    expect(payments.map((p) => p.text)).toEqual(["You pay Ana ₹25", "Ben pays Ana ₹25", "Carla pays Ana ₹25"]);
    for (const { from, to, amount } of payments) await run("sharedcosts.payment.add.v1", { from, to, amount });
    expect(await run("sharedcosts.balances.v1", {})).toMatchObject({ state: "Everyone is even", payments: [] });
    expect((await run("sharedcosts.costs.list.v1", {})).entries[0]).toMatchObject({ kind: "payment", what: "Carla paid Ana", about: "Payment", from: "Carla", to: "Ana" });
  });
  it("writes down what is owed once, and nothing when it is not owed any more", async () => {
    await goa();
    await run("sharedcosts.cost.add.v1", { what: "Dinner", amount: 100, paidBy: "Ana" });
    const owed = { from: "Ben", to: "Ana", amount: 25, owed: true }, gone = "That is not owed any more, so nothing was written down. Look at who pays whom again.";
    const { undo } = await run("sharedcosts.payment.add.v1", owed);
    expect(await refusal("sharedcosts.payment.add.v1", owed)).toBe(gone);
    expect(await refusal("sharedcosts.payment.add.v1", { ...owed, from: "Carla", amount: 24 })).toBe(gone);
    await takeBack(undo);
    await run("sharedcosts.payment.add.v1", owed);
    // The same again after another dinner is a payment of its own.
    await run("sharedcosts.cost.add.v1", { what: "Dinner", amount: 100, paidBy: "Ana" });
    await run("sharedcosts.payment.add.v1", owed);
    expect((await run("sharedcosts.costs.list.v1", {})).entries.filter((e) => e.kind === "payment")).toHaveLength(2);
  });
  it("changes a payment, and takes it back", async () => {
    await goa();
    const r = await run("sharedcosts.payment.add.v1", { to: "Ana", amount: "20" });
    expect(r.message).toBe("Wrote down: You paid Ana, ₹20, in Goa.");
    const before = kept(), changed = await run("sharedcosts.payment.update.v1", { id: r.entry.id, amount: 30, date: "2026-12-01" });
    expect(changed.entry).toMatchObject({ amount: 30, date: "2026-12-01" });
    await takeBack(changed.undo);
    expect(kept()).toEqual(before);
    expect(await refusal("sharedcosts.payment.add.v1", { from: "Ana", to: "ana", amount: 5 })).toBe("Choose two different people.");
    expect(await refusal("sharedcosts.payment.add.v1", { amount: 5 })).toBe("Give a name. In the group are: Me, Ana, Ben, Carla.");
    expect(await refusal("sharedcosts.cost.update.v1", { id: r.entry.id })).toContain("That is a payment.");
  });
  it("explains a balance line by line", async () => {
    await goa();
    await run("sharedcosts.cost.add.v1", { what: "Dinner", amount: 100, paidBy: "Ana", date: "2026-12-18" });
    await run("sharedcosts.cost.add.v1", { what: "Taxi", amount: 40, for: ["Ben"] });
    await run("sharedcosts.payment.add.v1", { from: "Ben", to: "Ana", amount: 25 });
    const x = await run("sharedcosts.explain.v1", { person: "Ana" });
    expect(x.lines.map((l) => [l.what, l.paid, l.part, l.change])).toEqual([["Dinner", 100, 25, 75], ["Ben paid Ana", 0, 25, -25]]);
    expect(x.state).toBe("Ana gets back ₹50");
    expect((await run("sharedcosts.explain.v1", {})).person).toBe("Me");
  });
});

describe("people", () => {
  it("are renamed everywhere, join new costs only, and leave only without costs", async () => {
    const group = await goa();
    await run("sharedcosts.cost.add.v1", { what: "Dinner", amount: 100, for: ["Me", "Ana"], paidBy: "Ana" });
    const renamed = await run("sharedcosts.person.save.v1", { group, person: "Ana", name: "Anna" });
    expect(renamed.message).toBe("Ana is now Anna.");
    expect((await run("sharedcosts.costs.list.v1", {})).entries[0]?.about).toBe("Anna paid, for you and Anna");
    await takeBack(renamed.undo);
    const added = await run("sharedcosts.person.save.v1", { group, name: "Dan" });
    expect(added.message).toBe("Added Dan to Goa. Dan joins new costs, not the ones before.");
    expect(await states()).toEqual(["You owe ₹50", "Ana gets back ₹50", "Ben is even", "Carla is even", "Dan is even"]);
    expect((await run("sharedcosts.cost.add.v1", { what: "Tea", amount: 50 })).entry.shares).toHaveLength(5);
    expect(await refusal("sharedcosts.person.remove.v1", { group, person: "Dan" })).toBe("Dan is in 1 entry, so Dan stays in the group. Without Dan those would no longer add up.");
    expect(await refusal("sharedcosts.person.remove.v1", { group, person: "Me" })).toContain("You keep this group");
    expect(await refusal("sharedcosts.person.save.v1", { group, person: "Me", name: "Vin" })).toContain("You stay “Me” here");
    expect(await refusal("sharedcosts.person.save.v1", { group, person: "Dan", name: "ben" })).toContain("Ben is in the group already");
  });
  it("stay while a bill names them, also for something so cheap that no cent of it is theirs", async () => {
    const group = await goa(["Ana", "Ben", "Carla"]);
    await run("sharedcosts.cost.add.v1", { what: "Shop", amount: 10.01, items: [{ what: "Food", amount: 10, for: ["Me", "Ana"] }, { what: "Bag", amount: 0.01, for: ["Me", "Ben", "Carla"] }] });
    for (const person of ["Ben", "Carla"]) expect(await refusal("sharedcosts.person.remove.v1", { group, person })).toContain(`${person} is in 1 entry`);
  });
  it("leave with what is owed as it is: new costs are split without them unless they are named, until they are back", async () => {
    const group = await goa(["Ana", "Ben"]);
    await run("sharedcosts.cost.add.v1", { what: "Rent", amount: 900, monthly: true });
    await run("sharedcosts.cost.add.v1", { what: "Tea", amount: 30, for: ["Ana", "Me"] });
    const before = await states(), left = await run("sharedcosts.person.save.v1", { group, person: "Ben", name: "Ben", hasLeft: true });
    expect(left.message).toBe("Ben has left Goa. New costs are not split with Ben, and what is owed stays.");
    expect(await states()).toEqual(before);
    expect((await run("sharedcosts.balances.v1", {})).people.map((p) => !!p.hasLeft)).toEqual([false, false, true]);
    const who = async (x: object) => (await run("sharedcosts.cost.add.v1", { what: "Soap", amount: 10, ...x })).entry.shares?.map((s) => s.person);
    expect(await who({})).toEqual(["Me", "Ana"]);
    expect(await who({ items: [{ what: "Soap", amount: 10 }] })).toEqual(["Me", "Ana"]);
    expect(await who({ for: ["Me", "Ben"] })).toEqual(["Me", "Ben"]);
    // Another name does not bring them back, and a change to an older cost keeps them in it.
    await run("sharedcosts.person.save.v1", { group, person: "Ben", name: "Benno" });
    const rent = (await run("sharedcosts.costs.list.v1", {})).entries.find((e) => e.what === "Rent");
    expect((await run("sharedcosts.cost.update.v1", { id: rent?.id ?? "", amount: 960 })).entry.shares).toHaveLength(3);
    expect(await refusal("sharedcosts.person.save.v1", { group, name: "Dan", hasLeft: true })).toBe("Say in person who has left.");
    const back = await run("sharedcosts.person.save.v1", { group, person: "Benno", name: "Benno", hasLeft: false });
    expect(back.message).toBe("Benno is back in Goa and joins new costs again.");
    expect(await who({})).toEqual(["Me", "Ana", "Benno"]);
    await takeBack(back.undo);
    expect(await who({})).toEqual(["Me", "Ana"]);
    // They were called something else since, so the first undo leaves them as they are.
    expect(await refusal("sharedcosts.person.save.v1", left.undo.input)).toContain("was changed again since");
  });
  it("are removed with an undo, but never the last other one", async () => {
    const group = await goa(["Ana", "Ben"]);
    const gone = await run("sharedcosts.person.remove.v1", { group, person: "Ben" });
    expect(gone.group.people).toEqual(["Me", "Ana"]);
    expect(await refusal("sharedcosts.person.remove.v1", { group, person: "Ana" })).toBe("A group needs at least one other person.");
    await takeBack(gone.undo);
    expect(await states()).toHaveLength(3);
  });
  it("who had left are still said to have left when their removal is taken back", async () => {
    const group = await goa(["Ana", "Ben"]);
    await run("sharedcosts.person.save.v1", { group, person: "Ben", name: "Ben", hasLeft: true });
    const before = kept(), gone = await run("sharedcosts.person.remove.v1", { group, person: "Ben" });
    await takeBack(gone.undo);
    expect(kept()).toEqual(before);
  });
  it("are back with a deleted cost that they were in, since it would not add up without them", async () => {
    const group = await goa(["Ana", "Ben"]), { entry } = await run("sharedcosts.cost.add.v1", { what: "Tea", amount: 10, items: [{ what: "Tea", amount: 10, for: ["Me", "Ben"] }] });
    const gone = await run("sharedcosts.entry.delete.v1", { id: entry.id });
    await run("sharedcosts.person.remove.v1", { group, person: "Ben" });
    await run("sharedcosts.person.save.v1", { group, name: "Ben" });
    await run("sharedcosts.cost.add.v1", { what: "Soap", amount: 6 });
    const back = await takeBack(gone.undo) as { entry: unknown; group: unknown; message: string };
    expect(back.message).toBe("Brought back Tea, ₹10, in Goa. Ben 2 is back in the group with it.");
    expect(back.group).toMatchObject({ people: ["Me", "Ana", "Ben", "Ben 2"] });
    expect(back.entry).toMatchObject({ what: "Tea", shares: [{ person: "Me", part: 5 }, { person: "Ben 2", part: 5 }], items: [{ for: ["Me", "Ben 2"] }] });
    expect(await states()).toEqual(["You get back ₹9", "Ana owes ₹2", "Ben owes ₹2", "Ben 2 owes ₹5"]);
  });
  it("are never the person again under their own name, and someone else called that is told apart", async () => {
    await run("sharedcosts.myname.set.v1", { name: "Asha" });
    const twice = "asha is your own name, and you are in the group already. Leave it out. For someone else called asha, add something to tell you apart, like asha B.";
    expect(await refusal("sharedcosts.group.add.v1", { name: "Coorg", people: ["Rohan", "asha"] })).toBe(twice);
    const group = await goa(["Rohan", "Asha Menon"]);
    expect(await refusal("sharedcosts.person.save.v1", { group, name: "asha" })).toBe(twice);
    // On the person's own word it is another Asha, and what was taken out comes back as it was.
    const other = await run("sharedcosts.person.save.v1", { group, name: "Asha", other: true });
    expect(other.group.people).toEqual(["Me", "Rohan", "Asha Menon", "Asha"]);
    await takeBack((await run("sharedcosts.person.remove.v1", { group, person: "Asha" })).undo);
    expect((await run("sharedcosts.groups.list.v1", {})).groups[0]?.people).toEqual(["Me", "Rohan", "Asha Menon", "Asha"]);
  });
  it("in a group from before stay as they are, also when the person's name is one of them", async () => {
    const group = await goa(["Asha", "Ben"]);
    await run("sharedcosts.myname.set.v1", { name: "Asha" });
    expect((await run("sharedcosts.groups.list.v1", {})).groups[0]?.people).toEqual(["Me", "Asha", "Ben"]);
    expect((await run("sharedcosts.person.save.v1", { group, person: "Asha", name: "Asha Rao" })).group.people).toEqual(["Me", "Asha Rao", "Ben"]);
  });
});

describe("to take away", () => {
  it("writes a summary under the name the person gave", async () => {
    await goa(["Ana"]);
    await run("sharedcosts.cost.add.v1", { what: "Dinner", amount: 100 });
    expect((await run("sharedcosts.summary.v1", {})).text).toBe("Goa\n\nAna pays Me ₹50");
    await run("sharedcosts.myname.set.v1", { name: " Vin " });
    expect((await run("sharedcosts.summary.v1", { costs: true })).text).toBe("Goa\n\nAna pays Vin ₹50\n\nCosts, ₹100 in all:\n20 December: Dinner, ₹100. Vin paid, for everyone");
    expect((await run("sharedcosts.groups.list.v1", {})).myName).toBe("Vin");
  });
  it("exports a file with a plain name", async () => {
    await goa(["Ana"], "Été à Nice / 2026");
    await run("sharedcosts.cost.add.v1", { what: "Dinner", amount: 100 });
    const f = await run("sharedcosts.export.v1", {});
    expect([f.name, f.rows]).toEqual(["ete-a-nice-2026.csv", 1]);
    expect(f.csv).toContain("2026-12-20,Cost");
  });
});

describe("outside the app", () => {
  it("shows the launcher each group, with steps it may run", async () => {
    const empty = await run("sharedcosts.launcher.balances.v1", {});
    expect(checkLauncherScreen(empty)).toBeNull();
    await goa(["Ana"], "Flat");
    await goa();
    await run("sharedcosts.cost.add.v1", { group: "Goa", what: "Dinner", amount: 100, paidBy: "Ana" });
    const s = await run("sharedcosts.launcher.balances.v1", {});
    expect(checkLauncherScreen(s)).toBeNull();
    if (!("items" in s)) throw new Error("a list");
    expect(s.items.map((i) => [i.title, i.subtitle])).toEqual([["Goa", "3 payments to settle"], ["Flat", "No costs yet"]]);
    for (const a of s.items.flatMap((i) => i.actions ?? [])) expect(launcherActionAllowed(manifest, a), a.title).toBe(true);
    const paid = s.items[0]?.actions?.find((a) => a.title === "Paid: You pay Ana ₹25");
    if (paid?.do !== "run") throw new Error("a step that pays");
    await run("sharedcosts.payment.add.v1", paid.input as { to: string });
    expect((await states("Goa"))[0]).toBe("You are even");
  });
  it("gives a widget that is empty, or says my balance in each group", async () => {
    const empty = await run("sharedcosts.widget.balances.v1", {});
    expect(checkWidgetData(empty)).toBeNull();
    expect(empty.empty?.text).toBe("No groups yet. Open Shared costs to start one.");
    for (let i = 0; i < 7; i++) await goa(["Ana"], `Old ${i}`);
    await goa(["Ana", "Ben"], "Goa");
    await run("sharedcosts.cost.add.v1", { group: "Goa", what: "Dinner", amount: 100 });
    await goa(["Ana"], "Flat");
    const w = await run("sharedcosts.widget.balances.v1", {});
    expect(checkWidgetData(w)).toBeNull();
    expect(w.items?.slice(0, 2).map((i) => [i.title, i.subtitle])).toEqual([["Goa", "You get back ₹66.67"], ["Flat", "No costs yet"]]);
    expect([w.glance?.text, w.items?.length, w.footer?.text]).toEqual(["2 to settle", 6, "3 more in Shared costs"]);
    // Two payments in one group: the large figure counts what the line in the bar counts.
    expect(`${w.value} ${w.unit}`).toBe("2 to settle");
    const [widget] = manifest.widgets;
    expect(checkWidgetData(widget?.preview)).toBeNull();
    for (const ctx of [{ surface: "topbar" as const }, { presenting: true }, { locked: true }, { surface: "team" as const }]) expect(JSON.stringify(redactWidgetOutput(w, widget?.privacy, ctx)), JSON.stringify(ctx)).not.toMatch(/₹|66|Goa/);
  });
});

it("reads past damaged values", async () => {
  await goa();
  const { entry } = await run("sharedcosts.cost.add.v1", { what: "Dinner", amount: 100 });
  host.kv.set("group:junk", { id: "junk" });
  host.kv.set("group:null", null);
  const key = [...host.kv.keys()].find((k) => k.startsWith("costs:")) ?? "";
  host.kv.set(key, { v: 1, entries: [5, { id: "x", amount: -1 }, ...(host.kv.get(key) as { entries: unknown[] }).entries] });
  expect((await run("sharedcosts.costs.list.v1", {})).entries.map((e) => e.id)).toEqual([entry.id]);
  host.kv.set("me", "junk");
  expect((await run("sharedcosts.groups.list.v1", {})).myName).toBeNull();
});

it("says who owes whom in every group in use at once, and leaves out the even and the archived ones", async () => {
  expect(await run("sharedcosts.owed.v1", {})).toEqual({ groups: [], count: 0, text: "" });
  const trip = await goa(["Ana", "Ben"]), flat = await goa(["Dev"], "Flat"), old = await goa(["Eli"], "Old"), even = await goa(["Fay"], "Even");
  for (const [group, amount] of [[trip, 300], [flat, 100], [old, 50]] as const) await run("sharedcosts.cost.add.v1", { group, what: "Tea", amount });
  await run("sharedcosts.group.update.v1", { group: old, archived: true });
  const r = await run("sharedcosts.owed.v1", {});
  expect(r.count).toBe(3);
  expect(r.groups.map((g) => g.name)).toEqual(["Flat", "Goa"]);
  expect(r.groups.map((g) => g.id)).not.toContain(even);
  expect(r.text).toBe("### Flat\n\n- Dev pays you ₹50\n\n### Goa\n\n- Ana pays you ₹100\n- Ben pays you ₹100");
});

it("answers the launcher's search with the groups in use, by name and by who is in them, and Return opens one", async () => {
  await goa(["Ana", "Ben"], "Flat");
  const old = await goa(["Cem"], "Rome");
  await run("sharedcosts.group.update.v1", { group: old, archived: true });
  const out = await run("sharedcosts.launcher.find.v1", { query: "ana" }) as unknown as { items: LauncherItem[] };
  expect([launcherSearchOf(manifest)?.action, checkLauncherScreen(out)]).toEqual(["sharedcosts.launcher.find.v1", null]);
  expect(out.items).toMatchObject([{ title: "Flat", keywords: ["Ana", "Ben"], actions: [{ do: "open", view: "main", params: { group: out.items[0]?.id } }] }]);
});

describe("sharedcosts.linked.items.v1", () => {
  const PERSON = { kind: "app", appId: "dev.mini.platform" }, AGENT = { kind: "agent", appId: "dev.mini.agent" };
  const ask = (input: Actions["sharedcosts.linked.items.v1"]["input"], actor: object = PERSON, at = {}) => host.run<Actions["sharedcosts.linked.items.v1"]["output"]>(worker, "sharedcosts.linked.items.v1", input, { actor: actor as never, ...at });
  it("names a group and a cost of one's own, with the day and never an amount or who paid", async () => {
    const id = await goa(["Ana", "Ben"]);
    const { entry } = await run("sharedcosts.cost.add.v1", { group: id, what: "Hotel", amount: 900, paidBy: "Ana", date: "2026-12-18" });
    const paid = await run("sharedcosts.payment.add.v1", { group: id, from: "me", to: "Ana", amount: 300 });
    const group = { key: `mine:${id}`, title: "Goa", kind: "Group", was: [id] }, hotel = { key: `mine:${entry.id}`, title: "Hotel", kind: "Cost", detail: "Friday 18 December, Goa" };
    expect(await ask({ keys: [`mine:${id}`, `mine:${entry.id}`, `mine:${paid.entry.id}`, entry.id, "mine:g_gone.x"] })).toEqual({ items: [group, hotel] });
    // A link that was made while the group was shared.
    expect(await ask({ keys: [id] })).toEqual({ items: [{ ...group, key: id, now: group.key }] });
    expect(await ask({ query: "hotel" }, AGENT)).toEqual({ items: [hotel] });
    await run("sharedcosts.entry.delete.v1", { id: entry.id });
    expect(await ask({ keys: [`mine:${entry.id}`] })).toEqual({ items: [] });
    await run("sharedcosts.group.delete.v1", { group: id });
    expect(await ask({ keys: [`mine:${id}`] })).toEqual({ items: [] });
  });
  it("names a group the team shares only where it is shared, and not once that has ended", async () => {
    const scope = "w:acc//ws1", here = { context: { account: "acc", workspace: "ws1" } }, groupOf = (id: string, project = "") => ({ v: 1, id, name: "Flat", currency: "INR", people: [{ id: "p1", name: "Asha" }], months: [], changed: 1, team: { scope: project ? `j:acc//ws1/${project}` : scope, project, place: "Mini HQ", by: { id: "u1", name: "Asha" }, self: "u2" } });
    const kept = host.kvFor("ws1");
    kept.set("group:g_flat", groupOf("g_flat")); kept.set("group:g_plan", groupOf("g_plan", "p1"));
    const flat = { key: "g_flat", title: "Flat", kind: "Group", detail: "Shared with Mini HQ", was: ["mine:g_flat"] };
    // Linked before it was shared: the same group, under the key it was asked for, with the one it has now.
    expect(await ask({ keys: ["g_flat", "mine:g_flat", "g_plan"] }, PERSON, here)).toEqual({ items: [flat, { ...flat, key: "mine:g_flat", now: "g_flat" }] });
    expect((await ask({ query: "flat" }, AGENT, { context: { ...here.context, project: "p1" } })).items.map((i) => i.key)).toEqual(["g_plan"]);
    expect(await ask({ keys: ["g_flat"] }, PERSON, { context: { account: "acc", workspace: "ws2" } })).toEqual({ items: [] });
    kept.set(`collab/v1/t/${scope}/group.g_flat/access-removed`, true);
    expect(await ask({ keys: ["g_flat"] }, PERSON, here)).toEqual({ items: [] });
  });
  it("reads the costs of no more groups than it needs, and none that is archived", async () => {
    const make = async (name: string, what: string): Promise<{ id: string; cost: string }> => { const id = await goa(["Ana"], name); return { id, cost: (await run("sharedcosts.cost.add.v1", { group: id, what, amount: 10 })).entry.id }; };
    const old = await make("Old trip", "Hotel"), flat = await make("Flat", "Hotel"), hotel = await make("Hotel week", "Hotel");
    await run("sharedcosts.group.update.v1", { group: old.id, archived: true });
    /** The groups whose own record or costs were asked for, by one ask. */
    const reads = async (input: Actions["sharedcosts.linked.items.v1"]["input"]): Promise<{ keys: string[]; read: string[]; costs: string[] }> => {
      const from = host.calls.length, { items } = await ask(input), asked = host.calls.slice(from).flatMap((c) => (c.op === "getMany" ? (c.args as { keys: string[] }).keys : c.op === "list" ? ["every group:"] : []));
      const of = (start: string): string[] => [...new Set(asked.filter((k) => k.startsWith(start)).map((k) => k.split(":")[1] ?? ""))].sort();
      return { keys: items.map((i) => i.key), read: asked.includes("every group:") ? ["every group"] : of("group:"), costs: of("costs:") };
    };
    // A group's name comes first, and is enough.
    expect(await reads({ query: "hotel", limit: 1 })).toEqual({ keys: [`mine:${hotel.id}`], read: ["every group"], costs: [] });
    expect(await reads({ query: "hotel", limit: 2 })).toEqual({ keys: [`mine:${hotel.id}`, `mine:${hotel.cost}`], read: ["every group"], costs: [hotel.id] });
    expect(await reads({ query: "hotel" })).toEqual({ keys: [`mine:${hotel.id}`, `mine:${hotel.cost}`, `mine:${flat.cost}`], read: ["every group"], costs: [flat.id, hotel.id].sort() });
    expect((await reads({ query: "old trip" })).keys).toEqual([`mine:${old.id}`]);
    // By keys only the groups they name, an archived one too.
    expect(await reads({ keys: [`mine:${old.cost}`, `mine:${flat.id}`] })).toEqual({ keys: [`mine:${flat.id}`, `mine:${old.cost}`], read: [old.id, flat.id].sort(), costs: [old.id] });
  });
  it("refuses another app", async () => { await expect(ask({ query: "goa" }, { kind: "app", appId: "dev.acme.spy" })).rejects.toMatchObject({ code: "forbidden" }); });
});
