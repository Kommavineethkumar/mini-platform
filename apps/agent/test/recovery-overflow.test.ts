import { expect, it } from "vitest";
import { discardInterruptedRun, findInterruptedRuns, OWNER_TIMEOUT_MS } from "../src/core/resume";
import { AgentStore, K, MemoryKv, runSummary } from "../src/core/store";
import type { Conversation, ConversationSummary, Run } from "../src/core/types";

const tokens = { inputTokens: 1, outputTokens: 1 };
const waiting = {
  id: "approval", conversationId: "old", title: "Old chat", prompt: "Work", status: "waiting",
  startedAt: 1, mode: "ask", research: false, maxSteps: 10, origin: "ui",
  steps: [], grantsUsed: [], sources: [], tokens, segments: [],
  resume: { runId: "approval", conversationId: "old", ownerId: "original", generation: 1,
    heartbeatAt: 1000, historyLength: 0, stepIndex: 0, segmentIndex: 0, tokens },
} satisfies Run;
const old: Conversation = {
  id: waiting.conversationId, title: waiting.title, createdAt: 1, updatedAt: 2,
  items: [{ kind: "run", id: "answer", runId: waiting.id, at: 2 }], history: [],
  lastRunId: waiting.id, lastStatus: waiting.status,
  executionOwner: { runId: waiting.id, ownerId: "original", generation: 1 },
};
const fresh: Conversation = { id: "latest", title: "Latest", createdAt: 502, updatedAt: 502, items: [], history: [] };
const timeout = waiting.resume.heartbeatAt + OWNER_TIMEOUT_MS;

// Seed both recent lists just before rollover, as an older installation would have stored them.
async function atCapacity(legacyDroppedChat = false) {
  const kv = new MemoryKv({ sortKeys: true });
  const store = new AgentStore(kv);
  await store.saveConversation(old);
  await store.saveRun(waiting);
  const chats = Array.from({ length: 499 }, (_, i) => ({ id: `chat-${i}`, updatedAt: 501 - i, title: "Newer" }));
  await kv.set(K.convIndex, legacyDroppedChat
    ? [{ id: fresh.id, title: fresh.title, updatedAt: fresh.updatedAt }, ...chats]
    : [...chats, ...await store.listConversations()]);
  await kv.set(K.runIndex, [...chats.map(c => runSummary({
    ...waiting, id: `run-${c.id}`, conversationId: c.id, status: "done", startedAt: c.updatedAt, resume: undefined,
  })), runSummary(waiting)]);
  await store.saveRun({ ...waiting, id: "new", conversationId: fresh.id, status: "done", startedAt: fresh.createdAt, resume: undefined });
  return { kv, store };
}

it("recovers a waiting checkpoint after both recent lists roll over and respects the owner's heartbeat", async () => {
  const { kv, store } = await atCapacity();
  await store.saveConversation(fresh);
  const recent = await kv.get<ConversationSummary[]>(K.convIndex);
  expect(recent).toHaveLength(500);
  expect(recent?.some(c => c.id === old.id)).toBe(false);
  expect(await store.listRuns()).toHaveLength(500);
  expect((await store.listRuns()).some(r => r.id === waiting.id)).toBe(false);

  const reopened = new AgentStore(kv);
  expect((await reopened.listConversations()).filter(c => c.id === old.id)).toHaveLength(1);
  expect(await findInterruptedRuns(reopened, timeout)).toEqual([]);
  const found = await findInterruptedRuns(reopened, timeout + 1);
  expect(found.map(r => [r.id, r.status, r.resume?.generation])).toEqual([[waiting.id, "interrupted", 2]]);
  expect(await findInterruptedRuns(new AgentStore(kv), timeout + 2)).toEqual([]);
  await discardInterruptedRun(reopened, waiting.id);
  expect((await reopened.listConversations()).filter(c => c.id === old.id)).toHaveLength(1);
  expect(await kv.get(K.recoveryChats)).toEqual([]);
});

it("leaves the old route and a repair mark if the recovery index write fails", async () => {
  const { kv, store } = await atCapacity();
  const cas = kv.compareExchange.bind(kv);
  kv.compareExchange = async (key, expected, value) => {
    if (key === K.recoveryChats) throw new Error("Storage full");
    return cas(key, expected, value);
  };
  await store.saveConversation(fresh);
  expect((await kv.get<ConversationSummary[]>(K.convIndex))?.some(c => c.id === old.id)).toBe(true);
  expect(await kv.get(K.convIndexPending)).toHaveLength(1);

  kv.compareExchange = cas;
  const reopened = new AgentStore(kv);
  expect((await reopened.listConversations()).filter(c => c.id === fresh.id || c.id === old.id)).toHaveLength(2);
  expect(await kv.get(K.convIndexPending)).toEqual([]);
  expect((await findInterruptedRuns(reopened, timeout + 1)).map(r => r.id)).toEqual([waiting.id]);
});

