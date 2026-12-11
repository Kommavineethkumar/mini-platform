// "Start fresh" for a bot: the transcript is filed under the bot's id and the chat opens empty, while everything else the
// bot is (settings, identity, triggers, memory, mail) stays as it was. A filed chat is read-only, counts toward nothing
// the live chat is limited by, can be deleted on its own (with its runs and file copies), and goes when the bot does.
import { describe, expect, it } from "vitest";
import { AgentStore, BOT_PAST_MAX, convSummary, K, MemoryKv, QUEUED_FRESH_MS, RUN_TOMBSTONE } from "../src/core/store";
import type { Conversation, ConvItem, Run } from "../src/core/types";

const user = (id: string, text: string, at = 10): ConvItem => ({ kind: "user", id, text, at });
const ran = (runId: string, at = 20): ConvItem => ({ kind: "run", id: `i_${runId}`, runId, at });
const run = (id: string, conversationId: string, o: Partial<Run> = {}): Run => ({ id, conversationId, startedAt: 1, status: "done", steps: [], ...o }) as unknown as Run;

/** A bot with a setting of every sort a fresh start must leave alone, and one finished turn in its transcript. */
const bot = (id: string, over: Partial<Conversation> = {}): Conversation => ({
  id,
  bot: true,
  title: "Scout",
  titleSet: true,
  createdAt: 1,
  updatedAt: 30,
  items: [user("u1", "What changed overnight?"), ran("r1")],
  history: [{ role: "user", content: "What changed overnight?" }, { role: "assistant", content: "Two things." }],
  lastRunId: "r1",
  lastStatus: "done",
  // A finished run leaves its owner on the record (only a failed save takes it off): every real bot chat carries one.
  executionOwner: { runId: "r1", ownerId: "w", generation: 1 },
  compactions: 2,
  context: { used: 9000, window: 200000 },
  todo: [{ id: "t1", text: "Follow up", done: false }],
  botRole: "Researcher",
  botInstructions: "Be brief.",
  botModel: "mock:mock-agent-1",
  botSkills: ["web"],
  botTriggers: [{ id: "tr1", kind: "schedule", enabled: true }],
  botHandoffs: [{ id: "h1" }],
  botIdentity: { tagline: "Finds things", greeting: "Hello.", starters: ["Brief me"] },
  botHealth: { runs: 4, failures: 0 },
  mailOf: "scout",
  memoryOff: false,
  pinned: true,
  ...over,
}) as unknown as Conversation;

async function seeded(over: Partial<Conversation> = {}) {
  const kv = new MemoryKv();
  let now = 1000;
  const store = new AgentStore(kv, { now: () => now });
  await store.saveConversation(bot("b1", over));
  await store.saveRun(run("r1", "b1"));
  return { kv, store, tick: (ms: number) => (now += ms) };
}

/** The stored chat, which every test here has just written. */
const stored = async (store: AgentStore, id: string): Promise<Conversation> => {
  const c = await store.getConversation(id);
  if (!c) throw new Error(`${id} is not stored`);
  return c;
};

const SETTINGS = ["bot", "title", "botRole", "botInstructions", "botModel", "botSkills", "botTriggers", "botHandoffs", "botIdentity", "botHealth", "mailOf", "pinned", "createdAt"] as const;

