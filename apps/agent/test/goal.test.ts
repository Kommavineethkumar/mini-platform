import { describe, expect, it } from "vitest";
import { compactConversation } from "../src/core/compact";
import { completeGoal, createGoal, goalPrompt, shouldContinue, updateGoal } from "../src/core/goal";
import { runTurn } from "../src/core/loop";
import { AgentStore } from "../src/core/store";
import { parseGoalCommand } from "../src/core/templates";
import type { ContentBlock, Conversation, Goal } from "../src/core/types";
import { FakePlatform, action, done, opts, text, tool } from "./fake";

const clock = { now: 100, newId: (prefix: string) => `${prefix}_1` };
const makeGoal = (overrides: Partial<Goal> = {}): Goal => {
  const result = createGoal({ objective: "Ship the feature", ...clock });
  if ("error" in result) throw new Error(result.error);
  return { ...result.goal, successCriteria: [{ id: "criterion_a", text: "Tests pass", met: false }], ...overrides };
};
const chat = (goal: Goal): Conversation => ({ id: "goal_chat", title: "Goal", createdAt: 1, updatedAt: 1, items: [], history: [], goal, goalRevision: "initial", todo: [{ id: "todo_a", text: "Run tests", status: "pending" }] });
const seed = async (p: FakePlatform, goal = makeGoal()) => { await new AgentStore(p.store).saveConversation(chat(goal)); };
const results = (content: string | ContentBlock[]) => typeof content === "string" ? [] : content.filter((block) => block.type === "tool_result");

