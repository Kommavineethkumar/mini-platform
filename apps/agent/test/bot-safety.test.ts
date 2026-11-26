import { expect, it } from "vitest";
import { runTurn } from "../src/core/loop";
import { AgentStore, METADATA_CLAIM_WAIT_MS } from "../src/core/store";
import { FakePlatform, action, done, opts, text, tool } from "./fake";
import type { BotHealth, Conversation, Run } from "../src/core/types";

it("serializes UI and worker turns and releases only the winning claim", async () => {
  const p = new FakePlatform({ script: [[text("ok"), done()]] });
  const store = new AgentStore(p.store);
  const worker = new FakePlatform();
  worker.store = p.store;
  await store.saveConversation({ id: "bot", bot: true, title: "Bot", createdAt: 1, updatedAt: 1, history: [], items: [] });
  let release!: () => void;
  const gate = new Promise<void>((resolve) => { release = resolve; });
  p.gate = () => gate;
  const first = runTurn(p, { conversationId: "bot", text: "hello", options: opts() });
  while (!p.requests.length) await new Promise((resolve) => setTimeout(resolve, 0));
  await expect(runTurn(worker, { conversationId: "bot", text: "scheduled", options: { ...opts(), origin: "worker" } })).rejects.toMatchObject({ code: "conflict" });
  const claim = await p.store.get<{ id: string }>("conv-lock:bot");
  expect(claim).toBeTruthy();
  release();
  const result = await first;
  expect(result.run.status).toBe("done");
  expect(result.run.id).toBe(claim!.id);
  expect(await p.store.get("conv-lock:bot")).toBeUndefined();
});

it("holds claim after an uncertain invoke exception", async () => {
  const p = new FakePlatform({ actions: [action("notes.delete.v1", "destructive")], script: [[tool("x", "notes__delete__v1", {}), done("tool_use")], [text("failed"), done()]] });
  await new AgentStore(p.store).saveConversation({ id: "bot", bot: true, title: "Bot", createdAt: 1, updatedAt: 1, history: [], items: [] });
  p.invokeImpl = async () => { throw new Error("connection lost"); };
  await runTurn(p, { conversationId: "bot", text: "delete", options: { ...opts(), mode: "full" } });
  expect(await p.store.get("conv-lock:bot")).toBeTruthy();
  await expect(runTurn(p, { conversationId: "bot", text: "retry", options: opts() })).rejects.toThrow("active or interrupted");
});

it("does not invoke a tool if saving its intent fails", async () => {
  const p = new FakePlatform({ actions: [action("notes.read.v1")], script: [[tool("x", "notes__read__v1", {}), done("tool_use")]] });
  // Chat records are written with compare-and-swap (a definitive refusal: the readback shows the write did not land).
  const swap = p.store.compareExchange.bind(p.store);
  p.store.compareExchange = async (key, expected, value) => {
    if (key.startsWith("conv:") && JSON.stringify(value ?? null).includes('"tool_use"')) throw new Error("disk failed");
    return swap(key, expected, value);
  };
  await expect(runTurn(p, { text: "read", options: opts() })).rejects.toThrow("disk failed");
  expect(p.invocations).toHaveLength(0);
});

it("persists tool intent before side effects are invoked", async () => {
  const p = new FakePlatform({ actions: [action("notes.read.v1")], script: [[tool("x", "notes__read__v1", {}), done("tool_use")], [text("done"), done()]] });
  p.invokeImpl = async () => {
    const list = await new AgentStore(p.store).listConversations();
    const conversation = await new AgentStore(p.store).getConversation(list[0].id);
    expect(JSON.stringify(conversation?.history)).toContain('"tool_use"');
    return { status: "ok", output: {} };
  };
  await runTurn(p, { text: "read", options: opts() });
  expect(p.invocations).toHaveLength(1);
});

it("keeps a crashed claim until a person attests its holder stopped, comparing the exact observed owner", async () => {
  const p = new FakePlatform({ script: [[text("ok"), done()]] });
  const other = new FakePlatform({ script: [[text("ok"), done()]] });
  other.store = p.store;
  const store = new AgentStore(p.store);
  await store.saveConversation({ id: "bot", bot: true, title: "Bot", createdAt: 1, updatedAt: 1, history: [], items: [] });
  const crashed = { id: "crashed-owner", at: 1 };
  await p.store.compareExchange("conv-lock:bot", undefined, crashed);
  await expect(runTurn(other, { conversationId: "bot", text: "scheduled", options: opts() })).rejects.toThrow("active or interrupted");
  expect(await store.recoverBotLock("bot", { id: "wrong", at: 1 }, { holderStopped: true })).toBe(false);
  // Its holder never sealed it: without the person's word that it stopped, nothing proves it is not mid-write.
  await expect(store.recoverBotLock("bot", crashed)).rejects.toMatchObject({ code: "conflict", detail: { reason: "holder_unconfirmed" } });
  expect(await p.store.get("conv-lock:bot")).toEqual(crashed);
  expect(await store.recoverBotLock("bot", crashed, { holderStopped: true })).toBe(true);
  expect((await runTurn(other, { conversationId: "bot", text: "now", options: opts() })).run.status).toBe("done");
});

