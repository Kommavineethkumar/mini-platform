// The list of chats is made from the chats. When it is there and cannot be read (a newer Mini kept it another way, or it was cut
// short), it is made again: taken for an empty one, the next save would leave every other chat out of it.
import { describe, expect, it } from "vitest";
import { AgentStore, K, MemoryKv } from "../src/core/store";
import type { Conversation } from "../src/core/types";

const chat = (id: string, updatedAt: number): Conversation => ({ id, title: `About ${id}`, createdAt: 1, updatedAt, items: [] }) as unknown as Conversation;
const NEWER = { v: 9, pages: ["conversations:1"] };

async function three(kv = new MemoryKv()) {
  const store = new AgentStore(kv);
  for (const [i, id] of ["conv_a", "conv_b", "conv_c"].entries()) await store.saveConversation(chat(id, 100 + i));
  return { kv, store };
}
const ids = async (store: AgentStore) => (await store.listConversations()).map((c) => c.id).sort();

describe("a list of chats that cannot be read", () => {
  it("still shows every chat", async () => {
    const { kv } = await three();
    await kv.set(K.convIndex, NEWER);
    expect(await ids(new AgentStore(kv))).toEqual(["conv_a", "conv_b", "conv_c"]);
  });

  it("keeps the other chats when a new one is saved", async () => {
    const { kv } = await three();
    await kv.set(K.convIndex, NEWER);
    const store = new AgentStore(kv);
    await store.saveConversation(chat("conv_d", 200));
    expect(await ids(store)).toEqual(["conv_a", "conv_b", "conv_c", "conv_d"]);
  });

  it("does not bring back a deleted chat, nor lose the rest to one that is damaged", async () => {
    const { kv, store } = await three();
    await store.deleteConversation("conv_b");
    await kv.set(K.conv("conv_x"), "half a ch");
    await kv.set(K.convIndex, NEWER);
    expect(await ids(new AgentStore(kv))).toEqual(["conv_a", "conv_c"]);
  });

  it("is left as it is where the chats cannot be looked up", async () => {
    const { kv } = await three();
    await kv.set(K.convIndex, NEWER);
    Object.assign(kv, { list: undefined });
    await new AgentStore(kv).saveConversation(chat("conv_d", 200)).catch(() => undefined);
    expect(await kv.get(K.convIndex)).toEqual(NEWER);
    expect(await kv.get(K.conv("conv_d"))).toBeDefined();
  });
});