describe("starting a bot fresh", () => {
  it("empties the chat and keeps the bot as it was", async () => {
    const { store } = await seeded();
    const before = await stored(store, "b1");
    const r = await store.startBotFresh("b1");
    expect(r.ok).toBe(true);
    const after = await stored(store, "b1");
    expect(after.id).toBe("b1");
    // The emptied chat has no run of its own, so the record says the bot has had a chat before this one.
    expect(before.freshAt).toBeUndefined();
    expect(after.freshAt).toBe(after.updatedAt);
    expect(convSummary(after).freshAt).toBe(after.freshAt);
    expect(after.items).toEqual([]);
    expect(after.history).toEqual([]);
    for (const k of ["lastRunId", "lastStatus", "executionOwner", "compactions", "context", "todo", "checkpoints", "branches", "activeBranchId", "goal", "activePlan"] as const) expect(after[k], k).toBeUndefined();
    for (const k of SETTINGS) expect(after[k], k).toEqual(before[k]);
  });

  it("drops a pending note about restored files, which belonged to the history it empties", async () => {
    const { store } = await seeded({ fileNotes: ["Files were put back."] });
    await store.startBotFresh("b1");
    expect((await stored(store, "b1")).fileNotes).toBeUndefined();
  });

  it("is not held up by a queue entry a closed window left behind", async () => {
    // The queue is a list each window republishes while its run waits; one older than QUEUED_FRESH_MS has no window behind it.
    const { store, kv, tick } = await seeded();
    await kv.set(K.queued, [{ id: "t1", conversationId: "b1", at: 990 }]);
    tick(QUEUED_FRESH_MS);
    expect((await store.startBotFresh("b1")).ok).toBe(true);
  });
  it("keeps what is stored beside the bot: memory, picture, saved versions, mail and the unsent draft", async () => {
    const { store, kv } = await seeded();
    const beside = [K.botMem("b1"), K.botPicture("b1"), K.botHistory("b1"), K.botMail("b1"), K.botState("b1"), K.draft("b1")];
    for (const k of beside) await kv.set(k, { kept: k });
    await store.startBotFresh("b1");
    for (const k of beside) expect(await kv.get(k), k).toEqual({ kept: k });
  });

  it("files the transcript where the bot's past chats list it, newest first, with nothing of it in the chat list", async () => {
    const { store, tick } = await seeded();
    const first = await store.startBotFresh("b1");
    if (!first.ok) throw new Error(first.reason);
    expect(first.past).toMatchObject({ title: "What changed overnight?", messages: 1, runs: 1, filedAt: 1000, startedAt: 10, endedAt: 20 });
    tick(500);
    await store.modifyConversation("b1", (c) => { c.items = [user("u2", "And today?", 40)]; });
    const second = await store.startBotFresh("b1");
    if (!second.ok) throw new Error(second.reason);
    expect((await store.listBotPastChats("b1")).map((p) => p.id)).toEqual([second.past.id, first.past.id]);
    const read = await store.getBotPastChat("b1", first.past.id);
    expect(read?.items).toEqual([user("u1", "What changed overnight?"), ran("r1")]);
    expect((await store.listConversations()).map((c) => c.id)).toEqual(["b1"]);
  });

  it("leaves the filed runs readable and still the bot's", async () => {
    const { store } = await seeded();
    await store.startBotFresh("b1");
    expect((await store.getRun("r1"))?.conversationId).toBe("b1");
    expect((await store.listRuns()).map((r) => r.id)).toEqual(["r1"]);
  });

  it("counts a filed chat toward nothing of the live one: its size, its summary and its file copies", async () => {
    const big = "x".repeat(200_000);
    const { store, kv } = await seeded({
      items: [user("u1", big), ran("r1")],
      checkpoints: [{ id: "cp1", runId: "r1", at: 5, files: [{ app: "dev.mini.editor", action: "dev.mini.editor.file.write", path: "a.txt", at: 5, contentRef: "snap:r1:0:before" }] }],
    } as unknown as Partial<Conversation>);
    await kv.set("snap:r1:0:before", "old text");
    const r = await store.startBotFresh("b1");
    if (!r.ok) throw new Error(r.reason);
    expect(JSON.stringify(await kv.get(K.conv("b1"))).length).toBeLessThan(5000);
    expect(JSON.stringify(await kv.get(K.botPast("b1"))).length).toBeLessThan(1000);
    // The copy a checkpoint kept now belongs to the filed chat: still there, and no longer the live chat's to count.
    expect(await kv.get("snap:r1:0:before")).toBe("old text");
    expect((await store.getBotPastChat("b1", r.past.id))?.checkpoints?.[0]?.id).toBe("cp1");
  });

  it("names the filed chat after its first message, cut short, or by its date when it has none", async () => {
    const { store } = await seeded({ items: [user("u1", `  ${"Long ".repeat(40)}`), ran("r1")] });
    const r = await store.startBotFresh("b1");
    if (!r.ok) throw new Error(r.reason);
    expect(r.past.title.length).toBeLessThanOrEqual(80);
    expect(r.past.title.startsWith("Long Long")).toBe(true);
    const { store: s2 } = await seeded({ items: [ran("r1")] });
    const r2 = await s2.startBotFresh("b1");
    if (!r2.ok) throw new Error(r2.reason);
    expect(r2.past.title).toBe("");
    expect(r2.past.messages).toBe(0);
  });

  describe("refuses, changing nothing", () => {
    const unchanged = async (store: AgentStore, reason: string) => {
      const before = JSON.stringify(await store.getConversation("b1"));
      const r = await store.startBotFresh("b1");
      expect(r).toEqual({ ok: false, reason });
      expect(JSON.stringify(await store.getConversation("b1"))).toBe(before);
      expect(await store.listBotPastChats("b1")).toEqual([]);
    };
    it("a chat that is not a bot", async () => {
      const { store } = await seeded({ bot: undefined } as Partial<Conversation>);
      await unchanged(store, "not_a_bot");
    });
    it("a bot that does not exist", async () => {
      const { store } = await seeded();
      expect(await store.startBotFresh("nope")).toEqual({ ok: false, reason: "not_found" });
    });
    it("an empty chat", async () => {
      const { store } = await seeded({ items: [], history: [] });
      await unchanged(store, "empty");
    });
    it.each(["running", "waiting", "interrupted"] as const)("a run that is %s", async (lastStatus) => {
      const { store } = await seeded({ lastStatus });
      await unchanged(store, "running");
    });
    it("a turn that holds the bot's claim in another window", async () => {
      const { store, kv } = await seeded();
      await kv.set(K.lock("b1"), { id: "other", at: 1 });
      await unchanged(store, "running");
      expect(await kv.get(K.lock("b1"))).toEqual({ id: "other", at: 1 });
    });
    it("messages saved to send", async () => {
      const { store, kv } = await seeded();
      await kv.set(K.outbox("b1"), [{ id: "q1", text: "later" }]);
      await unchanged(store, "unsent");
    });
    it("a message that failed to send and waits for a retry", async () => {
      const { store, kv } = await seeded();
      await kv.set(K.failedSend("b1"), { id: "q1", text: "later" });
      await unchanged(store, "unsent");
    });
    it("work queued for the bot", async () => {
      const { store, kv } = await seeded();
      await kv.set(K.queued, [{ id: "t1", conversationId: "b1", at: 990 }, { id: "t2", conversationId: "other", at: 990 }]);
      await unchanged(store, "queued");
    });
    it("a bot whose deletion has begun", async () => {
      const { store, kv } = await seeded();
      await kv.set(K.outbox("b1"), { deleted: true, id: "d1" });
      await unchanged(store, "deleting");
    });
    it("a bot that already keeps as many past chats as it may", async () => {
      const { store, kv } = await seeded();
      const full = Array.from({ length: BOT_PAST_MAX }, (_, i) => ({ id: `p${i}`, title: "", filedAt: i, startedAt: i, endedAt: i, messages: 0, runs: 0 }));
      await kv.set(K.botPast("b1"), full);
      const before = JSON.stringify(await store.getConversation("b1"));
      expect(await store.startBotFresh("b1")).toEqual({ ok: false, reason: "full" });
      expect(JSON.stringify(await store.getConversation("b1"))).toBe(before);
      expect(await kv.get(K.botPast("b1"))).toEqual(full);
    });
  });

  it("releases the bot's claim, so the next turn can start", async () => {
    const { store, kv } = await seeded();
    await store.startBotFresh("b1");
    expect(await kv.get(K.lock("b1"))).toBeUndefined();
  });

  it("files the same transcript once when the first attempt stopped before the chat was emptied", async () => {
    const { store, kv } = await seeded();
    const set = kv.set.bind(kv);
    const cas = kv.compareExchange.bind(kv);
    // Storage goes away just as the emptied chat is written: the transcript is filed, the chat still holds it.
    kv.set = async (key: string, value: unknown) => { if (key === K.conv("b1")) throw new Error("storage offline"); return set(key, value); };
    kv.compareExchange = async (key: string, a: unknown, b: unknown) => { if (key === K.conv("b1")) throw new Error("storage offline"); return cas(key, a, b); };
    await expect(store.startBotFresh("b1")).rejects.toThrow(/storage offline/);
    kv.set = set;
    kv.compareExchange = cas;
    expect((await store.getConversation("b1"))?.items.length).toBe(2);
    expect(await kv.get(K.lock("b1"))).toBeUndefined();
    const again = await store.startBotFresh("b1");
    expect(again.ok).toBe(true);
    expect(await store.listBotPastChats("b1")).toHaveLength(1);
    expect((await store.getConversation("b1"))?.items).toEqual([]);
  });
});

