// Mini's host stores JSON with its object keys sorted (serde_json without preserve_order). A comparison that depends on
// key order passes against an order-keeping test store and fails against the real host: these runs use a sorted store.
import { describe, expect, it } from "vitest";
import { runTurn } from "../src/core/loop";
import { MemoryKv } from "../src/core/store";
import { FakePlatform, action, done, opts, text, tool } from "./fake";

const hostLike = (p: FakePlatform) => { p.store = new MemoryKv({ sortKeys: true }); return p; };

describe("against host-like (key-sorted) storage", () => {
  it("a plain turn with an execution checkpoint saves and finishes", async () => {
    const p = hostLike(new FakePlatform({ script: [[text("hello"), done()]] }));
    const r = await runTurn(p, { text: "hi", options: opts() });
    expect(r.run.status).toBe("done");
    expect(r.run.error).toBeUndefined();
  });
  it("a tool turn and a follow-up turn in the same chat both finish", async () => {
    const p = hostLike(new FakePlatform({ actions: [action("files.read.v1")], script: [[tool("a", "files__read__v1", { path: "a" }), done("tool_use")], [text("read it"), done()], [text("again"), done()]] }));
    const first = await runTurn(p, { text: "read a", options: opts() });
    expect(first.run.status).toBe("done");
    const second = await runTurn(p, { text: "and again", conversationId: first.conversation.id, options: opts() });
    expect(second.run.status).toBe("done");
  });
  it("a goal run auto-continues and records its usage", async () => {
    const p = hostLike(new FakePlatform({ script: [[text("first"), done()], [text("second"), done()]] }));
    const { AgentStore } = await import("../src/core/store");
    const { createGoal } = await import("../src/core/goal");
    const g = createGoal({ objective: "Ship", now: 1, newId: (x) => `${x}_1` });
    if ("error" in g) throw new Error(g.error);
    await new AgentStore(p.store).saveConversation({ id: "c", title: "Goal", createdAt: 1, updatedAt: 1, items: [], history: [], goal: { ...g.goal, limits: { maxContinuations: 1 } }, goalRevision: "r" });
    const r = await runTurn(p, { text: "go", conversationId: "c", options: opts() });
    expect(r.run.error).toBeUndefined();
    expect(r.conversation.goal?.usage.continuations).toBe(1);
  });
});
