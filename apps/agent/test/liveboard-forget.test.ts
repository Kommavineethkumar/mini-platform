// A deleted chat's own board goes with it, and nothing Canvas does can hold up or fail the deletion.
import { describe, expect, it } from "vitest";
import { FORGET_KEY, boardForgetter, boardKey } from "../src/core/liveboard/forget";
import { AgentStore, MemoryKv } from "../src/core/store";
import type { Conversation } from "../src/core/types";

const chat = (id: string, bot = false) => ({ id, title: id, items: [], history: [], createdAt: 1, updatedAt: 1, ...(bot ? { bot: true } : {}) }) as unknown as Conversation;
const refusal = (code: string) => Object.assign(new Error(code), { code });

function world(answer: (session: string) => Promise<unknown> = async () => ({ forgotten: true })) {
  const kv = new MemoryKv(), asked: string[] = [], state = { answer };
  const store = new AgentStore(kv, { onDeleted: boardForgetter(kv, (action, input) => {
    expect(action).toBe("canvas.board.forget.v1");
    asked.push(input.session);
    return state.answer(input.session);
  }) });
  /** Save a chat, by default one that has a board of its own. */
  const save = async (c: Conversation, hasBoard = true) => { await store.saveConversation(c); if (hasBoard) await kv.set(boardKey(c.id), 1); };
  return { kv, store, asked, state, save };
}

describe("deleting a chat forgets its board", () => {
  it("asks Canvas once the chat, or the bot, is gone", async () => {
    const w = world();
    for (const c of [chat("conv_aaaaaa"), chat("bot_bbbbbb", true)]) {
      await w.save(c);
      await w.store.deleteConversation(c.id);
      expect(await w.store.getConversation(c.id)).toBeUndefined();
    }
    expect(w.asked).toEqual(["conv_aaaaaa", "bot_bbbbbb"]);
    expect(await w.kv.get(FORGET_KEY)).toBeUndefined();
  });

  it("asks when a deletion that stopped part way is finished later, not before", async () => {
    const w = world();
    await w.save(chat("conv_aaaaaa"));
    await expect(w.store.deleteConversation("conv_aaaaaa", { beforeUnlist: async () => { throw new Error("closed"); } })).rejects.toThrow("closed");
    expect(w.asked).toEqual([]);
    await w.store.deleteConversation("conv_aaaaaa");
    expect(w.asked).toEqual(["conv_aaaaaa"]);
  });

  it("finishes the deletion when Canvas fails, and asks again at the next one", async () => {
    const w = world(async () => { throw refusal("upstream_error"); });
    for (const id of ["conv_aaaaaa", "conv_bbbbbb"]) { await w.save(chat(id)); await w.store.deleteConversation(id); }
    expect(await w.store.listConversations()).toEqual([]);
    expect(await w.kv.get(FORGET_KEY)).toEqual(["conv_aaaaaa", "conv_bbbbbb"]);
    w.state.answer = async () => ({ forgotten: true });
    w.asked.length = 0;
    await w.save(chat("conv_cccccc"));
    await w.store.deleteConversation("conv_cccccc");
    expect(w.asked).toEqual(["conv_cccccc", "conv_bbbbbb", "conv_aaaaaa"]);
    expect(await w.kv.get(FORGET_KEY)).toEqual([]);
  });

  it("does not trouble Canvas for a chat that never had a board, but still asks for the ones left over", async () => {
    const w = world(async () => { throw refusal("upstream_error"); });
    await w.save(chat("conv_aaaaaa"), false);
    await w.store.deleteConversation("conv_aaaaaa");
    expect(w.asked).toEqual([]);
    await w.save(chat("conv_bbbbbb"));
    await w.store.deleteConversation("conv_bbbbbb");
    w.state.answer = async () => ({ forgotten: true });
    w.asked.length = 0;
    await w.save(chat("conv_cccccc"), false);
    await w.store.deleteConversation("conv_cccccc");
    expect(w.asked).toEqual(["conv_bbbbbb"]);
    expect([...w.kv.data.keys()].filter((k) => k.startsWith("liveboard:"))).toEqual([FORGET_KEY]);
  });

  it("keeps nothing to ask later when there is no Canvas, or an older one", async () => {
    const w = world(async () => { throw refusal("not_found"); });
    await w.save(chat("conv_aaaaaa"));
    await w.store.deleteConversation("conv_aaaaaa");
    expect(await w.kv.get(FORGET_KEY)).toBeUndefined();
  });
});
