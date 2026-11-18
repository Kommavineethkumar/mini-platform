import { expect, it, vi } from "vitest";
import { AgentStore, MemoryKv } from "../src/core/store";
import type { Conversation } from "../src/core/types";

async function fixture() {
  const store = new AgentStore(new MemoryKv());
  for (let i = 0; i < 24; i++) {
    const conversation: Conversation = {
      id: `c${i}`, title: i === 2 ? "Needle title" : `Chat ${i}`,
      createdAt: i, updatedAt: i, items: [],
      history: [{ role: "assistant", content: "needle answer" }],
    };
    await store.saveConversation(conversation);
  }
  const read = store.getConversation.bind(store);
  const ids: string[] = [];
  let active = 0, peak = 0;
  vi.spyOn(store, "getConversation").mockImplementation(async (id) => {
    ids.push(id);
    peak = Math.max(peak, ++active);
    try {
      await new Promise<void>((resolve) => queueMicrotask(resolve));
      return await read(id);
    } finally { active--; }
  });
  return { store, ids, peak: () => peak };
}

it("overlaps no-match conversation reads in bounded batches", async () => {
  const f = await fixture();
  expect(await f.store.fullTextSearch("missing phrase")).toEqual([]);
  expect(f.ids).toHaveLength(24);
  expect(f.peak()).toBe(8);
});

it("keeps title-first/newest ordering and reads no more than the remaining hit limit", async () => {
  const f = await fixture();
  expect((await f.store.fullTextSearch("needle", { limit: 3 })).map((h) => h.id)).toEqual(["c2", "c23", "c22"]);
  expect(f.ids).toEqual(["c2", "c23", "c22"]);
  expect(f.peak()).toBe(3);
});
