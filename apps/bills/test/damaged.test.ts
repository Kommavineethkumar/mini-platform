// What is stored but cannot be read is never written over: made-up damage in storage, and the real actions on top of it.
import { createTestHost, type TestHost } from "@mini/sdk/testing";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import manifest from "../manifest.json";
import worker, { type Actions } from "../src/worker";

let host: TestHost, restore: () => void;
beforeEach(() => { host = createTestHost({ manifest, now: new Date(2026, 11, 24, 10) }); restore = host.clock.install(); });
afterEach(() => restore());
const run = <K extends keyof Actions & string>(action: K, input: Actions[K]["input"]) => host.run<Actions[K]["output"]>(worker, action, input);
const add = async (name: string, over: object = {}) => (await run("bills.add.v1", { name, amount: 499, howOften: "1 month", next: "2026-12-27", ...over } as Actions["bills.add.v1"]["input"])).bill.id;
const damaged = (key: string, over: object) => { const v = { ...(host.kv.get(key) as object), ...over }; host.kv.set(key, v); return v; };
const CSV = "Name,Amount,How often,Next payment\nGym,30,every month,2027-01-05\n";

describe("the currency everything is in, when it cannot be read", () => {
  it.each([["cut short", "{\"v\":1,\"curr"], ["from a newer version", { v: 2, money: { code: "JPY", scale: 2 } }]])("is not guessed anew over what was kept: %s", async (_how, book) => {
    await run("bills.currency.set.v1", { currency: "JPY" });
    const id = await add("Music"), bill = structuredClone(host.kv.get(`bill:${id}`));
    host.kv.set("book", structuredClone(book));
    const all = structuredClone([...host.kv]), said = "The currency of your bills could not be read. Nothing was changed, and what was kept is still there. An update of Bills, or a backup, may bring it back.";
    await expect(add("Gym")).rejects.toThrow(said);
    await expect(run("bills.import.v1", { text: CSV })).rejects.toThrow(said);
    await expect(run("bills.update.v1", { id, amount: 599 })).rejects.toThrow(said);
    await expect(run("bills.currency.set.v1", { currency: "EUR" })).rejects.toThrow(said);
    expect([...host.kv]).toEqual(all);
    expect(host.kv.get(`bill:${id}`)).toEqual(bill);
    expect((await run("bills.list.v1", {})).bills.map((b) => b.name)).toEqual(["Music"]);
  });
});

describe("what was paid, when it cannot be read", () => {
  it("is left as it is, and the person is told, while the rest of the bill can be changed", async () => {
    const id = await add("Rent", { payMyself: true }), key = `bill:${id}`, log = [["2026-11-27", 499]], kept = damaged(key, { log });
    await expect(run("bills.paid.v1", { id, date: "2026-12-27", amount: 510 })).rejects.toThrow("What you paid for “Rent” could not be read. Nothing was changed, and what was kept is still there. An update of Bills, or a backup, may bring it back.");
    expect(host.kv.get(key)).toEqual(kept);
    const { undo } = await run("bills.update.v1", { id, note: "Landlord: Ana" });
    expect(host.kv.get(key)).toMatchObject({ note: "Landlord: Ana", log });
    await host.run(worker, undo.action, undo.input);
    expect(host.kv.get(key)).toMatchObject({ log });
    const gone = await run("bills.delete.v1", { id });
    await host.run(worker, gone.undo.action, gone.undo.input);
    expect(host.kv.get(key)).toMatchObject({ name: "Rent", log });
  });
  it("goes along when it is one payment, one old price or one field among good ones", async () => {
    const id = await add("Rent"), key = `bill:${id}`, { terms, log } = host.kv.get(key) as { terms: unknown[]; log: object };
    const term = { from: "2025-01-01", price: "450.00" }, paid = { paid: { on: "2026-11-27" }, amount: 49900 }, page = { v: 2, href: "https://example.com/plans" };
    damaged(key, { terms: [term, ...terms], log: { ...log, "2026-11-27": paid, "Oct 2026": { amount: 1 } }, page, sharedWith: ["Ana"] });
    await run("bills.paid.v1", { id, date: "2026-12-27", amount: 510 });
    await run("bills.update.v1", { id, amount: 520 });
    const now = host.kv.get(key) as { terms: unknown[]; log: Record<string, unknown> };
    expect(now.terms).toContainEqual(term);
    expect(now.log).toMatchObject({ "2026-11-27": paid, "Oct 2026": { amount: 1 }, "2026-12-27": { amount: 51000 } });
    expect(now).toMatchObject({ page, sharedWith: ["Ana"] });
  });
});

it("a deleted bill that cannot be read is not thrown away early", async () => {
  const id = await add("Rent");
  await run("bills.delete.v1", { id });
  host.kv.set(`was:${id}`, "{\"v\":1,");
  await run("bills.delete.v1", { id: await add("Gym") });
  expect(host.kv.get(`was:${id}`)).toBe("{\"v\":1,");
});

it("a file comes in in one write, and a second time adds nothing twice", async () => {
  expect(await run("bills.import.v1", { text: CSV })).toMatchObject({ added: 1 });
  expect(host.calls.filter((c) => c.op === "compareExchangeMany")).toHaveLength(1);
  expect(await run("bills.import.v1", { text: CSV })).toMatchObject({ added: 0, alreadyHere: 1 });
});