it("sends saved bot role and instructions to the worker model", async () => {
  const p = new FakePlatform({ script: [[text("ok"), done()]] });
  await new AgentStore(p.store).saveConversation({ id: "bot", bot: true, botRole: "Researcher", botInstructions: "Summarize briefly", title: "Bot", createdAt: 1, updatedAt: 1, history: [], items: [] });
  await runTurn(p, { conversationId: "bot", text: "scheduled", options: { ...opts(), origin: "worker", mode: "read" } });
  expect(p.requests[0].system).toContain("Researcher");
  expect(p.requests[0].system).toContain("Summarize briefly");
});

it("refuses edits while a different context owns the bot claim", async () => {
  const p = new FakePlatform();
  const a = new AgentStore(p.store), b = new AgentStore(p.store);
  await a.saveConversation({ id: "bot", bot: true, title: "Bot", createdAt: 1, updatedAt: 1, history: [], items: [] });
  let release!: () => void;
  const gate = new Promise<void>((resolve) => { release = resolve; });
  let entered!: () => void;
  const started = new Promise<void>((resolve) => { entered = resolve; });
  const first = a.withBotLock("bot", async () => { entered(); await gate; });
  await started;
  await expect(b.withBotLock("bot", () => b.updateConversation("bot", { title: "changed" }))).rejects.toThrow("active or interrupted");
  release(); await first;
  expect((await b.getConversation("bot"))?.title).toBe("Bot");
});

it("releases after a denied action, without retrying it", async () => {
  const p = new FakePlatform({ actions: [action("notes.delete.v1", "destructive")], script: [[tool("x", "notes__delete__v1", {}), done("tool_use")], [text("denied"), done()]] });
  await new AgentStore(p.store).saveConversation({ id: "bot", bot: true, title: "Bot", createdAt: 1, updatedAt: 1, history: [], items: [] });
  p.invokeImpl = async () => ({ status: "denied", invocation: "i", error: { code: "request_denied", message: "No" } });
  const out = await runTurn(p, { conversationId: "bot", text: "delete", options: { ...opts(), mode: "full" } });
  expect(out.run.status).toBe("done");
  expect(p.invocations).toHaveLength(1);
  expect(await p.store.get("conv-lock:bot")).toBeUndefined();
});

it("failed claim storage never calls the model or changes the chat", async () => {
  const p = new FakePlatform();
  const store = new AgentStore(p.store);
  await store.saveConversation({ id: "bot", bot: true, title: "Bot", createdAt: 1, updatedAt: 1, history: [], items: [] });
  const before = await store.getConversation("bot");
  p.store.compareExchange = async () => { throw new Error("disk failure"); };
  await expect(runTurn(p, { conversationId: "bot", text: "hello", options: opts() })).rejects.toThrow("disk failure");
  expect(await store.getConversation("bot")).toEqual(before);
  expect(p.requests).toHaveLength(0);
});

it("executes once after the host returns pending before dispatch and approval arrives", async () => {
  const p = new FakePlatform({ actions: [action("notes.delete.v1", "destructive")], script: [[tool("x", "notes__delete__v1", {}), done("tool_use")], [text("done"), done()]] });
  await new AgentStore(p.store).saveConversation({ id: "bot", bot: true, title: "Bot", createdAt: 1, updatedAt: 1, history: [], items: [] });
  let executions = 0;
  p.invokeImpl = async (_a, _i, n) => n === 1 ? { status: "pending", invocation: "i", request: "r", expiresAt: 5000 } : (executions++, { status: "ok", output: {} });
  // Mini's host only records the approval: the action runs on the run's next invoke.
  p.waitImpl = async () => ({ status: "allowed", execution: "not_run" });
  const out = await runTurn(p, { conversationId: "bot", text: "delete", options: { ...opts(), mode: "full" } });
  expect(out.run.status).toBe("done");
  expect(executions).toBe(1);
  expect(await p.store.get("conv-lock:bot")).toBeUndefined();
});