describe("a bot's past chats", () => {
  async function filed() {
    const s = await seeded({
      items: [user("u1", "First"), ran("r1")],
      checkpoints: [{ id: "cp1", runId: "r1", at: 5, files: [{ app: "dev.mini.editor", action: "dev.mini.editor.file.write", path: "a.txt", at: 5, contentRef: "snap:r1:0:before" }] }],
    } as unknown as Partial<Conversation>);
    await s.kv.set("snap:r1:0:before", "old text");
    await s.store.saveRun(run("r1", "b1", { steps: [{ kind: "tool", subRunId: "sub1", outputRef: "out:r1:s1" }] } as unknown as Partial<Run>));
    await s.store.saveRun(run("sub1", "b1"), false);
    await s.kv.set("out:r1:s1", "spilled output");
    const a = await s.store.startBotFresh("b1");
    if (!a.ok) throw new Error(a.reason);
    // The live chat goes on: a second turn, with a run of its own.
    await s.store.modifyConversation("b1", (c) => { c.items = [user("u2", "Second", 40), ran("r2", 50)]; c.lastRunId = "r2"; c.lastStatus = "done"; });
    await s.store.saveRun(run("r2", "b1"));
    return { ...s, past: a.past };
  }

  it("deletes one past chat with its runs and file copies, and nothing of the live chat", async () => {
    const { store, kv, past } = await filed();
    expect(await store.deleteBotPastChat("b1", past.id)).toBe(true);
    expect(await store.listBotPastChats("b1")).toEqual([]);
    expect(await store.getBotPastChat("b1", past.id)).toBeUndefined();
    expect(await kv.get(K.botPastChat("b1", past.id))).toBeUndefined();
    expect(await kv.get(K.run("r1"))).toEqual(RUN_TOMBSTONE);
    expect(await kv.get(K.run("sub1"))).toEqual(RUN_TOMBSTONE);
    expect(await kv.get("snap:r1:0:before")).toBeUndefined();
    expect(await kv.get("out:r1:s1")).toBeUndefined();
    expect((await store.getRun("r2"))?.id).toBe("r2");
    expect((await store.listRuns()).map((r) => r.id)).toEqual(["r2"]);
    expect((await store.getConversation("b1"))?.items).toHaveLength(2);
  });

  it("answers false for a past chat that is not there, and removes nothing", async () => {
    const { store, past } = await filed();
    expect(await store.deleteBotPastChat("b1", "nope")).toBe(false);
    expect((await store.listBotPastChats("b1")).map((p) => p.id)).toEqual([past.id]);
    expect((await store.getRun("r1"))?.id).toBe("r1");
  });

  it("never removes a run the live chat still lists", async () => {
    const { store, kv, past } = await filed();
    await store.modifyConversation("b1", (c) => { c.items = [...c.items, ran("r1", 60)]; });
    await store.deleteBotPastChat("b1", past.id);
    expect((await store.getRun("r1"))?.id).toBe("r1");
    expect(await kv.get(K.run("sub1"))).not.toEqual(RUN_TOMBSTONE);
  });

  it("stays listed when its deletion stops part way, and deleting again finishes it", async () => {
    const { store, kv, past } = await filed();
    const del = kv.delete.bind(kv);
    kv.delete = async (key: string) => { if (key === K.botPastChat("b1", past.id)) throw new Error("storage offline"); return del(key); };
    await expect(store.deleteBotPastChat("b1", past.id)).rejects.toThrow(/storage offline/);
    expect((await store.listBotPastChats("b1")).map((p) => p.id)).toEqual([past.id]);
    kv.delete = del;
    expect(await store.deleteBotPastChat("b1", past.id)).toBe(true);
    expect(await store.listBotPastChats("b1")).toEqual([]);
  });

  it("go with the bot: every filed chat, its runs and its file copies", async () => {
    const { store, kv, past } = await filed();
    const second = await store.startBotFresh("b1");
    if (!second.ok) throw new Error(second.reason);
    await store.deleteConversation("b1");
    expect(await store.getConversation("b1")).toBeUndefined();
    for (const k of [K.botPast("b1"), K.botPastChat("b1", past.id), K.botPastChat("b1", second.past.id), "snap:r1:0:before", "out:r1:s1"]) expect(await kv.get(k), k).toBeUndefined();
    for (const rid of ["r1", "sub1", "r2"]) expect(await kv.get(K.run(rid)), rid).toEqual(RUN_TOMBSTONE);
    expect(await store.listRuns()).toEqual([]);
    const left = [...kv.data.keys()].filter((k) => k.includes("bot-past"));
    expect(left).toEqual([]);
  });

  it("go with the bot even when only the filed chat still names their runs", async () => {
    const { store, kv } = await filed();
    // As for runs an older version saved, or ones the run list has dropped: neither the list nor the registry has them.
    await kv.set(K.runIndex, ((await kv.get<{ id: string }[]>(K.runIndex)) ?? []).filter((r) => r.id === "r2"));
    for (const k of [...kv.data.keys()]) if (k.startsWith("conv-runs:")) await kv.set(k, ["r2"]);
    await store.deleteConversation("b1");
    expect(await kv.get(K.run("r1"))).toEqual(RUN_TOMBSTONE);
    expect(await kv.get(K.run("sub1"))).toEqual(RUN_TOMBSTONE);
  });
});
