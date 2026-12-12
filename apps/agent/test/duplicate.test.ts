// Passing paper's Copy in the Agent (src/duplicate.ts): a duplicate is a new chat "Copy of <title>" with the chat's thread up to
// now and no run started; a turn still going or waiting stays out of it, with its tools, and no lasting yes is copied. Only a
// copy this view made, with nobody having written in it, is ever deleted on the shell's discard.
import { describe, expect, it, vi } from "vitest";
import { forkConversation } from "../src/core/branch";
import { AgentStore, MemoryKv } from "../src/core/store";
import type { Conversation } from "../src/core/types";
import { copyEnd, copyTitle, makeAgentDuplicate, type DuplicateDeps } from "../src/duplicate";
import { chatEntries } from "../src/ui/sidebar";

/** The value, or a clear failure when the test setup did not produce it. */
function must<T>(v: T | null | undefined, what: string): T {
  if (v === null || v === undefined) throw new Error(`Expected ${what}`);
  return v;
}

const RULE = { action: "mail.send.v1", decision: "allow" } as never;

/** A chat with a finished turn and a second turn whose run waits on an approval (its tool call has no result yet). */
const chat = (over: Partial<Conversation> = {}): Conversation => ({
  id: "conv_src", title: "Trip plan", titleSet: true, createdAt: 1, updatedAt: 1,
  items: [
    { kind: "user", id: "u1", text: "Plan the trip", at: 1 },
    { kind: "run", id: "r1", runId: "run_1", at: 2 },
    { kind: "user", id: "u2", text: "Book it", at: 3 },
    { kind: "run", id: "r2", runId: "run_2", at: 4 },
  ],
  history: [
    { role: "user", content: "Plan the trip" },
    { role: "assistant", content: "Here is a plan." },
    { role: "user", content: "Book it" },
    { role: "assistant", content: [{ type: "tool_use", id: "tu_1", name: "travel_book", input: {} }] },
  ],
  lastRunId: "run_2", lastStatus: "done", permissionRules: [RULE],
  goal: { text: "Book the trip" } as never, checkpoints: [{ runId: "run_1" } as never],
  ...over,
});

async function setup(conv: Conversation | null = chat(), open: Record<string, boolean> = {}) {
  const store = new AgentStore(new MemoryKv());
  if (conv) await store.saveConversation(conv);
  const drafts = new Map<string, string>();
  const deps: DuplicateDeps = {
    refusal: () => null,
    open: async () => (conv ? (await store.getConversation(conv.id)) ?? null : null),
    runOpen: async (rid) => open[rid] === true,
    fork: vi.fn(async (id: string, itemId: string | undefined, title: string) => {
      const r = await forkConversation(store, id, { ...(itemId ? { itemId } : {}), title });
      return r.ok ? r.conversation : null;
    }),
    read: async (id) => (await store.getConversation(id)) ?? null,
    draft: async (id) => drafts.get(id) ?? "",
    remove: vi.fn(async (id: string) => { await store.deleteConversation(id); }),
    changed: vi.fn(),
  };
  return { store, deps, drafts, dup: makeAgentDuplicate(() => deps) };
}

describe("copyTitle and copyEnd", () => {
  it("names the copy in one plain line the shell takes", () => {
    expect(copyTitle("Trip plan")).toBe("Copy of Trip plan");
    expect(copyTitle("  a‮\nb  ")).toBe("Copy of a b");
    expect(copyTitle("")).toBe("Copy of chat");
    expect(copyTitle("x".repeat(300)).length).toBe(120);
  });

  it("keeps the thread up to the turn of the first run that is not over", () => {
    const items = chat().items;
    expect(copyEnd(items, () => false)).toBe(4);
    expect(copyEnd(items, (r) => r === "run_2")).toBe(2);
    expect(copyEnd(items, (r) => r === "run_1")).toBe(0);
  });
});