it("releases a failed metadata-only edit but keeps a failed general operation locked", async () => {
  const p = new FakePlatform();
  const store = new AgentStore(p.store);
  await store.saveConversation({ id: "bot", bot: true, title: "Bot", createdAt: 1, updatedAt: 1, history: [], items: [] });
  await expect(store.withBotLock("bot", async () => { throw new Error("edit failed"); }, true)).rejects.toThrow("edit failed");
  expect(await p.store.get("conv-lock:bot")).toBeUndefined();
  await expect(store.withBotLock("bot", async () => { throw new Error("delete failed"); })).rejects.toThrow("delete failed");
  expect(await p.store.get("conv-lock:bot")).toBeTruthy();
});

// ---------------------------------------------------------------- circuit under the claim, fail-closed recovery

const botChat = (patch: Partial<Conversation> = {}): Conversation => ({ id: "bot", bot: true, title: "Bot", createdAt: 1, updatedAt: 1, history: [], items: [], ...patch });
const endedRun = (patch: Partial<Run>): Run => ({ id: "run_x", conversationId: "bot", title: "t", prompt: "p", status: "error", error: "provider down", startedAt: 1, endedAt: 2, mode: "ask", steps: [], segments: [], tokens: { inputTokens: 0, outputTokens: 0 }, grantsUsed: [], sources: [], origin: "worker", ...patch } as Run);
const OPEN: BotHealth = { consecutiveFailures: 3, circuitOpen: true, totalRuns: 3, successRuns: 0, failedRuns: 3 };

it("refuses an automatic run under the claim when a failure opened the circuit after the caller's check", async () => {
  const p = new FakePlatform({ script: [[text("ok"), done()]] });
  const store = new AgentStore(p.store);
  // The caller (a trigger) read a closed circuit before taking the claim; a failing run opened it meanwhile.
  await store.saveConversation(botChat({ botHealth: OPEN }));
  await expect(runTurn(p, { conversationId: "bot", text: "scheduled", options: { ...opts(), origin: "worker", triggerSource: "heartbeat" } })).rejects.toMatchObject({ code: "conflict", detail: { reason: "circuit_open" } });
  expect(p.requests).toHaveLength(0);
  expect(await p.store.get("conv-lock:bot")).toBeUndefined();
  // An operator's retry, a person's message and a dry run still go through.
  expect((await runTurn(p, { conversationId: "bot", text: "retry", options: { ...opts(), origin: "worker", triggerSource: "deadletter:d1", circuitBypass: true } })).run.status).toBe("done");
  expect(await p.store.get("conv-lock:bot")).toBeUndefined();
});

it("lets a person's message through an open circuit", async () => {
  const p = new FakePlatform({ script: [[text("ok"), done()]] });
  await new AgentStore(p.store).saveConversation(botChat({ botHealth: OPEN }));
  expect((await runTurn(p, { conversationId: "bot", text: "hi", options: opts() })).run.status).toBe("done");
});

it("refuses an unsealed run claim whatever its run record and chat show, and leaves the claim as it was", async () => {
  const p = new FakePlatform();
  const store = new AgentStore(p.store);
  await store.saveConversation(botChat());
  const claim = { id: "run_live", at: 1 };
  await p.store.compareExchange("conv-lock:bot", undefined, claim);
  // No run record at all: the runner may be alive before its first save.
  await expect(store.recoverBotLock("bot", claim)).rejects.toMatchObject({ code: "conflict", detail: { reason: "holder_unconfirmed", runId: "run_live" } });
  for (const status of ["running", "waiting"] as const) {
    await store.saveRun(endedRun({ id: "run_live", status, endedAt: undefined }));
    await expect(store.recoverBotLock("bot", claim)).rejects.toMatchObject({ detail: { reason: "holder_unconfirmed" } });
  }
  // Even an ended record and the chat's final save do not prove it: memory writes, the worker's count and its handoffs
  // still follow them in the holder.
  await store.saveRun(endedRun({ id: "run_live" }));
  await store.modifyConversation("bot", (c) => { c.lastRunId = "run_live"; c.lastStatus = "error"; });
  await expect(store.recoverBotLock("bot", claim)).rejects.toMatchObject({ detail: { reason: "holder_unconfirmed" } });
  expect(await p.store.get("conv-lock:bot")).toEqual(claim);
  expect((await store.getConversation("bot"))!.botHealth).toBeUndefined();
});