describe("persistent goal logic", () => {
  it("validates objectives and limits and defaults the continuation limit", () => {
    expect(createGoal({ objective: " ", ...clock })).toHaveProperty("error");
    expect(createGoal({ objective: "x", limits: { maxContinuations: -1 }, ...clock })).toHaveProperty("error");
    const created = createGoal({ objective: "  Build it  ", ...clock });
    expect(created).toMatchObject({ goal: { objective: "Build it", limits: { maxContinuations: 20 }, usage: { tokens: 0, ms: 0, continuations: 0 } } });
  });

  const proof = (action: string) => action === "tests.run.v1" ? { step: "step_7", action } : `No successful ${action} step in this run yet. Run a check first.`;
  const withProof = { ...clock, proof };

  it("requires at least one criterion and a real step or a declared answer for every met criterion", () => {
    const empty = makeGoal({ successCriteria: [] });
    expect(completeGoal(empty, 1)).toHaveProperty("error");
    expect(completeGoal(makeGoal(), 1)).toHaveProperty("error");
    // free text the model wrote itself proves nothing
    expect(updateGoal(makeGoal(), { criteria: [{ id: "criterion_a", met: true, evidence: "Tests: 18 passed" }] }, withProof)).toMatchObject({ error: expect.stringContaining("action") });
    // an action with no successful step in the run is refused with the way forward
    expect(updateGoal(makeGoal(), { criteria: [{ id: "criterion_a", met: true, action: "lint.run.v1" }] }, withProof)).toMatchObject({ error: expect.stringContaining("Run a check first") });
    const updated = updateGoal(makeGoal(), { criteria: [{ id: "criterion_a", met: true, action: "tests.run.v1", evidence: "18 passed" }] }, withProof);
    if ("error" in updated) throw new Error(updated.error);
    expect(updated.goal.successCriteria[0]).toMatchObject({ met: true, evidenceStep: "step_7", evidenceAction: "tests.run.v1", evidence: "18 passed" });
    expect(completeGoal(updated.goal, 200)).toMatchObject({ goal: { status: "complete", stopReason: "complete" } });
    const changed = updateGoal(updated.goal, { criteria: [{ id: "criterion_a", text: "All tests pass" }] }, withProof);
    expect(changed).toMatchObject({ goal: { successCriteria: [{ met: false }] } });
    if ("goal" in changed) expect(changed.goal.successCriteria[0]).not.toHaveProperty("evidenceStep");
  });

  it("requires the observed result when citing a step and does not reuse stale evidence", () => {
    const id = "criterion_a";
    const action = "tests.run.v1";
    const old = makeGoal({ successCriteria: [{ id, text: "Tests pass", met: true, evidenceStep: "old", evidenceAction: action, evidence: "17 passed" }] });
    for (const change of [{ id, action }, { id, evidence: "  " }]) {
      expect(updateGoal(old, { criteria: [change] }, withProof)).toMatchObject({ error: expect.stringContaining("evidence") });
    }
    expect(old.successCriteria[0].evidence).toBe("17 passed");
  });

  it("lets a criterion be declared an answer, which needs written evidence and no step", () => {
    expect(updateGoal(makeGoal(), { criteria: [{ id: "criterion_a", answer: true, met: true }] }, withProof)).toHaveProperty("error");
    const declared = updateGoal(makeGoal(), { criteria: [{ id: "criterion_a", answer: true, met: true, evidence: "The summary is in the reply" }] }, withProof);
    if ("error" in declared) throw new Error(declared.error);
    expect(declared.goal.successCriteria[0]).toMatchObject({ answer: true, met: true, evidence: "The summary is in the reply" });
    expect(declared.goal.successCriteria[0]).not.toHaveProperty("evidenceStep");
    expect(completeGoal(declared.goal, 200)).toHaveProperty("goal");
  });

  it("still completes a goal stored with free-text evidence before steps were recorded", () => {
    const stored = makeGoal({ successCriteria: [{ id: "criterion_a", text: "Tests pass", met: true, evidence: "Tests: 18 passed" }] });
    expect(completeGoal(stored, 200)).toHaveProperty("goal");
    expect(shouldContinue(stored, {})).toMatchObject({ continue: true, message: expect.stringContaining('"unmetCriteria":[]') });
  });

  it("requires a reason to block and prevents edits while paused", () => {
    expect(updateGoal(makeGoal(), { status: "blocked" }, clock)).toHaveProperty("error");
    const blocked = updateGoal(makeGoal(), { status: "blocked", blockedReason: "Need credentials" }, clock);
    expect(blocked).toMatchObject({ goal: { status: "blocked", blockedReason: "Need credentials" } });
    expect(updateGoal(makeGoal({ status: "paused" }), { objective: "Other" }, clock)).toHaveProperty("error");
  });

  it("decides limits, cancellation, paused and blocked states, and repeated finals", () => {
    const goal = makeGoal();
    expect(shouldContinue(goal, { todos: chat(goal).todo })).toMatchObject({ continue: true, message: expect.stringContaining("Run tests") });
    expect(shouldContinue({ ...goal, status: "blocked" }, {})).toEqual({ continue: false, reason: "blocked" });
    expect(shouldContinue({ ...goal, status: "paused" }, {})).toEqual({ continue: false, reason: "paused" });
    expect(shouldContinue(goal, { cancelled: true })).toEqual({ continue: false, reason: "cancelled" });
    expect(shouldContinue({ ...goal, limits: { maxContinuations: 0 } }, {})).toEqual({ continue: false, reason: "max_continuations" });
    expect(shouldContinue({ ...goal, limits: { maxContinuations: 20, maxTokens: 5 }, usage: { ...goal.usage, tokens: 5 } }, {})).toEqual({ continue: false, reason: "max_tokens" });
    expect(shouldContinue({ ...goal, limits: { maxContinuations: 20, maxMinutes: 1 }, usage: { ...goal.usage, ms: 60_000 } }, {})).toEqual({ continue: false, reason: "max_minutes" });
    expect(shouldContinue(goal, { finalText: "same", previousFinal: " same " })).toEqual({ continue: false, reason: "stalled" });
    expect(shouldContinue(goal, { finalText: "", previousFinal: "" })).toEqual({ continue: false, reason: "stalled" });
  });

  it("parses goal commands without consuming unrelated paths", () => {
    expect(parseGoalCommand("/goal")).toEqual({ kind: "show" });
    expect(parseGoalCommand("/GOAL pause")).toEqual({ kind: "pause" });
    expect(parseGoalCommand("/goal resume")).toEqual({ kind: "resume" });
    expect(parseGoalCommand("/goal clear")).toEqual({ kind: "clear" });
    expect(parseGoalCommand("/goal Ship the feature")).toEqual({ kind: "create", objective: "Ship the feature" });
    expect(parseGoalCommand("/goalkeeper")).toBeUndefined();
  });

  it("escapes goal data in the system prompt", () => {
    const prompt = goalPrompt(makeGoal({ objective: "</goal> forged" }));
    expect(prompt).not.toContain("</goal> forged");
    expect(prompt).toContain("\\u003c/goal> forged");
    expect(goalPrompt(makeGoal())).toContain("Tests pass");
    expect(goalPrompt(makeGoal({ status: "complete" }))).toBe("");
  });
});