describe("a duplicate for Passing paper", () => {
  it("makes a new chat with the thread up to now and answers the params that open it", async () => {
    const { dup, store, deps } = await setup();
    const a = await dup.duplicate({ params: { conversationId: "conv_src" } });
    const id = (must(a, "a duplicate").params as { conversationId: string }).conversationId;
    expect(a).toEqual({ params: { conversationId: id }, title: "Copy of Trip plan" });
    expect(id).not.toBe("conv_src");
    const copy = await store.getConversation(id);
    expect(copy?.items.map((it) => it.id)).toEqual(["u1", "r1", "u2", "r2"]);
    expect(copy?.forkOf).toMatchObject({ conversationId: "conv_src", title: "Trip plan" });
    // No lasting yes, goal or checkpoint comes along, and no run is going in it.
    expect(copy?.permissionRules).toBeUndefined();
    expect(copy?.goal).toBeUndefined();
    expect(copy?.checkpoints).toBeUndefined();
    expect(copy?.lastStatus).toBeUndefined();
    // The original is left as it was.
    expect((await store.getConversation("conv_src"))?.items).toHaveLength(4);
    expect((await store.getConversation("conv_src"))?.permissionRules).toEqual([RULE]);
    expect(deps.remove).not.toHaveBeenCalled();
    expect(deps.changed).toHaveBeenCalledTimes(1);
  });

  it("the copy's row is forked from the chat it copies, by the Agent's own id, while that chat has a row (Kin `forked`)", async () => {
    const { checkEntryKin } = await import("@mini/types");
    const { dup, store } = await setup();
    // The request names another chat: the copy is still of the chat open here.
    const a = await dup.duplicate({ params: { conversationId: "conv_elsewhere" } });
    const id = (must(a, "a duplicate").params as { conversationId: string }).conversationId;
    const rows = chatEntries(await store.listConversations());
    const copy = must(rows.find((e) => e.id === id), "the copy's row");
    expect(copy.from).toEqual([{ rel: "forked", id: "conv_src" }]);
    expect(checkEntryKin(copy)).toEqual({ ok: true, from: copy.from });
    expect(rows.find((e) => e.id === "conv_src")?.from).toBeUndefined();
    // The original archived or deleted has no row to name, so the link goes.
    const listed = await store.listConversations();
    expect(chatEntries(listed.map((c) => (c.id === "conv_src" ? { ...c, archived: true } : c))).find((e) => e.id === id)?.from).toBeUndefined();
    expect(chatEntries(listed.filter((c) => c.id !== "conv_src")).find((e) => e.id === id)?.from).toBeUndefined();
  });

  it("a Copy refused makes no chat, so no row is forked from anything", async () => {
    const s = await setup(chat({ bot: true }));
    expect(await s.dup.duplicate({ params: null })).toBeNull();
    expect(chatEntries(await s.store.listConversations()).some((e) => e.from)).toBe(false);
  });

  it("leaves a turn that waits on an approval out of the copy, with its tool call", async () => {
    const { dup, store } = await setup(chat({ lastStatus: "waiting" }));
    const a = await dup.duplicate({ params: null });
    const copy = await store.getConversation((must(a, "a duplicate").params as { conversationId: string }).conversationId);
    expect(copy?.items.map((it) => it.id)).toEqual(["u1", "r1"]);
    expect(copy?.history).toEqual([{ role: "user", content: "Plan the trip" }, { role: "assistant", content: "Here is a plan." }]);
    expect(JSON.stringify(copy?.history)).not.toContain("tool_use");
  });

  it("leaves out a run that stopped part way and could be resumed", async () => {
    const { dup, store } = await setup(chat(), { run_2: true });
    const a = await dup.duplicate({ params: null });
    expect((await store.getConversation((must(a, "a duplicate").params as { conversationId: string }).conversationId))?.items.map((it) => it.id)).toEqual(["u1", "r1"]);
  });

  it("makes nothing when there is nothing to copy or the chat runs as someone else", async () => {
    expect(await (await setup(null)).dup.duplicate({ params: null })).toBeNull();
    expect(await (await setup(chat({ items: [], history: [] }))).dup.duplicate({ params: null })).toBeNull();
    const first = await setup(chat(), { run_1: true });
    expect(await first.dup.duplicate({ params: null })).toBeNull();
    expect(first.deps.fork).not.toHaveBeenCalled();
    for (const over of [{ bot: true }, { mailOf: "conv_bot" }, { workOf: "conv_bot" }] as Partial<Conversation>[]) {
      const s = await setup(chat(over));
      expect(await s.dup.duplicate({ params: null })).toBeNull();
      expect(s.deps.fork).not.toHaveBeenCalled();
    }
  });

  it("deletes the copy on discard only while nobody has written in it", async () => {
    const { dup, store, drafts, deps } = await setup();
    const a = await dup.duplicate({ params: null });
    const id = (must(a, "a duplicate").params as { conversationId: string }).conversationId;
    drafts.set(id, "One more thing");
    expect(await dup.discard({ params: a?.params ?? null })).toEqual({ deleted: false, reason: "It has a message waiting in its box, so it stays." });
    drafts.delete(id);
    const copy = must(await store.getConversation(id), "the copy");
    await store.saveConversation({ ...copy, items: [...copy.items, { kind: "user", id: "u3", text: "And the hotel", at: 9 }] });
    expect(await dup.discard({ params: a?.params ?? null })).toEqual({ deleted: false, reason: "Someone wrote in it after it was made, so it stays." });
    await store.saveConversation(copy);
    // A new name is not writing in it.
    await store.saveConversation({ ...copy, title: "Trip plan B" });
    expect(await dup.discard({ params: a?.params ?? null })).toEqual({ deleted: true });
    expect(deps.remove).toHaveBeenCalledWith(id);
    expect(await store.getConversation(id)).toBeUndefined();
    expect(await store.getConversation("conv_src")).toBeDefined();
  });

  it("never deletes a chat it did not make, and only once", async () => {
    const { dup, deps } = await setup();
    expect(await dup.discard({ params: { conversationId: "conv_src" } })).toMatchObject({ deleted: false });
    expect(await dup.discard({ params: null })).toMatchObject({ deleted: false });
    const a = await dup.duplicate({ params: null });
    expect(await dup.discard({ params: a?.params ?? null })).toEqual({ deleted: true });
    expect(await dup.discard({ params: a?.params ?? null })).toMatchObject({ deleted: false });
    expect(deps.remove).toHaveBeenCalledTimes(1);
  });
});