it("an attested release of a run that never recorded an end counts nothing: how it ended is unknown", async () => {
  const p = new FakePlatform();
  const store = new AgentStore(p.store);
  await store.saveConversation(botChat());
  await store.saveRun(endedRun({ id: "run_live", status: "running", endedAt: undefined }));
  const claim = { id: "run_live", at: 1 };
  await p.store.compareExchange("conv-lock:bot", undefined, claim);
  expect(await store.recoverBotLock("bot", claim, { holderStopped: true })).toBe(true);
  expect((await store.getConversation("bot"))!.botHealth).toBeUndefined();
});

it("recovery of a claim sealed after a failed health write counts the failure exactly once", async () => {
  const p = new FakePlatform();
  const store = new AgentStore(p.store);
  await store.saveConversation(botChat({ botCircuitThreshold: 1, lastRunId: "run_crashed", lastStatus: "error" }));
  const run = endedRun({ id: "run_crashed" });
  await store.saveRun(run);
  const claim = { id: run.id, at: 1, sealed: { at: 2, reason: "accounting_failed" } };
  await p.store.compareExchange("conv-lock:bot", undefined, claim);
  expect(await store.recoverBotLock("bot", claim)).toBe(true);
  expect(await p.store.get("conv-lock:bot")).toBeUndefined();
  expect((await store.getConversation("bot"))!.botHealth).toMatchObject({ failedRuns: 1, consecutiveFailures: 1, circuitOpen: true, countedRunIds: ["run_crashed"] });
  // The same observed claim again: it is gone, nothing more is counted.
  expect(await store.recoverBotLock("bot", claim)).toBe(false);
  expect((await store.getConversation("bot"))!.botHealth).toMatchObject({ failedRuns: 1, totalRuns: 1 });
});

it("recovery after a failed run whose health was already counted (its write landed unconfirmed) does not count it again", async () => {
  const p = new FakePlatform();
  const store = new AgentStore(p.store);
  const counted: BotHealth = { consecutiveFailures: 1, totalRuns: 1, successRuns: 0, failedRuns: 1, countedRunIds: ["run_failed"] };
  await store.saveConversation(botChat({ botHealth: counted, lastRunId: "run_failed", lastStatus: "error" }));
  const run = endedRun({ id: "run_failed" });
  await store.saveRun(run);
  const claim = { id: run.id, at: 1, sealed: { at: 2, reason: "accounting_failed" } };
  await p.store.compareExchange("conv-lock:bot", undefined, claim);
  expect(await store.recoverBotLock("bot", claim)).toBe(true);
  expect((await store.getConversation("bot"))!.botHealth).toEqual(counted);
});

it("recovery counts only automatic runs", async () => {
  const p = new FakePlatform();
  const store = new AgentStore(p.store);
  await store.saveConversation(botChat({ lastRunId: "run_ui", lastStatus: "error" }));
  await store.saveRun(endedRun({ id: "run_ui", origin: "ui" }));
  const claim = { id: "run_ui", at: 1, sealed: { at: 2, reason: "run_unfinished" } };
  await p.store.compareExchange("conv-lock:bot", undefined, claim);
  expect(await store.recoverBotLock("bot", claim)).toBe(true);
  expect((await store.getConversation("bot"))!.botHealth).toBeUndefined();
});

it("two recoveries racing on one sealed claim count the run once and release once, and no run starts while they count", async () => {
  const p = new FakePlatform();
  const other = new FakePlatform({ script: [[text("ok"), done()]] });
  other.store = p.store;
  const first = new AgentStore(p.store);
  const second = new AgentStore(p.store);
  await seedEndedWorkerRun(first);
  const claim = { id: "run_w", at: 1, sealed: { at: 2, reason: "accounting_failed" } };
  await p.store.compareExchange("conv-lock:bot", undefined, claim);
  const cas = p.store.compareExchange.bind(p.store);
  let raced = false;
  let secondResult: boolean | undefined;
  p.store.compareExchange = async (key, expected, replacement) => {
    // The first recovery is about to write its count: a new run is refused, and a second recovery runs to the end.
    if (key === "conv:bot" && !raced) {
      raced = true;
      await expect(runTurn(other, { conversationId: "bot", text: "now", options: opts() })).rejects.toMatchObject({ code: "conflict" });
      secondResult = await second.recoverBotLock("bot", claim);
    }
    return cas(key, expected, replacement);
  };
  const firstResult = await first.recoverBotLock("bot", claim);
  expect([firstResult, secondResult].sort()).toEqual([false, true]);
  expect((await first.getConversation("bot"))!.botHealth).toMatchObject({ totalRuns: 1, failedRuns: 1, countedRunIds: ["run_w"] });
  expect(await p.store.get("conv-lock:bot")).toBeUndefined();
});