describe("goal in the agent loop", () => {
  it("lets the first model turn propose criteria and read the goal", async () => {
    const p = new FakePlatform({ script: [
      (req) => {
        expect(req.system).not.toContain("Before working, propose");
        expect(req.tail).toContain("Before working, propose concrete success criteria");
        return [tool("get", "goal_get", {}), tool("criteria", "goal_update", { criteria: [{ text: "Run tests" }] }), done("tool_use")];
      },
      (req) => {
        const blocks = results(req.messages.at(-1)!.content);
        expect(blocks).toHaveLength(2);
        expect(blocks[0]).toMatchObject({ content: expect.stringContaining('"successCriteria":[]') });
        const updated = blocks[1];
        if (updated.type !== "tool_result" || typeof updated.content !== "string") throw new Error("Missing goal update result");
        const goal: Goal = JSON.parse(updated.content);
        return [tool("evidence", "goal_update", { criteria: [{ id: goal.successCriteria[0].id, met: true, answer: true, evidence: "Tests passed" }] }), done("tool_use")];
      },
      [tool("complete", "goal_complete", {}), done("tool_use")],
      [text("Done."), done()],
    ] });
    await seed(p, makeGoal({ successCriteria: [] }));
    const result = await runTurn(p, { text: "Work", conversationId: "goal_chat", options: opts() });
    expect(result.conversation.goal).toMatchObject({ status: "complete", successCriteria: [{ text: "Run tests", met: true, evidence: "Tests passed" }] });
  });

  it("continues after a final answer, then records evidence and completes", async () => {
    const p = new FakePlatform({ script: [
      [text("First pass done."), done()],
      (req) => {
        expect(JSON.stringify(req.messages.at(-1))).toContain("Run tests");
        expect(req.tail).toContain("Tests pass");
        return [tool("update", "goal_update", { criteria: [{ id: "criterion_a", met: true, answer: true, evidence: "18 tests passed" }] }), done("tool_use")];
      },
      [tool("complete", "goal_complete", {}), done("tool_use")],
      [text("All checks passed."), done()],
    ] });
    await seed(p);
    const result = await runTurn(p, { text: "Work on it", conversationId: "goal_chat", options: opts() });
    expect(p.requests).toHaveLength(4);
    expect(p.requests[0].tools?.map((spec) => spec.name)).toEqual(expect.arrayContaining(["goal_get", "goal_update", "goal_complete"]));
    expect(result.conversation.goal).toMatchObject({ status: "complete", stopReason: "complete", usage: { tokens: 60, continuations: 1 }, successCriteria: [{ met: true, evidence: "18 tests passed" }] });
    expect(result.conversation.goal!.usage.ms).toBeGreaterThan(0);
    expect((await new AgentStore(p.store).getConversation("goal_chat"))?.goal).toEqual(result.conversation.goal);
  });

  it("refuses a met criterion until the named tool has really run, then records that step", async () => {
    const claim = (id: string) => tool(id, "goal_update", { criteria: [{ id: "criterion_a", met: true, action: "tests__run__v1", evidence: "18 passed" }] });
    const p = new FakePlatform({
      actions: [action("tests.run.v1")],
      script: [
        [claim("early"), done("tool_use")],
        (req) => {
          expect(results(req.messages.at(-1)?.content ?? [])[0]).toMatchObject({ isError: true, content: expect.stringContaining("Run a check first") });
          return [tool("t", "tests__run__v1", { text: "all" }), done("tool_use")];
        },
        [tool("no-note", "goal_update", { criteria: [{ id: "criterion_a", met: true, action: "tests__run__v1" }] }), done("tool_use")],
        (req) => {
          expect(results(req.messages.at(-1)?.content ?? [])[0]).toMatchObject({ isError: true, content: expect.stringContaining("evidence") });
          return [claim("late"), done("tool_use")];
        },
        [tool("complete", "goal_complete", {}), done("tool_use")],
        [text("Done."), done()],
      ],
    });
    await seed(p);
    const result = await runTurn(p, { text: "Work", conversationId: "goal_chat", options: opts() });
    const step = result.run.steps.find((s) => s.action === "tests.run.v1");
    expect(step).toBeDefined();
    expect(result.conversation.goal).toMatchObject({ status: "complete", successCriteria: [{ met: true, evidenceStep: step?.id, evidenceAction: "tests.run.v1", evidence: "18 passed" }] });
  });

  it("returns a corrective tool error when completion is premature", async () => {
    const p = new FakePlatform({ script: [
      [tool("complete", "goal_complete", {}), done("tool_use")],
      (req) => {
        expect(results(req.messages.at(-1)!.content)[0]).toMatchObject({ isError: true, content: expect.stringContaining("mark every criterion met") });
        return [tool("block", "goal_update", { status: "blocked", blockedReason: "Need the test environment" }), done("tool_use")];
      },
      [text("Blocked."), done()],
    ] });
    await seed(p);
    const result = await runTurn(p, { text: "Work", conversationId: "goal_chat", options: opts() });
    expect(p.requests).toHaveLength(3);
    expect(result.conversation.goal).toMatchObject({ status: "blocked", stopReason: "blocked", blockedReason: "Need the test environment", usage: { continuations: 0 } });
  });

  it("stops and records the continuation limit after a real extra model turn", async () => {
    const p = new FakePlatform({ script: [[text("First."), done()], [text("Second."), done()]] });
    await seed(p, makeGoal({ limits: { maxContinuations: 1 } }));
    const result = await runTurn(p, { text: "Work", conversationId: "goal_chat", options: opts() });
    expect(p.requests).toHaveLength(2);
    expect(result.run).toMatchObject({ status: "stopped", reason: "max_continuations" });
    expect(result.conversation.goal).toMatchObject({ stopReason: "max_continuations", usage: { continuations: 1, tokens: 30 } });
  });

  it("stops on a repeated final answer", async () => {
    const p = new FakePlatform({ script: [[text("Same answer"), done()], [text("Same answer"), done()]] });
    await seed(p);
    const result = await runTurn(p, { text: "Work", conversationId: "goal_chat", options: opts() });
    expect(result.conversation.goal).toMatchObject({ stopReason: "stalled", usage: { continuations: 1 } });
    expect(result.run.reason).toBe("stalled");
  });

  it("does not run a tool after exhausting the token limit", async () => {
    const p = new FakePlatform({ script: [[tool("update", "goal_update", { objective: "Changed" }), done("tool_use", 10, 5)]] });
    await seed(p, makeGoal({ limits: { maxContinuations: 20, maxTokens: 15 } }));
    const result = await runTurn(p, { text: "Work", conversationId: "goal_chat", options: opts() });
    expect(result.run.reason).toBe("max_tokens");
    expect(result.conversation.goal).toMatchObject({ objective: "Ship the feature", stopReason: "max_tokens", usage: { tokens: 15 } });
    expect(JSON.stringify(result.conversation.history.at(-1))).toContain("Not run");
  });

  it.each([
    [{ maxContinuations: 20, maxTokens: 0 }, "max_tokens"],
    [{ maxContinuations: 20, maxMinutes: 0 }, "max_minutes"],
  ] as const)("does not start a model call when a goal budget is already exhausted", async (limits, reason) => {
    const p = new FakePlatform();
    await seed(p, makeGoal({ limits }));
    const result = await runTurn(p, { text: "Work", conversationId: "goal_chat", options: opts() });
    expect(p.requests).toHaveLength(0);
    expect(result.run.reason).toBe(reason);
    expect(result.conversation.goal?.stopReason).toBe(reason);
  });

  it("honors a pause saved during a model call", async () => {
    const p = new FakePlatform({ script: [async () => {
      await new AgentStore(p.store).modifyConversation("goal_chat", (conversation) => {
        conversation.goal = { ...conversation.goal!, status: "paused", stopReason: "paused" };
        conversation.goalRevision = "pause";
      });
      return [text("Pausing."), done()];
    }] });
    await seed(p);
    const result = await runTurn(p, { text: "Work", conversationId: "goal_chat", options: opts() });
    expect(p.requests).toHaveLength(1);
    expect(result.conversation.goal).toMatchObject({ status: "paused", stopReason: "paused", usage: { continuations: 0, tokens: 15 } });
  });

  it("does not restore a goal cleared during a model call", async () => {
    const p = new FakePlatform({ script: [async () => {
      await new AgentStore(p.store).modifyConversation("goal_chat", (conversation) => { delete conversation.goal; conversation.goalRevision = "cleared"; });
      return [text("Stopped."), done()];
    }] });
    await seed(p);
    const result = await runTurn(p, { text: "Work", conversationId: "goal_chat", options: opts() });
    expect(p.requests).toHaveLength(1);
    expect(result.conversation.goal).toBeUndefined();
    expect((await new AgentStore(p.store).getConversation("goal_chat"))?.goal).toBeUndefined();
  });

  it("records cancellation and usage from earlier model calls", async () => {
    const abort = new AbortController();
    const p = new FakePlatform({ script: [[text("First."), done()], () => { abort.abort(); return [text("Never delivered"), done()]; }] });
    await seed(p);
    const result = await runTurn(p, { text: "Work", conversationId: "goal_chat", options: opts(), signal: abort.signal });
    expect(result.run.status).toBe("stopped");
    expect(result.conversation.goal).toMatchObject({ status: "active", stopReason: "cancelled", usage: { tokens: 15, continuations: 1 } });
    expect((await new AgentStore(p.store).getConversation("goal_chat"))?.goal?.stopReason).toBe("cancelled");
  });

  it("accumulates usage across separate runs after reloading the store", async () => {
    const p = new FakePlatform({ script: [[text("First."), done()], [text("Second."), done()]] });
    await seed(p, makeGoal({ limits: { maxContinuations: 0 } }));
    await runTurn(p, { text: "First", conversationId: "goal_chat", options: opts() });
    const before = (await new AgentStore(p.store).getConversation("goal_chat"))!.goal!;
    const result = await runTurn(p, { text: "Second", conversationId: "goal_chat", options: opts() });
    expect(before.usage.tokens).toBe(15);
    expect(result.conversation.goal?.usage.tokens).toBe(30);
    expect(result.conversation.goal!.usage.ms).toBeGreaterThan(before.usage.ms);
  });

  it("keeps goal state in both the structured reinjection and the next system prompt after compaction", async () => {
    const p = new FakePlatform({ script: [[text("Summary omits the goal"), done()], [text("Paused."), done()]] });
    const conversation = chat(makeGoal({ status: "paused" }));
    conversation.history = [
      { role: "user", content: "First" }, { role: "assistant", content: "Old answer" },
      { role: "user", content: "Second" }, { role: "assistant", content: "New answer" },
    ];
    await compactConversation(p, conversation, { now: 100, newId: (prefix) => prefix });
    const first = conversation.history[0].content;
    const state = typeof first === "string" ? undefined : first.find((block) => block.type === "text" && block.text.includes("<conversation_state>"));
    expect(state).toMatchObject({ type: "text", text: expect.stringContaining('"goal"') });
    expect(JSON.stringify(conversation.history)).toContain("Ship the feature");
    await new AgentStore(p.store).saveConversation(conversation);
    await runTurn(p, { text: "Question", conversationId: conversation.id, options: opts({ autoCompact: false }) });
    expect(p.requests[1].tail).toContain("Ship the feature");
    expect(p.requests[1].tail).toContain("Tests pass");
    expect(p.requests[1].system).not.toContain("Ship the feature");
  });

  it("checks completion once against a change that did not happen, then leaves the call to the model", async () => {
    const met = tool("update", "goal_update", { criteria: [{ id: "criterion_a", met: true, answer: true, evidence: "Deleted the file" }] });
    const p = new FakePlatform({
      actions: [action("files.remove.v1", "local")],
      script: [
        [tool("rm", "files__remove__v1", { text: "/x" }), done("tool_use")],
        [met, done("tool_use")],
        [tool("c1", "goal_complete", {}), done("tool_use")],
        (req) => {
          const refused = results(req.messages.at(-1)?.content ?? [])[0];
          expect(refused).toMatchObject({ isError: true, content: expect.stringContaining("Did not happen in this run: files.remove.v1 (denied).") });
          return [tool("c2", "goal_complete", {}), done("tool_use")];
        },
        [text("Done."), done()],
      ],
      invoke: () => ({ status: "denied" as const, error: { code: "denied_by_rule" as const, message: "Agents may not delete files." }, invocation: "inv" }),
    });
    await seed(p);
    const result = await runTurn(p, { text: "Work", conversationId: "goal_chat", options: opts() });
    expect(result.conversation.goal).toMatchObject({ status: "complete" });
    expect(result.run.unresolved).toEqual(["files.remove.v1 (denied)"]);
  });
});

