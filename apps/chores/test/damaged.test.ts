// What is stored but cannot be read is never written over: made-up damage in storage, and the real actions on top of it.
import { createTestHost, type TestHost } from "@mini/sdk/testing";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import manifest from "../manifest.json";
import worker, { type Actions } from "../src/worker";

let host: TestHost, restore: () => void;
beforeEach(() => { host = createTestHost({ manifest, now: new Date(2026, 11, 24, 10) }); restore = host.clock.install(); });
afterEach(() => restore());
const run = <K extends keyof Actions & string>(action: K, input: Actions[K]["input"]) => host.run<Actions[K]["output"]>(worker, action, input);
const add = async (name: string) => (await run("chores.add.v1", { name, rhythm: "1 week" } as Actions["chores.add.v1"]["input"])).chore.id;

describe("the days a chore was done, when they cannot be read", () => {
  it.each([["cut short", "2026-12-01,2026-"], ["from a newer version", { 2026: ["12-01", "12-08"] }]])("are left as they are when %s, and the person is told", async (_how, log) => {
    const id = await add("Vacuum"), key = `chore:${id}`, kept = { ...(host.kv.get(key) as object), log };
    host.kv.set(key, kept);
    for (const change of [run("chores.done.v1", { id }), run("chores.done.v1", { id, date: "2026-12-20", note: "Behind the sofa too" })]) await expect(change).rejects.toThrow("When you did “Vacuum” could not be read. Nothing was changed, and what was kept is still there. An update of Chores, or a backup, may bring it back.");
    expect(host.kv.get(key)).toEqual(kept);
    // Its name is no trouble, and nor is deleting it and bringing it back.
    await run("chores.update.v1", { id, name: "Vacuum upstairs" });
    await run("chores.delete.v1", { id });
    await run("chores.restore.v1", { id });
    expect(host.kv.get(key)).toMatchObject({ name: "Vacuum upstairs", log });
  });
  it("keep the one that cannot be read beside the others", async () => {
    const id = await add("Vacuum"), key = `chore:${id}`, odd = { day: "2026-11-30", by: "Ana" };
    host.kv.set(key, { ...(host.kv.get(key) as object), log: ["2026-12-01", odd, "2026-12-08"], logNotes: { "2026-12-01": "Stairs", "2026-12-08": { rich: "Attic" } } });
    await run("chores.done.v1", { id });
    expect(host.kv.get(key)).toMatchObject({ logNotes: { "2026-12-01": "Stairs", "2026-12-08": { rich: "Attic" } } });
    const { log } = host.kv.get(key) as { log: unknown[] };
    expect(log).toContainEqual(odd);
    expect(log.filter((d) => typeof d === "string")).toEqual(["2026-12-01", "2026-12-08", "2026-12-24"]);
    expect((await run("chores.last.v1", { id })).total).toBe(3);
  });
});

it("a chore that cannot be read at all stays where it is, whatever else is added, done or brought in", async () => {
  const id = await add("Vacuum"), key = `chore:${id}`;
  host.kv.set(key, "{\"v\":1,\"id\"");
  await expect(run("chores.done.v1", { id })).rejects.toThrow("not there");
  await run("chores.done.v1", { id: await add("Water the plants") });
  await run("chores.import.v1", { text: "Name,How often,Last done\nVacuum,every week,2026-12-01\n", name: "chores.csv" });
  expect(host.kv.get(key)).toBe("{\"v\":1,\"id\"");
});

it("a file comes in in one write, and a second time adds nothing twice", async () => {
  const text = "Name,How often,Last done\nVacuum,every week,2026-12-01\nDust,every month,2026-12-02\n";
  expect((await run("chores.import.v1", { text })).added).toBe(2);
  expect(host.calls.filter((c) => c.op === "compareExchangeMany")).toHaveLength(1);
  expect(await run("chores.import.v1", { text })).toMatchObject({ added: 0, alreadyHere: 2 });
});
