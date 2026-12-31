// What is stored but cannot be read is never written over: made-up damage in storage, and the real actions on top of it.
import { createTestHost, type TestHost } from "@mini/sdk/testing";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import manifest from "../manifest.json";
import { open } from "../src/store";
import worker, { type Actions } from "../src/worker";

let host: TestHost, restore: () => void;
beforeEach(() => { host = createTestHost({ manifest, now: new Date(2026, 11, 20, 10) }); restore = host.clock.install(); });
afterEach(() => restore());
const run = async <K extends keyof Actions & string>(action: K, input: Actions[K]["input"]) => { const out = await host.run(worker, action, input) as Awaited<Actions[K]["output"]>; host.clock.advance(1000); return out; };
const goa = async () => (await run("sharedcosts.group.add.v1", { name: "Goa", people: ["Ana", "Ben"], currency: "INR" })).group.id;
const spent = (what: string, amount: number, date?: string) => run("sharedcosts.cost.add.v1", { what, amount, ...(date ? { date } : {}) });
const damaged = (key: string, over: object) => { const v = { ...(host.kv.get(key) as object), ...over }; host.kv.set(key, v); return v; };
const said = (what: string) => `${what} could not be read. Nothing was changed, and what was kept is still there. An update of Shared costs, or a backup, may bring it back.`;

describe("a month of costs that cannot be read", () => {
  it.each([["cut short", "{\"v\":1,\"entr"], ["from a newer version", { v: 2, byId: { a: { what: "Hotel" } } }]])("is left as it is, and the person is told: %s", async (_how, value) => {
    const id = await goa(), key = `costs:${id}:2026-12`;
    await spent("Hotel", 900);
    await spent("Boat", 90, "2026-11-30");
    host.kv.set(key, structuredClone(value));
    const all = structuredClone([...host.kv]);
    await expect(spent("Tea", 30)).rejects.toThrow(said("The costs of December 2026 in “Goa”"));
    await expect(run("sharedcosts.import.v1", { text: "Date,Description,Category,Cost,Currency,Ana,Ben,Me\n2026-12-02,Taxi,General,30.00,INR,-10.00,-10.00,20.00\n", me: 2, target: id })).rejects.toThrow("could not be read");
    // Another month is not touched either: the sums of the group would leave out what could not be read.
    await expect(spent("Bus", 30, "2026-11-28")).rejects.toThrow("could not be read");
    expect([...host.kv]).toEqual(all);
    // What needs no sums goes on, and the sums stay.
    const { sums } = host.kv.get(`group:${id}`) as { sums: object };
    await run("sharedcosts.group.update.v1", { group: id, name: "Goa trip" });
    expect(host.kv.get(`group:${id}`)).toMatchObject({ name: "Goa trip", sums });
    expect(host.kv.get(key)).toEqual(value);
  });
});

it("one cost that cannot be read goes along untouched among the others, also when it is the last one of its month", async () => {
  const id = await goa(), key = `costs:${id}:2026-12`, odd = { id: "x", what: "Hotel", date: "2026-12-01", money: { minor: 90000 } };
  const { entry } = await spent("Dinner", 300);
  damaged(key, { entries: [odd, ...(host.kv.get(key) as { entries: unknown[] }).entries] });
  const { entry: tea } = await spent("Tea", 30);
  const entries = () => (host.kv.get(key) as { entries: unknown[] } | undefined)?.entries;
  expect(entries()).toHaveLength(3); expect(entries()).toContainEqual(odd);
  for (const e of [entry, tea]) await run("sharedcosts.entry.delete.v1", { id: e.id });
  expect(entries()).toEqual([odd]);
  await spent("Tea", 30);
  expect(entries()).toContainEqual(odd);
});

it.each([["people", "The people of"], ["months", "The costs of"], ["team", "Who shares"]])("a group whose %s cannot be read keeps them, and what hangs on them", async (field, what) => {
  const id = await goa(), key = `group:${id}`;
  await spent("Hotel", 900);
  const cost = structuredClone(host.kv.get(`costs:${id}:2026-12`)), { people, sums } = host.kv.get(key) as { people: object[]; sums: object };
  // What Ana paid and owes would go with them.
  const kept = damaged(key, { [field]: field === "people" ? [people[0], { ...people[1], name: { first: "Ana" } }, people[2]] : field === "months" ? "2026-12" : { room: "r1" } });
  await expect(run("sharedcosts.cost.add.v1", { group: id, what: "Tea", amount: 30 })).rejects.toThrow(said(`${what} “Goa”`));
  expect(host.kv.get(key)).toEqual(kept);
  await run("sharedcosts.group.update.v1", { group: id, name: "Goa trip" });
  await run("sharedcosts.group.delete.v1", { group: id });
  expect(host.kv.get(key)).toMatchObject({ name: "Goa trip", [field]: (kept as Record<string, unknown>)[field], sums });
  expect(host.kv.get(`costs:${id}:2026-12`)).toEqual(cost);
});

it("a group with something unread in it is not moved to a team", async () => {
  const id = await goa();
  await spent("Hotel", 900);
  (await open(host.ctx, id)).mustBeWhole();
  const key = `costs:${id}:2026-12`;
  damaged(key, { entries: [{ id: "x" }, ...(host.kv.get(key) as { entries: unknown[] }).entries] });
  await expect(open(host.ctx, id).then((d) => d.mustBeWhole())).rejects.toThrow(said("Some costs in “Goa”"));
});

it("what was deleted lately and cannot be read stays while other things change", async () => {
  const id = await goa();
  host.kv.set(`trash:${id}`, "{\"v\":1,");
  await spent("Hotel", 900);
  expect(host.kv.get(`trash:${id}`)).toBe("{\"v\":1,");
});

it("what a newer version wrote in a group, a person or a cost stays when something else changes, also through the trash", async () => {
  const id = await goa(), key = `costs:${id}:2026-12`, more = { receipt: "r1", place: { name: "Baga" } };
  const { entry } = await spent("Hotel", 900);
  damaged(key, { entries: [{ ...(host.kv.get(key) as { entries: object[] }).entries[0], ...more }] });
  const { people } = host.kv.get(`group:${id}`) as { people: { name: string }[] };
  damaged(`group:${id}`, { cover: "beach", people: people.map((p) => (p.name === "Ana" ? { ...p, payTo: "ana@upi" } : p)) });
  await spent("Tea", 30);
  const hotel = () => (host.kv.get(key) as { entries: { what: string }[] }).entries.find((e) => e.what.startsWith("Hotel"));
  expect(hotel()).toMatchObject(more);
  await run("sharedcosts.group.update.v1", { group: id, name: "Goa trip" });
  expect(host.kv.get(`group:${id}`)).toMatchObject({ name: "Goa trip", cover: "beach", people: expect.arrayContaining([expect.objectContaining({ name: "Ana", payTo: "ana@upi" })]) });
  await run("sharedcosts.entry.delete.v1", { id: entry.id });
  await run("sharedcosts.cost.add.v1", { what: "Bus", amount: 30 });
  await run("sharedcosts.entry.restore.v1", { id: entry.id });
  expect(hotel()).toMatchObject(more);
});
