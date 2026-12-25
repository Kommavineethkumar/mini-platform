// What Mini remembers, when what is stored cannot be read: it is never written over by the next note, and the person is told.
import { expect, it } from "vitest";
import { DEFAULT_MEMORY_CONFIG, KEY, MemoryEngine, type MemoryContext, type Who } from "../src/core/memory";
import { MemoryKv } from "../src/core/store";

const person: Who = { author: "person" }, ctx: MemoryContext = { workspace: "w1", chatId: "c1" };
const make = (kv = new MemoryKv()) => ({ kv, e: new MemoryEngine({ kv, config: { ...DEFAULT_MEMORY_CONFIG }, now: () => 1_700_000_000_000 }) });
const NOT_READ = /could not be read\. Nothing was changed/;

it.each([
  ["cut short", '{"v":2,"items":[{"id":"m1","text":"Omar’s birthday is'],
  ["the wrong shape", { v: 2, items: { m1: { text: "Omar’s birthday is 4 May" } } }],
  ["from a newer Mini", { v: 3, items: [], notes: { m1: "Omar’s birthday is 4 May" } }],
])("a memory that is %s is left as it is by the next note", async (_how, stored) => {
  const { e, kv } = make();
  await kv.set(KEY.ws, stored);
  expect(await e.items(ctx)).toEqual([]);
  await expect(e.save({ text: "The staging server is called Orion", scope: "workspace" }, ctx, person)).rejects.toThrow(NOT_READ);
  expect(await kv.get(KEY.ws)).toEqual(stored);
});

it("a memory that fails to load once is not replaced by the one new note", async () => {
  const { e, kv } = make();
  await e.save({ text: "The staging server is called Orion", scope: "workspace" }, ctx, person);
  const get = kv.get.bind(kv);
  let fail = true;
  kv.get = async <T>(key: string) => { if (fail && key === KEY.ws) throw new Error("busy"); return get<T>(key); };
  await expect(e.save({ text: "The printer is on the second floor", scope: "workspace" }, ctx, person)).rejects.toThrow(NOT_READ);
  fail = false;
  await e.save({ text: "The printer is on the second floor", scope: "workspace" }, ctx, person);
  expect((await e.items(ctx)).map((i) => i.text).sort()).toEqual(["The printer is on the second floor", "The staging server is called Orion"]);
});

it("one note that cannot be read stays stored beside the others, until the person clears it all", async () => {
  const { e, kv } = make(), odd = { id: "m9", words: "Lena is allergic to nuts" };
  await e.save({ text: "The staging server is called Orion", scope: "workspace" }, ctx, person);
  const was = await kv.get<{ items: unknown[] }>(KEY.ws);
  await kv.set(KEY.ws, { ...was, items: [...(was?.items ?? []), odd, null] });
  await e.save({ text: "The printer is on the second floor", scope: "workspace" }, ctx, person);
  const now = (await kv.get<{ items: unknown[] }>(KEY.ws))?.items ?? [];
  expect(now).toHaveLength(3);
  expect(now).toContainEqual(odd);
  expect(await e.items(ctx)).toHaveLength(2);
  await e.clear("workspace", ctx);
  expect(await kv.get(KEY.ws)).toMatchObject({ items: [] });
});

it("the older memory page is not taken away while it cannot be added to what is here", async () => {
  const { e, kv } = make();
  await kv.set("memory.md", "- Omar’s birthday is 4 May\n");
  await kv.set(KEY.ws, "cut sho");
  expect(await e.items(ctx)).toEqual([]);
  expect(await kv.get("memory.md")).toBe("- Omar’s birthday is 4 May\n");
  expect(await kv.get(KEY.ws)).toBe("cut sho");
});
