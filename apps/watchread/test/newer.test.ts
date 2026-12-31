// What a newer Watch and read wrote and this one does not know, or what is damaged, is the person's all the same: a change beside it leaves it there.
import { createTestHost, type TestHost } from "@mini/sdk/testing";
import { afterEach, beforeEach, expect, it } from "vitest";
import manifest from "../manifest.json";
import worker, { type Actions } from "../src/worker";

let host: TestHost, restore: () => void;
beforeEach(() => { host = createTestHost({ manifest, now: new Date(2026, 11, 24, 20) }); restore = host.clock.install(); });
afterEach(() => restore());
const run = async <K extends keyof Actions & string>(action: K, input: Actions[K]["input"]) => { host.clock.advance(5); return await host.run(worker, action, input) as Actions[K]["output"]; };
const add = async (text: string) => { const [t] = (await run("watchread.add.v1", { text })).titles; if (!t) throw new Error("nothing added"); return t.id; };
const kept = (key: string) => host.kv.get(key) as Record<string, unknown>;

it("a title keeps it through a change, a move, a list taken away, and a delete that is taken back", async () => {
  const id = await add("Dune book from Ravi"), more = { rating: 4.5, length: "epic", cast: ["Asha"] };
  host.kv.set(`w:${id}`, { ...kept(`w:${id}`), ...more });
  await run("watchread.update.v1", { id, notes: "The first one", lists: ["Summer"] });
  expect(kept(`w:${id}`)).toMatchObject({ ...more, notes: "The first one" });
  await run("watchread.lists.change.v1", { list: "Summer", to: "" });
  expect(kept(`w:${id}`)).toMatchObject(more);
  await run("watchread.move.v1", { id, to: "underway" });
  await run("watchread.next.v1", { id });
  expect(kept(`u:${id}`)).toMatchObject({ ...more, state: "underway", chapter: 2 });
  await run("watchread.delete.v1", { id });
  await run("watchread.restore.v1", { ids: [id] });
  expect(kept(`u:${id}`)).toMatchObject({ ...more, state: "underway", chapter: 2 });
  // One that is given a value takes it, and an empty one takes it away again.
  await run("watchread.update.v1", { id, length: "long" });
  expect(kept(`u:${id}`).length).toBe("long");
  await run("watchread.update.v1", { id, length: "" });
  expect(kept(`u:${id}`)).not.toHaveProperty("length");
});

it("a place in it that this kind does not count does not come up when the kind is changed", async () => {
  const id = await add("Dune film");
  host.kv.set(`w:${id}`, { ...kept(`w:${id}`), episodes: 9 });
  await run("watchread.update.v1", { id, kind: "series" });
  expect(kept(`w:${id}`)).not.toHaveProperty("episodes");
});

it("one thought that cannot be read stays beside the others, and so does what is not known in one", async () => {
  const id = await add("Dune book"), key = `said:${id}`;
  const { thought } = await run("watchread.thoughts.add.v1", { id, text: "Fear is the mind-killer" });
  const odd = { id: "n1", on: "2026-12-20", ink: [[1, 2], [3, 4]] }, v = kept(key) as { items: object[] };
  host.kv.set(key, { ...v, items: [odd, { ...v.items[0], tint: "blue" }] });
  await run("watchread.thoughts.add.v1", { id, text: "The spice must flow" });
  await run("watchread.thoughts.change.v1", { id, thought: thought.id, at: "Page 12" });
  const items = (kept(key) as { items: { text?: string }[] }).items;
  expect(items).toHaveLength(3);
  expect(items).toContainEqual(odd);
  expect(items.find((t) => t.text === thought.text)).toMatchObject({ at: "Page 12", tint: "blue" });
  await run("watchread.thoughts.delete.v1", { id, thought: thought.id });
  await run("watchread.thoughts.delete.v1", { id, thought: (await run("watchread.thoughts.list.v1", { id })).thoughts[0]?.id ?? "" });
  expect((kept(key) as { items: unknown[] }).items).toEqual([odd]);
});

it.each([["cut short", "{\"v\":1,\"it"], ["from a newer version", { v: 2, pages: { 12: "Fear" } }]])("thoughts and goals %s are left as they are, and the person is told", async (_how, damage) => {
  const id = await add("Dune book");
  host.kv.set(`said:${id}`, structuredClone(damage));
  host.kv.set("goals", structuredClone(damage));
  await expect(run("watchread.thoughts.add.v1", { id, text: "The spice must flow" })).rejects.toThrow("could not be read. Nothing was changed");
  await expect(run("watchread.goal.set.v1", { book: 24 })).rejects.toThrow("could not be read. Nothing was changed");
  expect([kept(`said:${id}`), kept("goals")]).toEqual([damage, damage]);
});

it("a goal of a kind that is not known here stays when another one is set", async () => {
  host.kv.set("goals", { v: 1, years: { 2026: { book: 12, comic: 30 }, 2025: { comic: 10 } } });
  await run("watchread.goal.set.v1", { book: 24 });
  expect(kept("goals")).toMatchObject({ years: { 2026: { book: 24, comic: 30 }, 2025: { comic: 10 } } });
  await run("watchread.goal.set.v1", { book: 0 });
  expect(kept("goals")).toMatchObject({ years: { 2026: { comic: 30 } } });
  expect((kept("goals").years as Record<string, object>)[2026]).not.toHaveProperty("book");
});

it("a list that was taken away still comes back after another one was taken away too", async () => {
  const a = await add("Dune book"), b = await add("Emma book");
  await run("watchread.update.v1", { id: a, lists: ["Summer", "Book club"] });
  await run("watchread.update.v1", { id: b, lists: ["Book club"] });
  const first = await run("watchread.lists.change.v1", { list: "Summer", to: "" }), second = await run("watchread.lists.change.v1", { list: "Book club", to: "" });
  await host.run(worker, first.undo?.action ?? "", first.undo?.input);
  await host.run(worker, second.undo?.action ?? "", second.undo?.input);
  expect(kept(`w:${a}`).lists).toEqual(["Summer", "Book club"]);
  expect(kept(`w:${b}`).lists).toEqual(["Book club"]);
});
