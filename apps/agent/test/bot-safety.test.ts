import { expect, it } from "vitest";
import { runTurn } from "../src/core/loop";
import { AgentStore } from "../src/core/store";
import { FakePlatform, action, done, opts, text, tool } from "./fake";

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
  const save = p.store.set.bind(p.store);
  p.store.set = async (key, value) => {
    if (key.startsWith("conv:") && JSON.stringify(value).includes('"tool_use"')) throw new Error("disk failed");
    return save(key, value);
  };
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

it("keeps a crashed claim until recovery compares the exact observed owner", async () => {
  const p = new FakePlatform({ script: [[text("ok"), done()]] });
  const other = new FakePlatform({ script: [[text("ok"), done()]] });
  other.store = p.store;
  const store = new AgentStore(p.store);
  await store.saveConversation({ id: "bot", bot: true, title: "Bot", createdAt: 1, updatedAt: 1, history: [], items: [] });
  const crashed = { id: "crashed-owner", at: 1 };
  await p.store.compareExchange("conv-lock:bot", undefined, crashed);
  await expect(runTurn(other, { conversationId: "bot", text: "scheduled", options: opts() })).rejects.toThrow("active or interrupted");
  expect(await store.recoverBotLock("bot", { id: "wrong", at: 1 })).toBe(false);
  expect(await p.store.get("conv-lock:bot")).toEqual(crashed);
  expect(await store.recoverBotLock("bot", crashed)).toBe(true);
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
  p.waitImpl = async () => ({ status: "allowed" });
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