async function seedEndedWorkerRun(store: AgentStore) {
  await store.saveConversation(botChat({ lastRunId: "run_w", lastStatus: "error" }));
  await store.saveRun(endedRun({ id: "run_w" }));
}

it("a stale view releasing a claim after its run ended and a new run started cannot release the new run", async () => {
  const p = new FakePlatform();
  const store = new AgentStore(p.store);
  await store.saveConversation(botChat());
  await store.saveRun(endedRun({ id: "run_old" }));
  await store.saveRun(endedRun({ id: "run_new", status: "running", endedAt: undefined }));
  const fresh = { id: "run_new", at: 9 };
  await p.store.compareExchange("conv-lock:bot", undefined, fresh);
  expect(await store.recoverBotLock("bot", { id: "run_old", at: 1 })).toBe(false);
  expect(await p.store.get("conv-lock:bot")).toEqual(fresh);
});

// A short record edit (a page marking a chat seen) holds the claim for moments. A turn that arrives then waits for it.
async function holdMetadataEdit(store: AgentStore): Promise<{ release: () => void; edit: Promise<unknown> }> {
  let release!: () => void;
  const gate = new Promise<void>((resolve) => { release = resolve; });
  let entered!: () => void;
  const started = new Promise<void>((resolve) => { entered = resolve; });
  const edit = store.withBotLock("bot", async () => { entered(); await gate; }, true);
  await started;
  return { release, edit };
}

it("waits for a metadata claim to clear, then runs the turn", async () => {
  const p = new FakePlatform({ script: [[text("ok"), done()]] });
  const store = new AgentStore(p.store);
  await store.saveConversation(botChat());
  const held = await holdMetadataEdit(store);
  expect(await p.store.get("conv-lock:bot")).toMatchObject({ kind: "metadata" });
  const turn = runTurn(p, { conversationId: "bot", text: "scheduled", options: { ...opts(), origin: "worker" } });
  setTimeout(held.release, 150);
  const result = await turn;
  await held.edit;
  expect(result.run.status).toBe("done");
  expect(await p.store.get("conv-lock:bot")).toBeUndefined();
});

it("refuses at once while a run holds the claim, without waiting", async () => {
  const p = new FakePlatform({ script: [[text("ok"), done()]] });
  const store = new AgentStore(p.store);
  await store.saveConversation(botChat());
  await p.store.compareExchange("conv-lock:bot", undefined, { id: "run_active", at: Date.now() });
  const began = Date.now();
  await expect(runTurn(p, { conversationId: "bot", text: "scheduled", options: { ...opts(), origin: "worker" } })).rejects.toMatchObject({
    code: "conflict", message: "This bot has an active or interrupted run. Check it before recovery.", detail: { reason: "chat_busy" },
  });
  expect(Date.now() - began).toBeLessThan(METADATA_CLAIM_WAIT_MS / 2);
});

it("refuses a sealed claim whose edit failed part way, without waiting", async () => {
  const p = new FakePlatform({ script: [[text("ok"), done()]] });
  const store = new AgentStore(p.store);
  await store.saveConversation(botChat());
  await p.store.compareExchange("conv-lock:bot", undefined, { id: "edit", at: 1, kind: "metadata", sealed: { at: 2, reason: "change_failed" } });
  const began = Date.now();
  await expect(runTurn(p, { conversationId: "bot", text: "scheduled", options: opts() })).rejects.toMatchObject({ code: "conflict" });
  expect(Date.now() - began).toBeLessThan(METADATA_CLAIM_WAIT_MS / 2);
});

it("ends in the usual refusal when a metadata claim never clears", async () => {
  const p = new FakePlatform({ script: [[text("ok"), done()]] });
  const store = new AgentStore(p.store);
  await store.saveConversation(botChat());
  const held = await holdMetadataEdit(store);
  const began = Date.now();
  await expect(runTurn(p, { conversationId: "bot", text: "scheduled", options: { ...opts(), origin: "worker" } })).rejects.toMatchObject({
    code: "conflict", message: "This bot has an active or interrupted run. Check it before recovery.", detail: { reason: "chat_busy" },
  });
  expect(Date.now() - began).toBeGreaterThanOrEqual(METADATA_CLAIM_WAIT_MS - 100);
  held.release();
  await held.edit;
}, 10_000);
