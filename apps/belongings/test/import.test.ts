import { createTestHost } from "@mini/sdk/testing";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import manifest from "../manifest.json";
import type { GivenThing } from "../src/listFile";
import worker, { type Actions } from "../src/worker";
import { misfit, type Schema } from "./schema";

let host: ReturnType<typeof createTestHost>, restore: () => void;
beforeEach(() => { host = createTestHost({ manifest, now: new Date(2026, 11, 24, 10), kv: { money: { v: 1, currency: "EUR" } } }); restore = host.clock.install(); });
afterEach(() => restore());
async function run<K extends keyof Actions>(action: K, input: Actions[K]["input"]): Promise<Actions[K]["output"]> {
  const out = await host.run<Actions[K]["output"]>(worker, action, input);
  expect(misfit(out, (manifest.actions.find((a) => a.id === action)?.output ?? {}) as Schema), action).toBeNull();
  return out;
}
const some = (n: number, from = 1): GivenThing[] => Array.from({ length: n }, (_, i) => ({ name: `Thing ${i + from}` }));
const names = async () => (await run("belongings.list.v1", {})).things.map((t) => t.name);
const keys = (prefix: string) => [...host.kv.keys()].filter((k) => k.startsWith(prefix));
const picture = (mark: string) => ({ photo: `data:image/jpeg;base64,/9j/${mark}`, thumb: `data:image/jpeg;base64,/9j/${mark}s` });

describe("importing things", () => {
  it("adds part by part with photos, and takes all of it back, pictures included", async () => {
    await run("belongings.add.v1", { name: "thing 2" });
    const a = await run("belongings.import.v1", { name: "home.zip", things: [{ name: "Drill", lent: { to: "Ana", since: "2026-11-02" }, price: 12.5 }, { name: "Thing 2" }, { name: "Old", gone: "2026-01-05" }] });
    expect(a.ids.map((x) => x !== null)).toEqual([true, false, true]);
    const drill = a.ids[0] ?? "", id = a.import ?? "";
    for (const m of ["one", "two"]) await run("belongings.import.photo.v1", { import: id, id: drill, ...picture(m) });
    await run("belongings.import.v1", { import: id, name: "home.zip", things: [...some(99, 10), { name: "Drill" }] });
    const all = (await run("belongings.list.v1", {})).things;
    expect(all).toHaveLength(103);
    expect(all.find((t) => t.id === drill)).toMatchObject({ photos: 2, price: 12.5, lent: { to: "Ana", since: "2026-11-02" } });
    expect([all.find((t) => t.name === "Old")?.gone, (host.kv.get(`cover:${drill}`) as { url: string }).url.slice(-4)]).toEqual(["2026-01-05", "ones"]);
    expect((await run("belongings.import.last.v1", {})).last).toMatchObject({ name: "home.zip", things: 102 });
    expect(await run("belongings.import.undo.v1", { import: id })).toEqual({ removed: 102, message: "Took back 102 things from home.zip." });
    expect([await names(), keys("photo:"), keys("cover:"), keys("import:"), keys("bin:")]).toEqual([["thing 2"], [], [], [], []]);
  });
  it("leaves what was changed, given a photo or deleted since", async () => {
    const { import: id = "", ids } = await run("belongings.import.v1", { name: "f", things: some(4) }), [a, b, c] = ids.map((x) => x ?? "");
    await run("belongings.update.v1", { id: a ?? "", place: "Attic" });
    await run("belongings.photo.add.v1", { id: b ?? "", ...picture("mine") });
    await run("belongings.delete.v1", { id: c });
    await expect(run("belongings.import.photo.v1", { import: id, id: a ?? "", ...picture("late") })).rejects.toThrow("changed or taken back");
    expect(await run("belongings.import.undo.v1", { import: id })).toEqual({ removed: 1, message: "Took back 1 thing from f. 3 you changed or deleted since were left as they are." });
    expect([await names(), keys("photo:").length, keys("bin:").length]).toEqual([["Thing 1", "Thing 2"], 1, 1]);
  });
  it("two alike in one file both come in, also over two parts, and not again the next time", async () => {
    const chair = { name: "Chair" }, a = await run("belongings.import.v1", { name: "f", things: [chair, chair] });
    expect((await run("belongings.import.v1", { import: a.import, name: "f", things: [chair] })).ids[0]).not.toBeNull();
    expect(await run("belongings.import.v1", { name: "f", things: [chair, chair, chair] })).toEqual({ ids: [null, null, null] });
    expect(keys("import:")).toHaveLength(1);
  });
  it("keeps the last five, and refuses more than there is room for", async () => {
    for (let i = 0; i < 7; i++) { host.clock.advance(1000); await run("belongings.import.v1", { name: `f${i}`, things: some(1, i) }); }
    expect([keys("import:").length, (await run("belongings.import.last.v1", {})).last?.name]).toEqual([5, "f6"]);
    for (let i = 0; i < 9; i++) await run("belongings.import.v1", { name: "big", things: some(100, 100 + i * 100) });
    await expect(run("belongings.import.v1", { name: "big", things: some(100, 5000) })).rejects.toThrow("up to 1000 things");
    expect(await names()).toHaveLength(907);
  });
  it.each([
    [{ things: [] }, "Import 1 to 100"], [{ things: some(101) }, "Import 1 to 100"], [{ things: [null] }, "with its name"], [{ things: [{ name: " " }] }, "Give it a name"], [{ things: [{ name: "x", bought: "2030-01-01" }] }, "has not come yet"],
    [{ things: [{ name: "x", price: "=1" }] }, "Give the price as a number"], [{ things: [{ name: "x", lent: { to: "", since: "2026-01-01" } }] }, "Say who has it"], [{ things: [{ name: "x", gone: "soon" }] }, "as a date"],
    [{ import: "__proto__", things: some(1) }, "not known"], [{ import: "i123456789", things: some(1) }, "taken back meanwhile"],
  ])("refuses %j", async (input, words) => {
    await expect(host.run(worker, "belongings.import.v1", input)).rejects.toThrow(words);
    expect([...host.kv.keys()]).toEqual(["money"]);
  });
  it("takes a photo only as a small JPEG, and only for a thing of that import", async () => {
    const { import: id = "", ids } = await run("belongings.import.v1", { name: "f", things: some(1) }), own = { import: id, id: ids[0] ?? "" };
    await expect(run("belongings.import.photo.v1", { ...own, photo: "data:text/html,x", thumb: "x" })).rejects.toThrow("JPEG");
    const other = (await run("belongings.add.v1", { name: "Mine" })).thing.id;
    await expect(run("belongings.import.photo.v1", { import: id, id: other, ...picture("x") })).rejects.toThrow("changed or taken back");
    expect(keys("photo:")).toEqual([]);
  });
});
