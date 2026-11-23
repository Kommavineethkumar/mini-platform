// The system prompt and the stored history stay identical across a run's turns; what changes per turn (goal state,
// a correction) travels in `tail`, after the history, and is never written into the history.
import { describe, expect, it } from "vitest";
import { createGoal } from "../src/core/goal";
import { runTurn } from "../src/core/loop";
import { AgentStore } from "../src/core/store";
import type { Conversation } from "../src/core/types";
import { FakePlatform, action, done, opts, text, tool } from "./fake";

describe("per-turn text stays out of the system prompt", () => {
  it("keeps system byte-identical while the goal changes, and keeps the tail out of the history", async () => {
    const made = createGoal({ objective: "Ship it", now: 100, newId: (x: string) => `${x}_1` });
    if ("error" in made) throw new Error(made.error);
    const p = new FakePlatform({ actions: [action("tests.run.v1")], script: [
      [tool("u", "goal_update", { criteria: [{ text: "Tests pass" }] }), done("tool_use")],
      [text("Done."), done()],
    ] });
    const conv: Conversation = { id: "tail_chat", title: "T", createdAt: 1, updatedAt: 1, items: [], history: [], goal: made.goal, goalRevision: "initial" };
    await new AgentStore(p.store).saveConversation(conv);
    const r = await runTurn(p, { text: "Work", conversationId: "tail_chat", options: opts() });
    expect(p.requests[0].system).toBe(p.requests[1].system);
    expect(p.requests[0].system).not.toContain("<goal>");
    expect(p.requests[0].tail).toContain("Ship it");
    expect(p.requests[1].tail).toContain("Tests pass");
    expect(p.requests[1].tail).not.toBe(p.requests[0].tail);
    expect(JSON.stringify(r.conversation.history)).not.toContain("<goal>");
  });
});
