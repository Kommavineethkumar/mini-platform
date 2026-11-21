// @vitest-environment happy-dom
// Prompt 23 in the app: a plan-mode chat proposes a task graph (submit_task_graph), the Plan tab shows it, and the
// person runs it, approves the review node and sees the change applied. Real Controller, UI platform and session;
// stub Mini with a scripted mock model (no provider, no network).
import { render } from "preact";
import { act } from "preact/test-utils";
import { describe, expect, it, vi } from "vitest";
import type { CompleteRequest, ModelChunk } from "../src/core/types";
import { parseGraph, type TaskGraph } from "../src/core/task-graph";
import { Controller } from "../src/ui/controller";
import { TaskGraphCard } from "../src/ui/TaskGraphCard";

const GRAPH = {
  title: "Friendlier greeting",
  nodes: [
    { id: "src", title: "Read source", kind: "read", task: "Read src/greet.ts." },
    { id: "docs", title: "Read docs", kind: "read", task: "Read README.md." },
    { id: "review", title: "Review the change", kind: "review", task: "Approve the greeting change.", dependsOn: ["src", "docs"] },
    { id: "apply", title: "Apply the change", kind: "apply", task: "Rewrite the greeting.", dependsOn: ["review"] },
  ],
};

function stub(script: (req: CompleteRequest) => ModelChunk[]) {
  const kv = new Map<string, unknown>();
  const requests: CompleteRequest[] = [];
  const mini = {
    context: { workspace: "local:w" },
    settings: {},
    on: () => () => undefined,
    kv: {
      get: async (k: string) => structuredClone(kv.get(k)),
      set: async (k: string, v: unknown) => void kv.set(k, structuredClone(v)),
      delete: async (k: string) => void kv.delete(k),
    },
    model: { models: async () => [{ id: "m1", provider: "p", default: true }] },
    cap: async (c: string, op: string, arg?: any) => {
      if (c === "storage.kv" && op === "compareExchange") {
        const old = kv.get(arg.key);
        const expected = arg.expected.present ? arg.expected.value : undefined;
        if (JSON.stringify(old) !== JSON.stringify(expected)) return { swapped: false };
        if (arg.replacement.present) kv.set(arg.key, structuredClone(arg.replacement.value)); else kv.delete(arg.key);
        return { swapped: true };
      }
      return c === "actions.invoke" && op === "list" ? { actions: [] } : {};
    },
    capStream: async function* (_c: string, _op: string, req: CompleteRequest) {
      requests.push(structuredClone(req));
      yield* script(req);
    },
    actions: { list: async () => [] },
    ui: { setTitle() {}, island() {}, openView() {} },
    invoke: async () => ({ status: "ok", output: {} }),
  };
  return { mini, requests, kv };
}

const endTurn: ModelChunk = { type: "done", stopReason: "end_turn", usage: { inputTokens: 1, outputTokens: 1 } };

async function make() {
  let proposed = false;
  const s = stub((req) => {
    // The chat turn: propose the graph once, then end. Every node's own turn just reports back.
    if (req.tools?.some((t) => t.name === "submit_task_graph") && !proposed) {
      proposed = true;
      return [{ type: "tool_use", id: "g1", name: "submit_task_graph", input: GRAPH }, { type: "done", stopReason: "tool_use", usage: { inputTokens: 1, outputTokens: 1 } }];
    }
    return [{ type: "text", text: "Checked; nothing to change." }, endTurn];
  });
  const c = new Controller(s.mini as never, { settings: {}, token: "t", hostUrl: "http://h", app: { id: "dev.mini.agent", version: "1" }, view: { id: "main", instance: "i", slot: "pane" }, context: { workspace: "local:w" }, theme: "light" } as never);
  await c.load({ openLast: false });
  return { c, ...s, done: async () => { await c.session.idle(); c.dispose(); } };
}

const statuses = (g?: TaskGraph) => Object.fromEntries((g?.nodes ?? []).map((n) => [n.id, n.status]));