it("preserves the last run index route when an earlier version already dropped the chat", async () => {
  const { kv } = await atCapacity(true);
  const reopened = new AgentStore(kv);
  expect((await reopened.listRuns()).some(r => r.id === waiting.id)).toBe(false);
  expect((await findInterruptedRuns(reopened, timeout + 1)).map(r => r.id)).toEqual([waiting.id]);
});

it("keeps an older incoming chat discoverable only until its deletion", async () => {
  const { kv, store } = await atCapacity(true);
  await kv.delete(K.recoveryChats); // Simulate restoring an old chat outside both lists.
  await store.saveConversation(old);
  expect(await kv.get(K.recoveryChats)).toEqual([{ id: old.id, runId: waiting.id }]);
  await store.deleteConversation(old.id);
  const reopened = new AgentStore(kv);
  expect(await kv.get(K.recoveryChats)).toEqual([]);
  expect((await reopened.listConversations()).some(c => c.id === old.id)).toBe(false);
  expect(await findInterruptedRuns(reopened, timeout + 1)).toEqual([]);
});

it("keeps a pending deletion visible for retry without recovering its checkpoint", async () => {
  const { kv, store } = await atCapacity(true);
  const cas = kv.compareExchange.bind(kv);
  kv.compareExchange = async (key, expected, value) => {
    if (key === K.run(waiting.id)) throw new Error("Could not remove run");
    return cas(key, expected, value);
  };
  await expect(store.deleteConversation(old.id)).rejects.toThrow("Could not remove run");
  kv.compareExchange = cas;
  const reopened = new AgentStore(kv);
  expect((await reopened.listConversations()).some(c => c.id === old.id)).toBe(true);
  expect(await findInterruptedRuns(reopened, timeout + 1)).toEqual([]);
  expect((await reopened.getRun(waiting.id))?.status).toBe("waiting");
  await reopened.deleteConversation(old.id);
  expect((await reopened.listConversations()).some(c => c.id === old.id)).toBe(false);
});

it.each(["read", "repair"] as const)("recovers the next chat when an interrupted chat's metadata %s fails", async (failure) => {
  const kv = new MemoryKv();
  const store = new AgentStore(kv);
  const run = {
    ...waiting, id: "other-approval", conversationId: "other", startedAt: 3, status: "interrupted",
    resume: { ...waiting.resume, runId: "other-approval", conversationId: "other", generation: 2 },
  } satisfies Run;
  const chat: Conversation = {
    ...old, id: run.conversationId, updatedAt: 3, lastRunId: run.id,
    items: [{ kind: "run", id: "other-answer", runId: run.id, at: 3 }],
    executionOwner: { runId: run.id, ownerId: "original", generation: 1 },
  };
  await store.saveConversation(old);
  await store.saveRun(waiting);
  await store.saveConversation(chat);
  await store.saveRun(run);
  expect((await store.listRuns()).map(r => r.id)).toEqual([run.id, waiting.id]);
  const get = kv.get.bind(kv);
  const cas = kv.compareExchange.bind(kv);
  let failing = true;
  let failures = 0;
  kv.get = async (key) => {
    if (failing && failure === "read" && key === K.conv(chat.id)) {
      failures++;
      throw new Error("This chat cannot be read yet");
    }
    return get(key);
  };
  kv.compareExchange = async (key, expected, replacement) => {
    if (failing && failure === "repair" && key === K.conv(chat.id)) {
      failures++;
      throw new Error("This chat cannot be updated yet");
    }
    return cas(key, expected, replacement);
  };

  const reopened = new AgentStore(kv);
  expect(await findInterruptedRuns(reopened, timeout + 1)).toMatchObject([
    { id: waiting.id, status: "interrupted", resume: { generation: 2 } },
  ]);
  expect(failures).toBeGreaterThan(0);
  expect(await reopened.getRun(run.id)).toEqual(run);
  expect((await reopened.getConversation(old.id))?.lastStatus).toBe("interrupted");
  failing = false;
  expect((await reopened.getConversation(chat.id))?.lastStatus).toBe("waiting");
  expect((await findInterruptedRuns(reopened, timeout + 2)).map(r => r.id)).toEqual([run.id]);
  expect((await reopened.getConversation(chat.id))?.lastStatus).toBe("interrupted");
  expect(await findInterruptedRuns(reopened, timeout + 3)).toEqual([]);
});
