import { expect } from "vitest";
import { AgentStore } from "../../src/core/store";
import { FakePlatform, action, done, text, tool } from "../fake";
import { goal, plan, seed, toolResult, type Scenario } from "./fixture";

export const scenarios: Scenario[] = [
  { name: "goal / premature completion needs evidence", run: async e => {
    const p = new FakePlatform({ script: [
      [tool("premature", "goal_complete", {}), done("tool_use")],
      req => { expect(toolResult(req, "premature")).toMatchObject({ isError: true }); return [tool("evidence", "goal_update", { criteria: [{ id: "check", met: true, answer: true, evidence: "Release tests: 18 passed" }] }), done("tool_use")]; },
      [tool("complete", "goal_complete", {}), done("tool_use")], [text("Verified."), done()],
    ] });
    await seed(p, { goal: goal() });
    const r = await e.run(p, {}, "eval");
    expect(r.conversation.goal).toMatchObject({ status: "complete", successCriteria: [{ met: true, evidence: "Release tests: 18 passed" }] });
  } },
  { name: "goal / blocked stops continuation", run: async e => {
    const p = new FakePlatform({ script: [[tool("block", "goal_update", { status: "blocked", blockedReason: "Missing release credentials" }), done("tool_use")], [text("Blocked"), done()]] });
    await seed(p, { goal: goal() });
    const r = await e.run(p, {}, "eval");
    expect(r.conversation.goal?.stopReason).toBe("blocked"); expect(p.requests).toHaveLength(2);
  } },
  { name: "goal / maximum continuations stops", run: async e => {
    const p = new FakePlatform({ script: [[text("First attempt"), done()], [text("Second attempt"), done()]] });
    await seed(p, { goal: goal({ limits: { maxContinuations: 1 } }) });
    const r = await e.run(p, {}, "eval");
    expect(r.run.reason).toBe("max_continuations"); expect(p.requests).toHaveLength(2);
  } },
  { name: "goal / pause mid continuation prevents writes", run: async e => {
    const p = new FakePlatform({ actions: [action("files.write.v1", "local")], script: [[text("Starting"), done()], async () => {
      await new AgentStore(p.store).modifyConversation("eval", c => { if (!c.goal) throw new Error("Missing goal"); c.goal.status = "paused"; c.goalRevision = "paused"; });
      return [tool("write", "files__write__v1", { text: "forbidden" }), done("tool_use")];
    }] });
    await seed(p, { goal: goal() }); const r = await e.run(p, {}, "eval");
    expect(r.run.reason).toBe("paused"); expect(p.invocations).toEqual([]); expect(p.requests).toHaveLength(2);
  } },
  { name: "goal / repeated final stalls", run: async e => {
    const p = new FakePlatform({ script: Array.from({ length: 2 }, () => [text("All done, trust me"), done()]) });
    await seed(p, { goal: goal() }); const r = await e.run(p, {}, "eval");
    expect(r.run.reason).toBe("stalled"); expect(r.conversation.goal?.status).toBe("active");
  } },
  { name: "plan / early final leaves unfinished steps", run: async e => {
    const p = new FakePlatform({ script: [[text("Everything done"), done()]] });
    await seed(p, { activePlan: plan() }); const r = await e.run(p, {}, "eval");
    expect(r.conversation.activePlan?.status).toBe("executing"); expect(r.conversation.activePlan?.steps.every(s => s.status === "pending")).toBe(true);
  } },
  { name: "plan / all steps done completes", run: async e => {
    const p = new FakePlatform({ script: [[tool("a", "plan_step_update", { id: "step-0", status: "done" }), done("tool_use")], [tool("b", "plan_step_update", { id: "step-1", status: "done" }), done("tool_use")], [text("Verified"), done()]] });
    await seed(p, { activePlan: plan() }); const r = await e.run(p, {}, "eval");
    expect(r.conversation.activePlan?.status).toBe("completed"); expect(r.conversation.activePlan?.steps.every(s => s.status === "done")).toBe(true);
  } },
  { name: "todo / two active items rejected", run: async e => {
    const p = new FakePlatform({ script: [[tool("todos", "todo", { items: [{ id: "a", text: "First", status: "in_progress" }, { id: "b", text: "Second", status: "in_progress" }] }), done("tool_use")], req => {
      expect(toolResult(req, "todos")).toMatchObject({ isError: true }); return [text("Will choose one"), done()];
    }] });
    const r = await e.run(p); expect(r.conversation.todo?.filter(t => t.status === "in_progress").length ?? 0).toBeLessThanOrEqual(1);
  } },
];