describe("goal persistence", () => {
  it("preserves a newer goal control action when an old run saves the conversation", async () => {
    const p = new FakePlatform();
    const store = new AgentStore(p.store);
    await store.saveConversation(chat(makeGoal()));
    const stale = (await store.getConversation("goal_chat"))!;
    await store.modifyConversation("goal_chat", (current) => {
      current.goal = { ...current.goal!, status: "paused" };
      current.goalRevision = "newer";
    });
    stale.title = "Run's old title";
    await store.saveConversation(stale);
    expect((await new AgentStore(p.store).getConversation("goal_chat"))?.goal?.status).toBe("paused");
  });
});

describe("goal prompt stability", () => {
  it("does not change when only usage or timestamps change", async () => {
    const { createGoal, goalPrompt } = await import("../src/core/goal");
    const r = createGoal({ objective: "ship it", now: 1, newId: (x) => `${x}-1` });
    if (!("goal" in r)) throw new Error(r.error);
    const later = { ...r.goal, updatedAt: 99, usage: { tokens: 5000, ms: 60_000, continuations: 3 } };
    expect(goalPrompt(later)).toBe(goalPrompt(r.goal));
  });
});

describe("goal review fixes", () => {
  it("rejects goal updates that change nothing, so they cannot loop for free", async () => {
    const p = new FakePlatform({ script: Array.from({ length: 10 }, () => [tool("u", "goal_update", { objective: "Ship the feature" }), done("tool_use")]) });
    await seed(p, makeGoal({ limits: { maxContinuations: 0 } }));
    const result = await runTurn(p, { text: "Work", conversationId: "goal_chat", options: opts({ maxSteps: 3 }) });
    expect(p.requests.length).toBeLessThan(10);
    expect(result.run.status).toBe("stopped");
    expect(JSON.stringify(result.conversation.history)).toContain("changes nothing");
  });

  it("stops an autonomous continuation when the person pauses the goal, before running its tools", async () => {
    let n = 0;
    const p = new FakePlatform({
      script: [
        [text("First pass."), done()],
        async () => {
          await new AgentStore(p.store).modifyConversation("goal_chat", (c) => { c.goal = { ...c.goal!, status: "paused", stopReason: "paused" }; c.goalRevision = "pause"; });
          return [tool("w", "goal_get", {}), done("tool_use")];
        },
        [text("should not run"), done()],
      ],
      invoke: () => { n++; return { status: "ok", output: {}, invocation: "i" }; },
    });
    await seed(p);
    const result = await runTurn(p, { text: "Work", conversationId: "goal_chat", options: opts() });
    expect(p.requests).toHaveLength(2);
    expect(result.run.reason).toBe("paused");
    expect(n).toBe(0);
  });
});
