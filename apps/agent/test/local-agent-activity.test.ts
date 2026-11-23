// A local agent (Claude Code, Codex, Gemini, Pi over ACP) does its own work with its own access. What it reports about
// that work is shown in the run as steps of their own kind, and is never counted, replayed or retried as Mini's work.
import { describe, expect, it } from "vitest";
import { runTurn } from "../src/core/loop";
import { agentPlanReport, agentToolReport } from "../src/core/stream";
import type { CompleteRequest, ModelChunk, Step } from "../src/core/types";
import { FakePlatform, action, done, opts, text } from "./fake";

const agentTool = (id: string, rest: Record<string, string> = {}): ModelChunk => ({ type: "agent_tool", id, ...rest });
const agentPlan = (...entries: [string, string][]): ModelChunk => ({ type: "agent_plan", entries: entries.map(([t, status]) => ({ text: t, status })) });
const agentSteps = (steps: Step[]) => steps.filter((s) => s.kind === "agent");

describe("what a local agent reports about its own work", () => {
  it("each tool call becomes one step that follows the call's status", async () => {
    const p = new FakePlatform({
      script: [[
        agentTool("c1", { title: "Read notes.txt", kind: "read", status: "pending" }),
        agentTool("c1", { status: "in_progress" }),
        agentTool("c1", { status: "completed", text: "two lines" }),
        text("Done."),
        done(),
      ]],
    });
    const r = await runTurn(p, { text: "Read my notes", options: opts() });
    expect(r.run.status).toBe("done");
    const steps = agentSteps(r.run.steps);
    expect(steps).toHaveLength(1);
    expect(steps[0]).toMatchObject({ action: "local_agent.read", title: "Read notes.txt", status: "ok", output: "two lines" });
    expect(steps[0].endedAt).toBeDefined();
  });

  it("a failed call is shown as failed, and the run still finishes on the agent's reply", async () => {
    const p = new FakePlatform({ script: [[agentTool("c1", { title: "Run tests", kind: "execute", status: "failed", text: "exit 1" }), text("The tests fail."), done()]] });
    const r = await runTurn(p, { text: "Run the tests", options: opts() });
    expect(r.run.status).toBe("done");
    expect(agentSteps(r.run.steps)[0]).toMatchObject({ action: "local_agent.execute", status: "error", output: "exit 1" });
  });

  it("a call the agent never reported an end for is left stopped, not running", async () => {
    const p = new FakePlatform({ script: [[agentTool("c1", { title: "Search", kind: "search", status: "in_progress" }), text("Here it is."), done()]] });
    const r = await runTurn(p, { text: "Find it", options: opts() });
    const step = agentSteps(r.run.steps)[0];
    expect(step.status).toBe("stopped");
    expect(step.endedAt).toBeDefined();
  });

  it("two calls are two steps, kept in the order they started around the reply text", async () => {
    const p = new FakePlatform({
      script: [[
        text("Looking. "),
        agentTool("c1", { title: "Read a", kind: "read", status: "completed" }),
        agentTool("c2", { title: "Read b", kind: "read", status: "completed" }),
        text("Both read."),
        done(),
      ]],
    });
    const r = await runTurn(p, { text: "Read both", options: opts() });
    expect(agentSteps(r.run.steps).map((s) => s.title)).toEqual(["Read a", "Read b"]);
    const order = r.run.segments.map((s) => (s.type === "step" ? r.run.steps.find((x) => x.id === s.stepId)?.title : s.type));
    expect(order.indexOf("Read a")).toBeGreaterThan(order.indexOf("text"));
    expect(order.indexOf("Read b")).toBeGreaterThan(order.indexOf("Read a"));
    expect(order.lastIndexOf("text")).toBeGreaterThan(order.indexOf("Read b"));
    expect(r.text).toContain("Both read.");
  });

  it("a plan is one step that each update replaces", async () => {
    const p = new FakePlatform({
      script: [[
        agentPlan(["Read the notes", "in_progress"], ["Answer", "pending"]),
        agentPlan(["Read the notes", "completed"], ["Answer", "in_progress"]),
        text("Answer."),
        done(),
      ]],
    });
    const r = await runTurn(p, { text: "What do my notes say?", options: opts() });
    const steps = agentSteps(r.run.steps);
    expect(steps).toHaveLength(1);
    expect(steps[0]).toMatchObject({ action: "local_agent.plan", status: "ok", output: "[x] Read the notes\n[~] Answer", summary: "1 of 2 done" });
  });

  it("is not counted against the step limit and is never sent to Mini as an action", async () => {
    const calls = Array.from({ length: 6 }, (_, i) => agentTool(`c${i}`, { title: `Call ${i}`, kind: "read", status: "completed" }));
    const p = new FakePlatform({ actions: [action("notes.read.v1")], script: [[...calls, text("Read them all."), done()]] });
    const r = await runTurn(p, { text: "Read everything", options: opts({ maxSteps: 2 }) });
    expect(r.run).toMatchObject({ status: "done", reason: "end_turn" });
    expect(agentSteps(r.run.steps)).toHaveLength(6);
    expect(p.invocations).toHaveLength(0);
    expect(p.requests).toHaveLength(1);
  });

  it("a reply is not tried again once the agent has reported work", async () => {
    const p = new FakePlatform({ script: [[], [text("never"), done()]] });
    p.complete = async function* (this: FakePlatform, req: CompleteRequest): AsyncIterable<ModelChunk> {
      this.requests.push(req);
      if (this.requests.length > 1) {
        yield text("again");
        yield done();
        return;
      }
      yield agentTool("c1", { title: "Write file", kind: "edit", status: "completed" });
      throw Object.assign(new Error("Too many requests"), { status: 429, retryAfterMs: 0 });
    };
    const r = await runTurn(p, { text: "Write it", options: opts() });
    expect(p.requests).toHaveLength(1);
    expect(r.run.status).toBe("error");
    expect(agentSteps(r.run.steps)).toHaveLength(1);
  });
});

describe("reading an agent's reports off the wire", () => {
  it("keeps only what the agent sent, and only a plain word as the tool kind", () => {
    expect(agentToolReport({ type: "agent_tool", id: "c1", status: "in_progress" })).toEqual({ id: "c1", title: undefined, kind: undefined, status: "running", text: undefined });
    expect(agentToolReport({ type: "agent_tool", id: "c1", kind: "notes.create.v1" })?.kind).toBeUndefined();
    expect(agentToolReport({ type: "agent_tool", id: "c1", kind: "execute", title: "  ls  " })).toMatchObject({ kind: "execute", title: "ls" });
  });

  it("ignores a report with no id, an unknown status, and other chunks", () => {
    expect(agentToolReport({ type: "agent_tool", status: "completed" })).toBeUndefined();
    expect(agentToolReport({ type: "agent_tool", id: "c1", status: "exploded" })?.status).toBeUndefined();
    expect(agentToolReport({ type: "tool_use", id: "c1", name: "notes.read.v1", input: {} })).toBeUndefined();
    expect(agentPlanReport({ type: "text", text: "hi" })).toBeUndefined();
  });

  it("drops plan entries with no text and counts the rest", () => {
    expect(agentPlanReport({ type: "agent_plan", entries: [{ text: "A", status: "completed" }, { text: " ", status: "pending" }, null, { text: "B", status: "pending" }] })).toEqual({ text: "[x] A\n[ ] B", done: 1, total: 2 });
  });
});