describe("task graph in the Agent app", () => {
  it("plan mode proposes a graph; the person runs it, approves the review and the change applies", async () => {
    const { c, requests, done } = await make();
    c.setInteractionMode("plan");
    await c.send("make the greeting friendlier");
    await c.session.idle();
    expect(requests[0].tools?.map((t) => t.name)).toContain("submit_task_graph");
    const graphId = c.state.conv?.activeGraphId;
    expect(graphId).toMatch(/^graph/);

    await c.loadTaskGraph(graphId);
    expect(c.state.taskGraph?.title).toBe("Friendlier greeting");
    expect(statuses(c.state.taskGraph)).toEqual({ src: "pending", docs: "pending", review: "pending", apply: "pending" });

    // Nothing is applied before the person decides: reads finish, the review waits.
    await c.runTaskGraph();
    expect(statuses(c.state.taskGraph)).toEqual({ src: "done", docs: "done", review: "awaiting_decision", apply: "pending" });
    expect(c.state.taskGraphRunning).toBe(false);

    await c.decideTaskGraphNode("review", "approve");
    expect(statuses(c.state.taskGraph)).toEqual({ src: "done", docs: "done", review: "approved", apply: "done" });
    // Each node ran as its own child run of the turn that proposed the graph.
    const owner = await c.store.getRun(c.state.taskGraph!.fromRunId!);
    expect(owner?.childJobs?.map((j) => j.state).sort()).toEqual(["done", "done", "done"]);
    await done();
  });

  it("restart before approval: a new window on the same storage shows the waiting review and applies on approval without rereading", async () => {
    const first = await make();
    first.c.setInteractionMode("plan");
    await first.c.send("make the greeting friendlier");
    await first.c.session.idle();
    const convId = first.c.state.conv!.id;
    await first.c.loadTaskGraph(first.c.state.conv!.activeGraphId);
    await first.c.runTaskGraph();
    expect(statuses(first.c.state.taskGraph)).toMatchObject({ review: "awaiting_decision", apply: "pending" });
    await first.done(); // the window closes

    const c = new Controller(first.mini as never, { settings: {}, token: "t", hostUrl: "http://h", app: { id: "dev.mini.agent", version: "1" }, view: { id: "main", instance: "i2", slot: "pane" }, context: { workspace: "local:w" }, theme: "light" } as never);
    await c.load({ conversationId: convId });
    await c.loadTaskGraph(c.state.conv?.activeGraphId);
    expect(statuses(c.state.taskGraph)).toEqual({ src: "done", docs: "done", review: "awaiting_decision", apply: "pending" });
    const before = first.requests.length;
    await c.decideTaskGraphNode("review", "approve");
    expect(statuses(c.state.taskGraph)).toEqual({ src: "done", docs: "done", review: "approved", apply: "done" });
    expect(first.requests.length - before).toBe(1); // only the apply node's turn; the reads were not rerun
    await c.session.idle(); c.dispose();
  });

  it("act mode does not offer submit_task_graph", async () => {
    const { c, requests, done } = await make();
    c.setInteractionMode("act");
    await c.send("hello");
    await c.session.idle();
    expect(requests[0].tools?.map((t) => t.name)).not.toContain("submit_task_graph");
    expect(c.state.conv?.activeGraphId).toBeUndefined();
    await done();
  });
});

describe("TaskGraphCard", () => {
  const graph = (): TaskGraph => {
    const r = parseGraph(GRAPH, { now: 1, newId: (p) => `${p}_1`, fromRunId: "run_1" });
    if ("error" in r) throw new Error(r.error);
    return r.graph;
  };
  const mount = (node: preact.ComponentChild) => {
    const root = document.createElement("div"); document.body.append(root);
    act(() => render(node, root));
    return { root, buttons: (label: string) => [...root.querySelectorAll("button")].filter((b) => b.textContent?.trim() === label), unmount: () => { act(() => render(null, root)); root.remove(); } };
  };

  it("says what is running, blocked, verified and waiting on the person, and offers the matching actions", () => {
    const g = graph();
    g.nodes[0]!.status = "done";
    g.nodes[1]!.status = "error"; g.nodes[1]!.error = "Mock model refused";
    const onRetry = vi.fn(); const onRun = vi.fn();
    const m = mount(<TaskGraphCard graph={g} onRun={onRun} onRetry={onRetry} onDecide={vi.fn()} onStop={vi.fn()} />);
    try {
      const t = m.root.textContent ?? "";
      expect(t).toContain("Verified"); expect(t).toContain("Needs a retry"); expect(t).toContain("Blocked");
      expect(t).toContain("Blocked by “Read docs” (failed). Retry it to continue.");
      expect(t).toContain("Waiting on your decision: “Review the change”.");
      expect(m.buttons("Approve")).toHaveLength(0);
      act(() => m.buttons("Retry")[0]!.click());
      expect(onRetry).toHaveBeenCalledWith("docs");
      // Nothing can run: the only pending nodes are blocked.
      expect((m.buttons("Run ready steps")[0] as HTMLButtonElement).disabled).toBe(true);
    } finally { m.unmount(); }
  });

  it("offers approve and reject at the review, and stop while running", () => {
    const g = graph();
    g.nodes[0]!.status = "done"; g.nodes[1]!.status = "done"; g.nodes[2]!.status = "awaiting_decision";
    const onDecide = vi.fn();
    const m = mount(<TaskGraphCard graph={g} onDecide={onDecide} onRun={vi.fn()} onStop={vi.fn()} />);
    try {
      expect(m.root.textContent).toContain("Needs your decision");
      act(() => m.buttons("Reject")[0]!.click());
      expect(onDecide).toHaveBeenCalledWith("review", "reject");
    } finally { m.unmount(); }
    const onStop = vi.fn();
    const r = mount(<TaskGraphCard graph={graph()} running onStop={onStop} onRun={vi.fn()} />);
    try {
      expect(r.buttons("Run ready steps")).toHaveLength(0);
      act(() => r.buttons("Stop")[0]!.click());
      expect(onStop).toHaveBeenCalled();
    } finally { r.unmount(); }
  });
});
