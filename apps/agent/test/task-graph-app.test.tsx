// @vitest-environment happy-dom
// Prompt 23 in the app: a plan-mode chat proposes a task graph (submit_task_graph), the Plan tab shows it, and the
// person runs it, approves the review node and sees the change applied. Real Controller, UI platform and session;
// stub Mini with a scripted mock model (no provider, no network).
import { appendFile, mkdtemp, readFile, rm } from "node:fs/promises";
import { createHash } from "node:crypto";
import { guardedHostFixture } from "../../../tools/e2e/guarded-host-fixture";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { render } from "preact";
import { act } from "preact/test-utils";
import { describe, expect, it, vi } from "vitest";
import type { CompleteRequest, ModelChunk, Run } from "../src/core/types";
import { claimGraph, editIdleGraph, GRAPH_STALE_MS, K_GRAPH, observeGraphProgress, parseGraph, parkGraphForHandoff, retryNode, returnGraphToReview, type TaskGraph } from "../src/core/task-graph";
import { Inspector } from "../src/ui/Inspector";
import { GraphProgressSenderReview } from "../src/ui/GraphProgressSenderReview";
import { Controller } from "../src/ui/controller";
import { TaskGraphCard } from "../src/ui/TaskGraphCard";
import { SavedAgentProgress } from "../src/ui/SavedAgentProgress";

it("checks the checkpoint ID edited just before the saved-status submit", async () => {
  const root = document.body.appendChild(document.createElement("div"));
  const read = vi.fn().mockRejectedValue(new Error("Fixture checkpoint unavailable"));
  const c = { mini: { on: () => () => {} }, canPreviewTaskGraphProgress: () => true,
    readSavedAgentProgress: read } as unknown as Controller;
  const first = `agp_${"a".repeat(32)}`, second = `agp_${"b".repeat(32)}`;
  try {
    await act(() => render(<SavedAgentProgress c={c} />, root));
    const form = need(root.querySelector("form"), "checkpoint form");
    const field = need(root.querySelector("input"), "checkpoint input");
    const change = (id: string) => {
      field.value = id;
      field.dispatchEvent(new Event("input", { bubbles: true }));
    };
    const submit = () => form.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
    await act(() => change(first));
    await act(() => { change(second); submit(); submit(); });
    expect(read.mock.calls).toEqual([[second]]);
    await act(() => { change("invalid"); submit(); });
    expect(read.mock.calls).toEqual([[second]]);
  } finally {
    await act(() => render(null, root));
    root.remove();
  }
});

it("retires the old Agent checkpoint revocation control as soon as the ID changes", async () => {
  const root = document.body.appendChild(document.createElement("div"));
  const read = vi.fn().mockRejectedValue(new Error("Fixture checkpoint unavailable"));
  const revocation = vi.fn().mockResolvedValue(true);
  const c = { mini: { on: () => () => {} }, canPreviewTaskGraphProgress: () => true,
    readSavedAgentProgress: read, checkAgentProgressRevocation: revocation } as unknown as Controller;
  const first = `agp_${"a".repeat(32)}`, second = `agp_${"b".repeat(32)}`;
  const revokeCheck = () => [...root.querySelectorAll("button")].find(b => b.textContent === "If you shared it, check revocation");
  try {
    await act(() => render(<SavedAgentProgress c={c} />, root));
    const form = need(root.querySelector("form"), "checkpoint form");
    const field = need(root.querySelector("input"), "checkpoint input");
    const change = (id: string) => {
      field.value = id;
      field.dispatchEvent(new Event("input", { bubbles: true }));
    };
    const submit = () => form.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
    await act(() => { change(first); submit(); });
    await vi.waitFor(() => expect(revokeCheck()?.disabled).toBe(false));
    const old = need(revokeCheck(), "old revocation check");
    await act(() => { change(second); old.click(); });
    expect(revocation).not.toHaveBeenCalled();
    await act(() => { submit(); });
    await vi.waitFor(() => expect(revokeCheck()?.disabled).toBe(false));
    await act(() => need(revokeCheck(), "new revocation check").click());
    expect(revocation.mock.calls.map(([id]) => id)).toEqual([second]);
  } finally {
    await act(() => render(null, root));
    root.remove();
  }
});

it("does not fall back to copying progress checkpoint instructions after the workspace changes", async () => {
  const root = document.createElement("div");
  document.body.append(root);
  let onContext!: () => void;
  let reject!: (error: Error) => void;
  const writeText = vi.fn().mockImplementationOnce(() => new Promise((_resolve, no) => { reject = no; })).mockResolvedValue(undefined);
  const fallback = vi.fn(() => true);
  const oldClipboard = Object.getOwnPropertyDescriptor(navigator, "clipboard");
  const oldExec = Object.getOwnPropertyDescriptor(document, "execCommand");
  Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText } });
  Object.defineProperty(document, "execCommand", { configurable: true, value: fallback });
  const checkAgentProgressSend = vi.fn().mockResolvedValueOnce("agp_first").mockResolvedValueOnce("agp_second");
  const c = {
    mini: { on: (_event: string, fn: () => void) => { onContext = fn; return () => {}; } },
    canPreviewTaskGraphProgress: () => true,
    hasPendingAgentProgressSend: async () => true,
    checkAgentProgressSend,
  } as unknown as Controller;
  const press = async (label: string) => {
    const control = () => [...root.querySelectorAll("button")].find(b => b.textContent?.trim() === label);
    await vi.waitFor(() => expect(control()?.disabled).toBe(false));
    await act(async () => { control()?.click(); });
  };
  try {
    await act(() => render(<GraphProgressSenderReview c={c} />, root));
    await press("Check sent progress");
    await press("Copy checkpoint instructions");
    expect(writeText).toHaveBeenCalledWith(expect.stringContaining("agp_first"));
    await act(async () => { onContext(); reject(new Error("Clipboard refused the old attempt")); });
    expect(fallback).not.toHaveBeenCalled();
    expect(root.textContent).not.toContain("Checkpoint instructions copied");
    await press("Check sent progress");
    expect(root.textContent).not.toContain("Checkpoint instructions copied");
    await press("Copy checkpoint instructions");
    expect(writeText).toHaveBeenLastCalledWith(expect.stringContaining("agp_second"));
    expect(root.textContent).toContain("Checkpoint instructions copied");
  } finally {
    render(null, root); root.remove();
    if (oldClipboard) Object.defineProperty(navigator, "clipboard", oldClipboard); else Reflect.deleteProperty(navigator, "clipboard");
    if (oldExec) Object.defineProperty(document, "execCommand", oldExec); else Reflect.deleteProperty(document, "execCommand");
  }
});

type ProgressCapArgs = { expectedContext?: unknown; share: { requestKey: string; toUserId: string; observedAt: number; status: string }; requestKey?: string };

function need<T>(v: T | null | undefined, what: string): T {
  if (v == null) throw new Error(`missing ${what}`);
  return v;
}

const GRAPH = {
  title: "Friendlier greeting",
  nodes: [
    { id: "src", title: "Read source", kind: "read", task: "Read src/greet.ts." },
    { id: "docs", title: "Read docs", kind: "read", task: "Read README.md." },
    { id: "review", title: "Review the change", kind: "review", task: "Approve the greeting change.", dependsOn: ["src", "docs"] },
    { id: "apply", title: "Apply the change", kind: "apply", task: "Rewrite the greeting.", dependsOn: ["review"] },
  ],
};

const INDEPENDENT_READ = {
  ...GRAPH, nodes: GRAPH.nodes.map(node => node.id === "review" ? { ...node, dependsOn:["src"] } : node),
};
const isDocsWorker = (req: CompleteRequest) => JSON.stringify(req.messages.at(-1)).includes("Read README.md.");

function stub(script: (req: CompleteRequest) => ModelChunk[]) {
  const kv = new Map<string, unknown>();
  const requests: CompleteRequest[] = [];
  const beforeModel = { fn: undefined as (() => Promise<void>) | undefined };
  const beforeGet = { fn: undefined as ((key: string) => Promise<void>) | undefined };
  const beforeSet = { fn: undefined as ((key: string, value: unknown) => Promise<void>) | undefined };
  const mini = {
    context: { workspace: "local:w" },
    settings: {},
    on: () => () => undefined,
    activeInterval: (fn: () => void, ms: number) => { const timer = setInterval(fn, ms); return () => clearInterval(timer); },
    kv: {
      get: async (k: string) => { const value = structuredClone(kv.get(k)); await beforeGet.fn?.(k); return value; },
      set: async (k: string, v: unknown) => { await beforeSet.fn?.(k, v); kv.set(k, structuredClone(v)); },
      delete: async (k: string) => void kv.delete(k),
    },
    model: { models: async () => [{ id: "m1", provider: "p", default: true }] },
    cap: async (c: string, op: string, arg?: any) => {
      if (c === "storage.kv" && op === "compareExchange") {
        if (beforeSet.fn && arg.replacement.present) await beforeSet.fn(arg.key, arg.replacement.value);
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
      await beforeModel.fn?.();
      yield* script(req);
    },
    actions: { list: async () => [] },
    ui: { setTitle() {}, island() {}, openView() {} },
    invoke: async () => ({ status: "ok", output: {} }),
  };
  return { mini, requests, kv, beforeGet, beforeSet, beforeModel };
}

const endTurn: ModelChunk = { type: "done", stopReason: "end_turn", usage: { inputTokens: 1, outputTokens: 1 } };

async function make(graph = GRAPH, beforeWorker?: (req: CompleteRequest) => void, bind?: (mini: ReturnType<typeof stub>["mini"]) => void) {
  let proposed = false;
  const s = stub((req) => {
    // The chat turn: propose the graph once, then end. Every node's own turn just reports back.
    if (req.tools?.some((t) => t.name === "submit_task_graph") && !proposed) {
      proposed = true;
      return [{ type: "tool_use", id: "g1", name: "submit_task_graph", input: graph }, { type: "done", stopReason: "tool_use", usage: { inputTokens: 1, outputTokens: 1 } }];
    }
    beforeWorker?.(req);
    return [{ type: "text", text: "Checked; nothing to change." }, endTurn];
  });
  bind?.(s.mini);
  const c = new Controller(s.mini as never, { settings: {}, token: "t", hostUrl: "http://h", app: { id: "dev.mini.agent", version: "1" }, view: { id: "main", instance: "i", slot: "pane" }, context: s.mini.context, theme: "light" } as never);
  await c.load({ openLast: false });
  return { c, ...s, nextProposal: () => { proposed = false; }, done: async () => { await c.session.idle(); await c.dispose(); } };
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

  it("parks the exact review across panes and reopening, with no model call until explicit approval", async () => {
    const f = await make();
    const { c, kv, requests } = f;
    const pane = (instance: string) => new Controller(f.mini as never, {
      settings: {}, token: "t", hostUrl: "http://h", app: { id: "dev.mini.agent", version: "1" },
      view: { id: "main", instance, slot: "pane" }, context: { workspace: "local:w" }, theme: "light",
    } as never);
    let observer: Controller | undefined, reopened: Controller | undefined;
    const panel = document.createElement("div");
    document.body.append(panel);
    try {
      c.setInteractionMode("plan");
      await c.send("Make the greeting friendlier");
      await c.session.idle();
      const chat = c.state.conv;
      if (!chat?.activeGraphId) throw new Error("No proposed plan");
      const id = chat.activeGraphId;
      await c.loadTaskGraph(id);
      await c.runTaskGraph();
      const graph = c.state.taskGraph;
      if (!graph) throw new Error("No loaded plan");
      const before = requests.length;
      observer = pane("second");
      await observer.load({ conversationId: chat.id });
      await observer.loadTaskGraph(id);

      let parkedCall: Promise<void> | undefined;
      await act(async () => { render(<TaskGraphCard graph={graph} onDecide={() => {}}
        onPark={(node) => { parkedCall = c.parkTaskGraphForHandoff(graph, node); }} />, panel); });
      const parkButton = [...panel.querySelectorAll("button")].find((b) => b.textContent === "Park for handoff");
      expect(parkButton).toBeDefined();
      await act(async () => { parkButton?.click(); await parkedCall; });
      expect(parkedCall).toBeDefined();
      const saved = kv.get(K_GRAPH(id)) as TaskGraph;
      expect(saved.handoffDraft?.reviewId).toBe("review");
      expect(saved.nodes).toEqual(graph.nodes);
      expect(saved.owner).toBeUndefined();
      await act(async () => { render(<TaskGraphCard graph={saved} onDecide={() => {}} />, panel); });
      expect(panel.textContent).toContain("Nothing has been sent");
      expect([...panel.querySelectorAll("button")].find((b) => b.textContent === "Approve")?.disabled).toBe(true);
      // The other view still displays an old, unparked copy when these actions are attempted.
      await expect(observer.decideTaskGraphNode("review", "approve")).rejects.toThrow(/parked/);
      await expect(observer.runTaskGraph()).rejects.toThrow(/parked/);
      expect(requests).toHaveLength(before);

      c.dispose();
      reopened = pane("reopened");
      await reopened.load({ conversationId: chat.id });
      await reopened.loadTaskGraph(id);
      const again = reopened.state.taskGraph?.handoffDraft;
      if (!again) throw new Error("Draft did not survive reopen");
      expect(again).toEqual(saved.handoffDraft);
      expect(statuses(reopened.state.taskGraph)).toEqual({ src: "done", docs: "done", review: "awaiting_decision", apply: "pending" });
      await reopened.returnTaskGraphToReview(id, again.id);
      expect(reopened.state.taskGraph?.handoffDraft).toBeUndefined();
      expect(statuses(reopened.state.taskGraph).review).toBe("awaiting_decision");
      expect(requests).toHaveLength(before);
      await reopened.decideTaskGraphNode("review", "approve");
      expect(requests).toHaveLength(before + 1);
      expect(statuses(reopened.state.taskGraph).apply).toBe("done");
    } finally { render(null, panel); panel.remove(); observer?.dispose(); reopened?.dispose(); await f.done(); }
  });

  it("does not let an older passive graph refresh undo the displayed park", async () => {
    const { c, kv, beforeGet, requests, done } = await make();
    let release = () => {};
    let refresh: Promise<void> | undefined;
    const panel = document.createElement("div");
    try {
      c.setInteractionMode("plan");
      await c.send("Prepare a harmless greeting change");
      await c.session.idle();
      const id = c.state.conv?.activeGraphId;
      if (!id) throw new Error("No proposed graph");
      await c.loadTaskGraph(id);
      await c.runTaskGraph();
      const shown = need(c.state.taskGraph, "task graph");
      const admissions = requests.length;
      let read = () => {};
      const didRead = new Promise<void>(resolve => { read = resolve; });
      const oldReply = new Promise<void>(resolve => { release = resolve; });
      beforeGet.fn = async key => {
        if (key !== K_GRAPH(id)) return;
        beforeGet.fn = undefined;
        read();
        await oldReply;
      };
      refresh = c.loadTaskGraph(id, { readOnly: true });
      await didRead;
      await c.parkTaskGraphForHandoff(shown, "review");
      const parked = structuredClone(kv.get(K_GRAPH(id)) as TaskGraph);
      expect(parked.handoffDraft?.reviewId).toBe("review");

      release();
      await refresh;
      await act(async () => render(<TaskGraphCard graph={need(c.state.taskGraph, "task graph")} onDecide={() => {}} />, panel));
      expect(panel.textContent).toContain("Parked for handoff");
      expect([...panel.querySelectorAll("button")].find(b => b.textContent === "Approve")?.disabled).toBe(true);
      expect(c.state.taskGraph).toEqual(parked);
      expect(kv.get(K_GRAPH(id))).toEqual(parked);
      expect(requests).toHaveLength(admissions);
    } finally {
      release();
      await refresh;
      act(() => render(null, panel));
      await done();
    }
  });

  it("races a park against a runner and refuses a stale attempt to clear a newer draft", async () => {
    const f = await make();
    const { c, requests } = f;
    try {
      c.setInteractionMode("plan");
      await c.send("Make the greeting friendlier");
      await c.session.idle();
      await c.loadTaskGraph(c.state.conv?.activeGraphId);
      await c.runTaskGraph();
      const graph = c.state.taskGraph;
      if (!graph) throw new Error("No plan");
      const before = requests.length;
      const [park, claim] = await Promise.allSettled([
        parkGraphForHandoff(c.store.kv, graph, "review", "first-draft", 10),
        claimGraph(c.store.kv, graph.id, "other-runner", 10),
      ]);
      expect([park.status, claim.status].filter((s) => s === "fulfilled")).toHaveLength(1);
      // If the runner won the race, its owner record must be kept and no draft may be created.
      if (claim.status === "fulfilled") {
        const saved = await c.store.kv.get<TaskGraph>(K_GRAPH(graph.id));
        expect(saved?.owner?.token).toBe("other-runner");
        expect(saved?.handoffDraft).toBeUndefined();
        return;
      }
      const restored = await returnGraphToReview(c.store.kv, graph.id, "first-draft", 11);
      await parkGraphForHandoff(c.store.kv, restored, "review", "second-draft", 12);
      await expect(returnGraphToReview(c.store.kv, graph.id, "first-draft", 13)).rejects.toThrow(/changed/);
      expect((await c.store.kv.get<TaskGraph>(K_GRAPH(graph.id)))?.handoffDraft?.id).toBe("second-draft");
      expect(requests).toHaveLength(before);
    } finally { await f.done(); }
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

  it("does not run another chat's graph when approval storage finishes after switching chats", async () => {
    const { c, requests, beforeSet, nextProposal, done } = await make();
    const propose = async (text: string) => {
      c.setInteractionMode("plan");
      await c.send(text);
      await c.session.idle();
      const conv = c.state.conv;
      if (!conv?.activeGraphId) throw new Error("No proposed graph");
      return { chat: conv.id, graph: conv.activeGraphId };
    };
    try {
      const a = await propose("Prepare the first change");
      await c.loadTaskGraph(a.graph);
      await c.runTaskGraph();
      expect(statuses(c.state.taskGraph).review).toBe("awaiting_decision");
      c.newChat();
      nextProposal();
      const b = await propose("Prepare an unrelated change");
      expect(b.graph).not.toBe(a.graph);
      expect(await c.open(a.chat)).toBe(true);
      await c.loadTaskGraph(a.graph);

      let release = () => {};
      let entered = () => {};
      const held = new Promise<void>((resolve) => { release = resolve; });
      const waiting = new Promise<void>((resolve) => { entered = resolve; });
      beforeSet.fn = async (key) => { if (key === `task-graph:${a.graph}`) { entered(); await held; } };
      const decision = c.decideTaskGraphNode("review", "approve");
      try {
        await Promise.race([waiting, decision.then(() => { throw new Error("Decision did not reach storage"); })]);
        expect(await c.open(b.chat)).toBe(true);
        await c.loadTaskGraph(b.graph);
        const before = requests.length;
        release();
        await decision;
        expect(requests).toHaveLength(before);
        expect(statuses(c.state.taskGraph)).toEqual({ src: "pending", docs: "pending", review: "pending", apply: "pending" });
      } finally { release(); await decision.catch(() => undefined); beforeSet.fn = undefined; }

      expect(await c.open(a.chat)).toBe(true);
      await c.loadTaskGraph(a.graph);
      expect(statuses(c.state.taskGraph)).toEqual({ src: "done", docs: "done", review: "approved", apply: "pending" });
      const before = requests.length;
      await c.runTaskGraph();
      expect(requests).toHaveLength(before + 1);
      expect(statuses(c.state.taskGraph).apply).toBe("done");
    } finally { await done(); }
  });

  it("rejects a stale approval after another pane retries part of the displayed graph", async () => {
    let failDocs = true;
    const f = await make(INDEPENDENT_READ, req => {
      if (failDocs && isDocsWorker(req)) throw new Error("Fixture docs worker failed once.");
    });
    const { c, mini, requests, done } = f;
    const other = new Controller(mini as never, {
      settings:{}, token:"fixture", hostUrl:"http://fixture", app:{ id:"dev.mini.agent", version:"1" },
      view:{ id:"main", instance:"other", slot:"pane" }, context:{ workspace:"local:w" }, theme:"light",
    } as never);
    try {
      c.setInteractionMode("plan");
      await c.send("Prepare a harmless greeting change");
      await c.session.idle();
      const conv = need(c.state.conv, "conversation");
      const id = need(conv.activeGraphId, "active graph id");
      await c.loadTaskGraph(id);
      await c.runTaskGraph();
      expect(statuses(c.state.taskGraph)).toMatchObject({ docs:"error", review:"awaiting_decision", apply:"pending" });
      await other.load({ openLast:false });
      expect(await other.open(conv.id)).toBe(true);
      await other.loadTaskGraph(id);
      failDocs = false;
      await other.retryTaskGraphNode("docs");
      expect(statuses(other.state.taskGraph)).toMatchObject({ docs:"done", review:"awaiting_decision", apply:"pending" });
      expect(statuses(c.state.taskGraph).docs).toBe("error");
      const before = requests.length;
      await expect(c.decideTaskGraphNode("review", "approve")).rejects.toThrow(/plan changed/i);
      await expect(c.runTaskGraph()).rejects.toThrow(/plan changed/i);
      expect(requests).toHaveLength(before);
      await c.loadTaskGraph(id);
      expect(statuses(c.state.taskGraph)).toMatchObject({ docs:"done", review:"awaiting_decision", apply:"pending" });
      await c.decideTaskGraphNode("review", "approve");
      expect(requests).toHaveLength(before + 1);
      expect(statuses(c.state.taskGraph)).toMatchObject({ docs:"done", review:"approved", apply:"done" });
    } finally {
      await other.session.idle();
      other.dispose();
      await done();
    }
  });

  it("does not admit a worker when the approved graph changes before the owner is claimed", async () => {
    const f = await make(INDEPENDENT_READ, req => {
      if (isDocsWorker(req)) throw new Error("Fixture docs worker failed.");
    });
    const { c, requests, beforeSet, done } = f;
    let release = () => {};
    let entered = () => {};
    const held = new Promise<void>(resolve => { release = resolve; });
    const claimAttempted = new Promise<void>(resolve => { entered = resolve; });
    let approval: Promise<void> | undefined;
    try {
      c.setInteractionMode("plan");
      await c.send("Prepare a harmless greeting change");
      await c.session.idle();
      const id = need(need(c.state.conv, "conversation").activeGraphId, "active graph id");
      await c.loadTaskGraph(id);
      await c.runTaskGraph();
      expect(statuses(c.state.taskGraph)).toMatchObject({ docs:"error", review:"awaiting_decision", apply:"pending" });

      beforeSet.fn = async (key, replacement) => {
        if (key !== K_GRAPH(id) || !(replacement as TaskGraph)?.owner) return;
        beforeSet.fn = undefined; // Pause only this pane's first compare-and-set claim.
        entered();
        await held;
      };
      const before = requests.length;
      approval = c.decideTaskGraphNode("review", "approve");
      await Promise.race([claimAttempted, approval.then(() => { throw new Error("No owner claim reached storage"); })]);
      const approved = need(c.state.taskGraph, "task graph");
      expect(statuses(approved).review).toBe("approved");
      await editIdleGraph(c.store.kv, id, graph => retryNode(graph, "docs"), Date.now(), approved);
      release();
      await expect(approval).rejects.toThrow(/plan changed/i);
      expect(requests).toHaveLength(before);
      expect(statuses(c.state.taskGraph)).toMatchObject({ docs:"pending", review:"approved", apply:"pending" });
      expect(c.state.taskGraph?.owner).toBeUndefined();
    } finally {
      release();
      await approval?.catch(() => undefined);
      await done();
    }
  });

  it("a second pane observes an active graph without rewriting it or issuing more turns", async () => {
    const f = await make();
    const { c, kv, beforeModel, requests } = f;
    let release = () => {};
    let run: Promise<void> | undefined;
    let observer: Controller | undefined;
    try {
      c.setInteractionMode("plan");
      await c.send("Prepare a harmless greeting change");
      await c.session.idle();
      const conv = c.state.conv;
      if (!conv?.activeGraphId) throw new Error("No proposed graph");
      const id = conv.activeGraphId;
      const hold = new Promise<void>((resolve) => { release = resolve; });
      beforeModel.fn = () => hold;
      await c.loadTaskGraph(id);
      run = c.runTaskGraph();
      await vi.waitFor(() => expect(statuses(kv.get(`task-graph:${id}`) as TaskGraph).src).toBe("running"));
      observer = new Controller(f.mini as never, { settings: {}, token: "t", hostUrl: "http://h", app: { id: "dev.mini.agent", version: "1" }, view: { id: "main", instance: "observer", slot: "pane" }, context: { workspace: "local:w" }, theme: "light" } as never);
      await observer.load({ conversationId: conv.id });
      await observer.loadTaskGraph(id);
      expect(statuses(observer.state.taskGraph).src).toBe("running");
      expect(statuses(kv.get(`task-graph:${id}`) as TaskGraph).src).toBe("running");
      await expect(observer.runTaskGraph()).rejects.toThrow(/another pane/i);
      expect(c.state.taskGraphRunning).toBe(true);
      release();
      await run;
      await observer.loadTaskGraph(id);
      expect(statuses(observer.state.taskGraph)).toEqual({ src: "done", docs: "done", review: "awaiting_decision", apply: "pending" });
      expect(requests.filter((r) => r.tools?.some((t) => t.name === "submit_task_graph")).length).toBeLessThan(requests.length);
      expect((await c.store.getRun(need(need(c.state.taskGraph, "task graph").fromRunId, "from-run id")))?.childJobs).toHaveLength(2);
    } finally {
      release();
      await run;
      await observer?.dispose();
      await f.done();
    }
  });

  it("an already-open Plan follows another pane from idle through ownership to review", async () => {
    const binary = process.env.MINI_P82_OBSERVER_HOST;
    if (binary && (!/^[a-f0-9]{64}$/.test(process.env.MINI_P82_OBSERVER_AGENT_SHA ?? "") ||
        createHash("sha256").update(await readFile(binary)).digest("hex") !== process.env.MINI_P82_OBSERVER_HOST_SHA)) {
      throw new Error("Expected the pinned disposable Agent observer fixture.");
    }
    const appId = "dev.mini.agent";
    const fixture = binary ? await guardedHostFixture(binary, appId, (code, message, status) =>
      Object.assign(new Error(message), { code, status })) : undefined;
    const observeWrites: string[] = [];
    const storageCalls = new Set<Promise<unknown>>();
    let bind: ((mini: ReturnType<typeof stub>["mini"], observer?: boolean) => void) | undefined;
    let f: Awaited<ReturnType<typeof make>> | undefined;
    const root = document.createElement("div");
    document.body.append(root);
    let release = () => {};
    let run: Promise<void> | undefined;
    let observer: Controller | undefined;
    let unsubscribe: (() => void) | undefined;
    try {
      if (fixture) {
        const runtime = await fixture.open();
        const { active } = await runtime.shell("GET", "/contexts");
        if (!active?.workspace?.startsWith("local:")) throw new Error("Expected a private local fixture workspace.");
        const installed = await runtime.shell("POST", "/apps/install", { source: { kind: "catalog", from: "local", packageId: appId }, trustFirstParty: true });
        if (installed.status === "review") {
          await runtime.shell("POST", "/apps/install/confirm", { reviewId: installed.review.id, grants: ["storage.kv"] });
        }
        expect(await runtime.shell("GET", `/apps/${appId}`)).toMatchObject({ id: appId, firstParty: true, enabled: true,
          sha256: process.env.MINI_P82_OBSERVER_AGENT_SHA });
        bind = (mini, observing = false) => {
          mini.context.workspace = active.workspace;
          const capability = mini.cap;
          const call = <T,>(op: string, arg: { key?: string; [name: string]: unknown }) => {
            if (observing && ["set", "delete", "compareExchange"].includes(op) && arg.key?.startsWith("task-graph:")) observeWrites.push(op);
            const result = runtime.appRequest<T>("POST", `/cap/storage.kv/${op}`, { ...arg, expectedWorkspace: active.workspace });
            storageCalls.add(result);
            return result.finally(() => storageCalls.delete(result));
          };
          mini.kv.get = async key => (await call<{ value?: unknown }>("getGuarded", { key })).value ?? undefined;
          mini.kv.set = async (key, value) => { await call("set", { key, value }); };
          mini.kv.delete = async key => { await call("delete", { key }); };
          mini.cap = (c, op, arg) => c === "storage.kv" ? call(op, arg) : capability(c, op, arg);
        };
      }
      f = await make(GRAPH, undefined, bind);
      const { c, beforeModel, requests } = f;
      c.setInteractionMode("plan");
      await c.send("Prepare a harmless greeting change");
      await c.session.idle();
      const conv = c.state.conv;
      if (!conv?.activeGraphId) throw new Error("No proposed graph");
      const id = conv.activeGraphId;
      const hold = new Promise<void>((resolve) => { release = resolve; });
      beforeModel.fn = () => hold;
      await c.loadTaskGraph(id);
      const viewer = bind ? stub(() => { throw new Error("Listening to a plan must not call a model."); }) : f;
      bind?.(viewer.mini, true);
      const second = new Controller(viewer.mini as never, { settings: {}, token: "t", hostUrl: "http://h", app: { id: "dev.mini.agent", version: "1" }, view: { id: "main", instance: "observer", slot: "pane" }, context: viewer.mini.context, theme: "light" } as never);
      observer = second;
      await second.load({ conversationId: conv.id });
      second.set({ inspectorOpen: true, inspectorTab: "plan" });
      const view = () => render(<Inspector c={second} s={second.state} />, root);
      const button = (label: string) => [...root.querySelectorAll("button")].find((b) => b.textContent?.trim() === label);
      unsubscribe = second.subscribe(view);
      await act(async () => view());
      await vi.waitFor(() => expect(button("Run ready steps")?.disabled).toBe(false));

      const before = requests.length;
      run = c.runTaskGraph();
      await vi.waitFor(async () => expect(statuses(await viewer.mini.kv.get(K_GRAPH(id)) as TaskGraph).src).toBe("running"));
      await vi.waitFor(() => expect(root.textContent).toContain("Running in another pane."), { timeout: 2800 });
      expect(button("Run ready steps")?.disabled).toBe(true);
      expect(button("Stop")).toBeUndefined();
      release();
      await run;
      await vi.waitFor(() => expect(button("Approve")?.disabled).toBe(false), { timeout: 2800 });
      expect(root.textContent).not.toContain("Running in another pane.");
      expect(statuses(second.state.taskGraph)).toEqual({ src: "done", docs: "done", review: "awaiting_decision", apply: "pending" });
      expect(requests.length - before).toBe(2);
      if (bind) {
        expect(observeWrites).toEqual([]);
        expect(viewer.requests).toEqual([]);
        const saved = await viewer.mini.kv.get(K_GRAPH(id)) as TaskGraph;
        expect(saved.owner).toBeUndefined();
        expect(saved.nodes.find(n => n.id === "apply")?.attempts).toBe(0);
        expect(saved.nodes.filter(n => n.kind === "read").map(n => n.attempts)).toEqual([1, 1]);
      }
    } finally {
      unsubscribe?.();
      act(() => render(null, root)); root.remove();
      release();
      try {
        await run;
      } finally {
        await observer?.dispose();
        await f?.done();
        while (storageCalls.size) await Promise.allSettled([...storageCalls]);
        await fixture?.close();
      }
    }
  }, 15_000);

  it("persists the plan reservation before handing read steps to workers", async () => {
    const f = await make();
    const { c, beforeSet, requests, kv } = f;
    let release = () => {};
    let running: Promise<void> | undefined;
    try {
      c.setInteractionMode("plan");
      await c.send("Prepare a harmless greeting change");
      await c.session.idle();
      const id = c.state.conv?.activeGraphId;
      if (!id) throw new Error("No plan");
      await c.loadTaskGraph(id);
      const owner = c.state.taskGraph?.fromRunId;
      if (!owner) throw new Error("No proposing run");
      let reserveStarted = false;
      const held = new Promise<void>((resolve) => { release = resolve; });
      beforeSet.fn = async (key, value) => {
        if (key === `task-graph:${id}` && (value as TaskGraph)?.nodes.some((n) => n.status === "running")) {
          reserveStarted = true;
          await held;
        }
      };
      const before = requests.length;
      running = c.runTaskGraph();
      await vi.waitFor(() => expect(reserveStarted).toBe(true));
      expect(statuses(kv.get(`task-graph:${id}`) as TaskGraph).src).toBe("pending");
      expect((await c.store.getRun(owner))?.childJobs ?? []).toHaveLength(0);
      expect(requests.length).toBe(before);
      release();
      await running;
      expect(requests.length - before).toBe(2);
      expect(statuses(c.state.taskGraph)).toEqual({ src: "done", docs: "done", review: "awaiting_decision", apply: "pending" });
    } finally {
      release();
      await running?.catch(() => undefined);
      beforeSet.fn = undefined;
      await f.done();
    }
  });

  it("does not dispatch or release ownership when the reservation write is refused", async () => {
    const f = await make();
    const { c, beforeSet, requests, kv } = f;
    try {
      c.setInteractionMode("plan");
      await c.send("Prepare a harmless greeting change");
      await c.session.idle();
      const id = c.state.conv?.activeGraphId;
      if (!id) throw new Error("No plan");
      await c.loadTaskGraph(id);
      const owner = c.state.taskGraph?.fromRunId;
      if (!owner) throw new Error("No proposing run");
      beforeSet.fn = async (key, value) => {
        if (key === `task-graph:${id}` && (value as TaskGraph)?.nodes.some((n) => n.status === "running")) {
          throw new Error("Fixture refused the reservation write");
        }
      };
      const before = requests.length;
      await expect(c.runTaskGraph()).rejects.toThrow("Fixture refused");
      expect(requests.length).toBe(before);
      expect((await c.store.getRun(owner))?.childJobs ?? []).toEqual([]);
      const pending = kv.get(`task-graph:${id}`) as TaskGraph;
      expect(pending.owner?.token).toBeTruthy();
      expect(statuses(pending).src).toBe("pending");
    } finally {
      beforeSet.fn = undefined;
      await f.done();
    }
  });

  it.each([false, true])("checks durable worker evidence without starting or unlocking the plan (owner expired: %s)", async expired => {
    const { c, kv, requests, done } = await make();
    const root = document.createElement("div");
    document.body.append(root);
    try {
      c.setInteractionMode("plan");
      await c.send("Prepare the fixture change");
      await c.session.idle();
      const id = c.state.conv?.activeGraphId;
      if (!id) throw new Error("No task graph");
      await c.loadTaskGraph(id);
      await c.runTaskGraph();
      const g = c.state.taskGraph;
      if (!g) throw new Error("No graph after reads");
      const record = structuredClone(g);
      if (expired) record.owner = { token: "closed-fixture-pane", heartbeatAt: Date.now() - 60_000 };
      else {
        delete record.owner;
        need(record.nodes.find(n => n.id === "apply"), "apply node").status = "outcome_unknown";
        need(record.nodes.find(n => n.id === "review"), "review node").status = "approved";
      }
      kv.set(`task-graph:${id}`, record);
      await c.loadTaskGraph(id);
      const stale = c.state.taskGraph;
      if (!stale) throw new Error("No interrupted graph");
      const before = requests.length;
      await act(async () => { render(<TaskGraphCard graph={stale} onRun={() => void c.runTaskGraph()} onInspect={() => c.inspectTaskGraph(id)} />, root); });
      const check = [...root.querySelectorAll("button")].find((b) => b.textContent === "Check what ran");
      if (!check) throw new Error("Missing recovery check");
      await act(async () => { check.click(); });
      await vi.waitFor(() => expect(root.textContent).toContain("Read source: Worker reported completion."));
      expect(root.textContent).toContain(expired ? "Apply the change: No start was recorded." : "Apply the change: Outcome unknown.");
      expect(root.textContent).toContain("Worker status does not confirm what changed");
      const run = [...root.querySelectorAll("button")].find((b) => b.textContent === "Run ready steps");
      expect(run?.disabled).toBe(true);
      expect(requests).toHaveLength(before);
      expect(kv.get(`task-graph:${id}`)).toEqual(record);
    } finally {
      render(null, root); root.remove();
      await done();
    }
  });

  it.each(["account", "project"] as const)("discards a recovery check after the open %s changes", async (field) => {
    const { c, mini, kv, beforeGet, requests, done } = await make();
    let resume = () => {};
    let entered = () => {};
    const held = new Promise<void>((resolve) => { resume = resolve; });
    const started = new Promise<void>((resolve) => { entered = resolve; });
    try {
      const scope = { workspace: mini.context.workspace, account: "fixture-a", project: "fixture-p" };
      mini.context = scope;
      c.setInteractionMode("plan");
      await c.send("Prepare the fixture change");
      await c.session.idle();
      const id = c.state.conv?.activeGraphId;
      if (!id) throw new Error("No plan");
      await c.loadTaskGraph(id);
      const record = c.state.taskGraph;
      if (!record) throw new Error("No loaded plan");
      const expired = { ...record, owner: { token: "closed-fixture-pane", heartbeatAt: Date.now() - GRAPH_STALE_MS - 1 } };
      kv.set(K_GRAPH(id), expired);
      await c.loadTaskGraph(id, { readOnly: true });
      const before = structuredClone(kv);
      const count = requests.length;
      beforeGet.fn = async (key) => {
        if (key !== K_GRAPH(id)) return;
        entered();
        await held;
      };
      const result = c.inspectTaskGraph(id).then(value => ({ value }), (error: unknown) => ({ error }));
      await started;
      mini.context = { ...scope, [field]: "another-scope" };
      resume();
      expect(await result).toEqual({ error: new Error("The open plan changed.") });
      expect(kv).toEqual(before);
      expect(requests).toHaveLength(count);
    } finally {
      resume();
      beforeGet.fn = undefined;
      await done();
    }
  });

  it("reports uncertain progress for a lost running apply without a completion claim", () => {
    const now = 1_000_000;
    const parsed = parseGraph(GRAPH, { now, newId: () => "fixture-graph" });
    if (!("graph" in parsed)) throw new Error(parsed.error);
    const graph = parsed.graph;
    const apply = graph.nodes.find(node => node.kind === "apply");
    if (!apply) throw new Error("Missing synthetic apply");
    apply.status = "running";
    graph.owner = { token: "fixture-private-owner", heartbeatAt: now };
    expect(observeGraphProgress(graph, now)).toEqual({status:"running", observedAt:now});
    const later = now + GRAPH_STALE_MS + 1;
    expect(observeGraphProgress(graph, later)).toEqual({status:"outcome-unknown", observedAt:later});
    expect(observeGraphProgress({...graph, owner:undefined}, later)).toEqual({status:"outcome-unknown", observedAt:later});
    expect(apply.status).toBe("running");
  });

  it("previews a private timestamped status without exposing or running the plan", async () => {
    const scope = { account: "fixture-account", org: "fixture-org", workspace: "fixture-account/ws", project: "fixture-project" };
    const { c, mini, kv, requests, beforeGet, done } = await make(GRAPH, undefined, mini => { mini.context = scope; });
    const root = document.createElement("div");
    document.body.append(root);
    const view = () => render(<Inspector c={c} s={c.state} />, root);
    const button = (label: string) => [...root.querySelectorAll("button")].find(b => b.textContent?.trim() === label);
    const click = async (label: string) => {
      const action = button(label);
      if (!action) throw new Error(`Missing ${label}`);
      await act(async () => { action.click(); });
    };
    const preview = () => root.querySelector('[aria-label="Private progress preview"]');
    let resume = () => {};
    let unsubscribe = () => {};
    try {
      vi.stubEnv("VITE_MINI_AGENT_PROGRESS_PREVIEW", "0");
      c.setInteractionMode("plan");
      await c.send("Prepare the fixture greeting");
      await c.session.idle();
      const id = c.state.conv?.activeGraphId;
      if (!id) throw new Error("No plan");
      await c.loadTaskGraph(id);
      await c.runTaskGraph();
      const waiting = c.state.taskGraph;
      if (!waiting) throw new Error("No waiting plan");
      c.set({ inspectorTab: "plan", inspectorOpen: true });
      unsubscribe = c.subscribe(view);
      await act(async () => view());
      expect(button("Preview progress")).toBeUndefined();

      vi.stubEnv("VITE_MINI_AGENT_PROGRESS_PREVIEW", "1");
      await act(async () => view());
      expect(c.canPreviewTaskGraphProgress()).toBe(true);
      expect(root.textContent).toContain(waiting.title);
      const count = requests.length;
      await click("Preview progress");
      await vi.waitFor(() => expect(preview()?.textContent).toContain("Waiting for review"));
      expect(preview()?.textContent).toContain("Previewing does not send a checkpoint.");
      expect(preview()?.textContent).not.toContain(waiting.title);
      expect(preview()?.textContent).not.toContain(waiting.nodes[0].task);
      const first = preview()?.querySelector("time")?.dateTime;
      expect(first).toMatch(/^\d{4}-\d{2}-\d{2}T/);
      const changed = structuredClone(waiting);
      const apply = changed.nodes.find(n => n.kind === "apply");
      if (!apply) throw new Error("No fixture apply node");
      apply.status = "outcome_unknown";
      apply.result = "fixture-private-apply-result";
      kv.set(K_GRAPH(id), changed);
      await act(async () => view());
      expect(preview()?.textContent).toContain("Waiting for review");
      expect(preview()?.querySelector("time")?.dateTime).toBe(first);
      await click("Refresh preview");
      await vi.waitFor(() => expect(preview()?.textContent).toContain("Outcome unknown"));
      expect(preview()?.textContent).not.toContain(apply.result);
      expect(kv.get(K_GRAPH(id))).toEqual(changed);
      expect(requests).toHaveLength(count);

      let entered = () => {};
      const started = new Promise<void>(resolve => { entered = resolve; });
      const held = new Promise<void>(resolve => { resume = resolve; });
      beforeGet.fn = async key => { if (key === K_GRAPH(id)) { entered(); await held; } };
      await click("Refresh preview");
      await started;
      const switchedScope = { ...scope, account: "other-fixture", project: "other-project" };
      mini.context = switchedScope;
      await act(async () => view());
      resume();
      await vi.waitFor(() => expect(preview()).toBeNull());
      await expect(c.previewTaskGraphProgress(id)).rejects.toThrow("Open the plan in its connected project");
      expect(kv.get(K_GRAPH(id))).toEqual(changed);
      expect(requests).toHaveLength(count);
    } finally {
      beforeGet.fn = undefined;
      resume();
      unsubscribe();
      render(null, root); root.remove();
      vi.unstubAllEnvs();
      await done();
    }
  });

  it("reviews one exact project teammate without sending the progress checkpoint", async () => {
    const scope = {account:"fixture-account",workspace:"fixture-account/ws",org:"fixture-org",project:"fixture-project"};
    const { c, mini, kv, requests, done } = await make(GRAPH, undefined, mini => { mini.context = scope; });
    const self = {userId:"self",name:"Author",email:"self@fixture.test",role:"member"};
    const one = {userId:"first",name:"Sam",email:"first@fixture.test",role:"member"};
    const two = {userId:"second",name:"Sam",email:"second@fixture.test",role:"viewer"};
    let members = [self,one,two];
    const calls: string[][] = [];
    Object.assign(mini,{portal:{request:async (account:string, method:string, path:string) => {
      calls.push([account,method,path]);
      if (account !== scope.account || method !== "GET") throw new Error("Review may only read the active project.");
      if (path === "/me") return {user:{id:self.userId}};
      if (path === "/projects/fixture-project/members") return {members};
      throw new Error("Only exact project members may be listed.");
    }}});
    const root = document.createElement("div");
    document.body.append(root);
    const view = () => render(<Inspector c={c} s={c.state} />,root);
    const preview = () => root.querySelector('[aria-label="Private progress preview"]');
    const reviewed = () => root.querySelector('[aria-label="Reviewed progress recipient"]');
    // A button shows (or is enabled again) only once the review has read its local send check, which hashes with
    // crypto.subtle and so can resolve after the render that showed the preview: wait for that state, not a flush.
    const click = async (label:string) => {
      const b = await vi.waitFor(() => {
        const found = [...root.querySelectorAll("button")].find(b => b.textContent?.trim() === label);
        if (!found || found.disabled) throw new Error(`Missing or disabled ${label}`);
        return found;
      });
      await act(async () => b.click());
    };
    const select = async (id:string) => {
      const picker = preview()?.querySelector("select");
      if (!picker) throw new Error("Missing exact recipient picker");
      await act(async () => { picker.value = id; picker.dispatchEvent(new Event("change",{bubbles:true})); });
    };
    try {
      vi.stubEnv("VITE_MINI_AGENT_PROGRESS_PREVIEW","1");
      c.setInteractionMode("plan");
      await c.send("Prepare the fixture greeting");
      await c.session.idle();
      const id = c.state.conv?.activeGraphId;
      if (!id) throw new Error("No plan");
      await c.loadTaskGraph(id);
      await c.runTaskGraph();
      const original = c.state.taskGraph;
      if (!original) throw new Error("No graph");
      c.set({inspectorOpen:true,inspectorTab:"plan"});
      await act(async () => view());
      const before = requests.length;
      await click("Preview progress");
      await vi.waitFor(() => expect(preview()?.textContent).toContain("Waiting for review"));
      expect(calls).toEqual([]);
      await click("Choose progress recipient");
      await vi.waitFor(() => expect(preview()?.textContent).toContain(two.email));
      expect(preview()?.textContent).toContain(one.email);
      expect(preview()?.textContent).not.toContain(self.email);
      await select(one.userId);
      const picker = need(preview()?.querySelector("select"), "recipient picker");
      const review = need([...root.querySelectorAll("button")].find(b => b.textContent?.trim() === "Review recipient"), "Review recipient");
      await act(() => {
        picker.value = two.userId;
        picker.dispatchEvent(new Event("change", { bubbles: true }));
        review.click();
      });
      await vi.waitFor(() => expect(reviewed()?.textContent).toContain(two.email));
      expect(reviewed()?.textContent).not.toContain(one.email);
      expect(reviewed()?.textContent).toContain("No progress was sent");
      expect(reviewed()?.textContent).not.toContain(original.title);
      expect([...need(reviewed(), "reviewed panel").querySelectorAll("button")].map(b => b.textContent)).toEqual(["Change recipient", "Send progress checkpoint"]);

      const buttons = [...need(reviewed(), "reviewed panel").querySelectorAll("button")];
      const change = need(buttons.find(b => b.textContent?.trim() === "Change recipient"), "Change recipient");
      const send = need(buttons.find(b => b.textContent?.trim() === "Send progress checkpoint"), "Send progress checkpoint");
      await act(() => { change.click(); send.click(); });
      await vi.waitFor(() => expect(reviewed()).toBeNull());
      expect(calls).toHaveLength(4);
      expect(preview()?.textContent).not.toContain("needs checking");
      members = [self,one];
      await click("Review recipient");
      await vi.waitFor(() => expect(preview()?.textContent).toContain("The project teammate changed"));
      expect(reviewed()).toBeNull();
      members = [self,one,two];
      const changed = {...original,updatedAt:original.updatedAt+1};
      kv.set(K_GRAPH(id),changed);
      await click("Review recipient");
      await vi.waitFor(() => expect(preview()?.textContent).toContain("The plan changed. Refresh"));
      expect(reviewed()).toBeNull();
      expect(calls).toHaveLength(8);
      expect(calls.every(([,method,path]) => method === "GET" && ["/me","/projects/fixture-project/members"].includes(path))).toBe(true);
      expect(kv.get(K_GRAPH(id))).toEqual(changed);
      expect(requests).toHaveLength(before);
    } finally {
      render(null,root); root.remove();
      vi.unstubAllEnvs();
      await done();
    }
  });

  it("recovers an unconfirmed progress send after reopening without submitting it again", async () => {
    const scope = {account:"fixture-account",workspace:"fixture-account/ws",org:"fixture-org",project:"fixture-project"};
    const { c, mini, kv, requests, done } = await make(GRAPH, undefined, mini => { mini.context = scope; });
    const peer = {userId:"recipient",name:"Sam",email:"sam@fixture.test",role:"member"};
    const members = [{userId:"self",name:"Author",email:"self@fixture.test",role:"member"},peer];
    Object.assign(mini,{portal:{request:async (account:string, method:string, path:string) => {
      expect([account,method]).toEqual([scope.account,"GET"]);
      if (path === "/me") return {user:{id:"self"}};
      expect(path).toBe("/projects/fixture-project/members");
      return {members};
    }}});
    const id = "agp_1234567890abcdef1234567890abcdef";
    const cap = mini.cap;
    let share: {requestKey:string; toUserId:string; observedAt:number; status:string} | undefined;
    let posts = 0;
    let checks = 0;
    let finishSend = () => {};
    const held = new Promise<void>(resolve => { finishSend = resolve; });
    const marker = () => [...kv.entries()].find(([key]) => key.startsWith("agent.progress.pending.v1:"))?.[1];
    Object.assign(mini, { cap: async (name: string, op: string, args: ProgressCapArgs) => {
      if (name !== "portal.api") return cap(name,op,args);
      expect(args.expectedContext).toEqual(scope);
      if (op === "shareAgentProgress") {
        posts++;
        share = args.share;
        expect(share).toMatchObject({toUserId:peer.userId,status:"waiting-for-review"});
        expect(marker()).toEqual({requestKey:share?.requestKey,witness:expect.stringMatching(/^[a-f0-9]{64}$/)});
        expect(JSON.stringify(marker())).not.toContain(peer.userId);
        expect(Object.keys(args.share).sort()).toEqual(["observedAt","requestKey","status","toUserId"]);
        await held;
        throw new Error("Fixture committed a share but omitted the reply.");
      }
      expect(op).toBe("checkAgentProgressSend");
      expect(args.requestKey).toBe(share?.requestKey);
      if (!share) throw new Error("No prior send");
      checks++;
      return {checkpoint:{id,projectId:scope.project,toUserId:share.toUserId,status:share.status,
        observedAt:share.observedAt + (checks === 1 ? 1 : 0),expiresAt:Date.now()+60_000}};
    }});
    const root = document.createElement("div");
    document.body.append(root);
    const click = async (label: string) => {
      const button = [...root.querySelectorAll("button")].find(b => b.textContent?.trim() === label);
      if (!button || button.disabled) throw new Error(`Missing or disabled ${label}`);
      await act(async () => button.click());
    };
    let reopened: Controller | undefined;
    try {
      vi.stubEnv("VITE_MINI_AGENT_PROGRESS_PREVIEW","1");
      c.setInteractionMode("plan");
      await c.send("Prepare the fixture greeting");
      await c.session.idle();
      const graphId = c.state.conv?.activeGraphId;
      if (!graphId) throw new Error("Missing graph");
      await c.loadTaskGraph(graphId);
      await c.runTaskGraph();
      const before = requests.length;
      c.set({inspectorOpen:true,inspectorTab:"plan"});
      await act(async () => render(<Inspector c={c} s={c.state} />,root));
      await click("Preview progress");
      await vi.waitFor(() => expect(root.textContent).toContain("Choose progress recipient"));
      await click("Choose progress recipient");
      await vi.waitFor(() => expect(root.textContent).toContain(peer.email));
      const picker = root.querySelector("select");
      if (!picker) throw new Error("Missing recipient picker");
      await act(async () => { picker.value = peer.userId; picker.dispatchEvent(new Event("change",{bubbles:true})); });
      await click("Review recipient");
      await vi.waitFor(() => expect(root.textContent).toContain("Send progress checkpoint"));
      expect(posts).toBe(0);
      await click("Send progress checkpoint");
      await vi.waitFor(() => expect(posts).toBe(1));
      expect(root.textContent).toContain("waiting for Portal confirmation");
      expect(root.textContent).not.toContain("No progress was sent.");
      await act(async () => finishSend());
      await vi.waitFor(() => expect(root.textContent).toContain("This send needs checking"));
      expect(posts).toBe(1);
      expect(checks).toBe(0);
      await act(async () => render(null,root));

      const reset = new Controller(mini as never, c.init);
      reopened = reset;
      await reset.load({openLast:false});
      reset.set({inspectorOpen:true,inspectorTab:"plan"});
      await act(async () => render(<Inspector c={reset} s={reset.state} />,root));
      await vi.waitFor(() => expect(root.textContent).toContain("Check sent progress"));
      expect(root.textContent).not.toContain("Send progress checkpoint");
      expect(checks).toBe(0);
      await click("Check sent progress");
      await vi.waitFor(() => expect(root.textContent).toContain("Portal did not confirm the exact saved status"));
      expect(marker()).toBeDefined();
      expect(root.textContent).not.toContain(id);
      await click("Check sent progress");
      await vi.waitFor(() => expect(root.textContent).toContain(`In Mini Agent, open Plan, enter ${id}, and choose Check saved status.`));
      expect(root.textContent).toContain("Copy checkpoint instructions");
      expect(marker()).toBeUndefined();
      expect(posts).toBe(1);
      expect(checks).toBe(2);
      expect(requests).toHaveLength(before);

      let revokes = 0;
      const previousCap = mini.cap;
      Object.assign(mini, {cap: async (name:string,op:string,args:unknown) => {
        if (name !== "portal.api" || op !== "revokeAgentProgress") return previousCap(name,op,args);
        expect(args).toEqual({checkpointId:id,expectedContext:scope});
        revokes++;
        return {revoked:true,checkpointId:"agp_00000000000000000000000000000000",projectId:scope.project};
      }});
      await click("Revoke checkpoint access");
      expect(revokes).toBe(0);
      await click("Confirm revoke access");
      await vi.waitFor(() => expect(root.textContent).toContain("Portal didn’t confirm revocation. Mini didn’t retry."));
      expect(root.textContent).not.toContain("Access revoked.");
      expect(root.textContent).not.toContain("Copy checkpoint instructions");
      expect(revokes).toBe(1);
    } finally {
      finishSend();
      render(null,root); root.remove();
      vi.unstubAllEnvs();
      await reopened?.dispose();
      await done();
    }
  });

  it.each(["saved", "revoked"] as const)("shows confirmed %s progress when the local deletion reply is lost", async state => {
    const scope = { account: "fixture-account", workspace: "fixture-account/ws", org: "fixture-org", project: "fixture-project" };
    const { c, mini, kv, requests, done } = await make(GRAPH, undefined, mini => { mini.context = scope; });
    const key = `agent.progress.pending.v1:${createHash("sha256")
      .update(JSON.stringify([scope.account, scope.org, scope.workspace, scope.project])).digest("hex")}`;
    const requestKey = "a".repeat(32);
    const checkpoint = { id: `agp_${"c".repeat(32)}`, projectId: scope.project, status: "waiting-for-review", observedAt: 1,
      toUserId: "fixture-reviewer", expiresAt: Date.now() + 60_000 };
    const witness = createHash("sha256")
      .update(JSON.stringify([requestKey, checkpoint.toUserId, checkpoint.status, checkpoint.observedAt])).digest("hex");
    const marker = { requestKey, witness };
    kv.set(key, marker);
    const baseCap = mini.cap;
    const calls: string[] = [];
    let deletes = 0;
    const checkOp = state === "saved" ? "checkAgentProgressSend" : "checkAgentProgressTerminal";
    Object.assign(mini, { cap: async (name: string, op: string, args?: { key?: string; replacement?: { present?: boolean } }) => {
      if (name === "portal.api") {
        calls.push(op);
        expect(op).toBe(checkOp);
        expect(args).toEqual({ expectedContext: scope, requestKey, ...(state === "revoked" ? { witness } : {}) });
        return state === "saved" ? { checkpoint } : { projectId: scope.project, state, ...marker };
      }
      if (name === "storage.kv" && op === "compareExchange" && args?.key === key && args?.replacement?.present === false) {
        const saved = await baseCap(name, op, args);
        expect(saved).toEqual({ swapped: true });
        deletes++;
        throw new Error("Fixture local deletion reply lost");
      }
      return baseCap(name, op, args);
    } });
    const root = document.body.appendChild(document.createElement("div"));
    try {
      await act(() => render(<GraphProgressSenderReview c={c} />, root));
      const label = state === "saved" ? "Check sent progress" : "Check if progress share ended";
      const check = await vi.waitFor(() => need([...root.querySelectorAll("button")].find(b => b.textContent?.trim() === label), label));
      await act(() => check.click());
      await vi.waitFor(() => expect(root.textContent).toContain(state === "saved"
        ? "Portal confirmed the exact saved progress" : "Portal confirmed the progress share was revoked"));
      expect(kv.has(key)).toBe(false);
      expect(deletes).toBe(1);
      expect(calls).toEqual([checkOp]);
      expect(requests).toHaveLength(0);
      expect(root.textContent).not.toContain("Send progress checkpoint");
    } finally { await act(() => render(null, root)); root.remove(); await done(); }
  });

  it.each(["revoked", "expired"] as const)("clears only a confirmed %s progress send without sending again", async (state) => {
    const scope = {account:"fixture-account",workspace:"fixture-account/ws",org:"fixture-org",project:"fixture-project"};
    const otherScope = { ...scope, project:"other-project" };
    const { c, mini, kv, requests, done } = await make(GRAPH, undefined, mini => { mini.context = scope; });
    const pendingKey = (project: string) => `agent.progress.pending.v1:${createHash("sha256")
      .update(JSON.stringify([scope.account, scope.org, scope.workspace, project])).digest("hex")}`;
    const marker = { requestKey:"3".repeat(32), witness:"a".repeat(64) };
    const unrelated = { requestKey:"4".repeat(32), witness:"b".repeat(64) };
    kv.set(pendingKey(scope.project), marker);
    kv.set(pendingKey("other-project"), unrelated);
    const before = requests.length;
    const calls: string[] = [];
    let scenario: "mismatch" | "missing" | "switch" | "replace" | "exact" = "mismatch";
    const baseCap = mini.cap;
    Object.assign(mini, { cap: async (name: string, op: string, args: unknown) => {
      if (name !== "portal.api") return baseCap(name, op, args);
      calls.push(op);
      expect(op).toBe("checkAgentProgressTerminal");
      expect(args).toEqual({expectedContext:scope, ...marker});
      if (scenario === "missing") throw new Error("This progress checkpoint is unavailable.");
      if (scenario === "switch") mini.context = otherScope;
      if (scenario === "replace") kv.set(pendingKey(scope.project), unrelated);
      return {projectId:scope.project, ...marker, state, ...(scenario === "mismatch" ? {witness:unrelated.witness} : {})};
    }});
    const root = document.body.appendChild(document.createElement("div"));
    const button = () => [...root.querySelectorAll("button")].find(b => b.textContent?.trim() === "Check if progress share ended");
    const check = async () => {
      await vi.waitFor(() => expect(button()?.disabled).toBe(false));
      await act(async () => { button()?.click(); });
    };
    try {
      vi.stubEnv("VITE_MINI_AGENT_PROGRESS_PREVIEW", "1");
      c.set({inspectorOpen:true, inspectorTab:"plan"});
      await act(async () => render(<Inspector c={c} s={c.state} />,root));
      await vi.waitFor(() => expect(button()?.disabled).toBe(false));
      expect(calls).toEqual([]);
      await check();
      await vi.waitFor(() => expect(root.textContent).toContain("Portal did not confirm this exact share ended"));
      expect(kv.get(pendingKey(scope.project))).toEqual(marker);
      scenario = "missing";
      await check();
      await vi.waitFor(() => expect(root.textContent).toContain("This progress checkpoint is unavailable"));
      expect(kv.get(pendingKey(scope.project))).toEqual(marker);
      scenario = "switch";
      await check();
      await vi.waitFor(() => expect(calls).toHaveLength(3));
      await vi.waitFor(() => expect(button()).toBeUndefined());
      expect(root.textContent).not.toContain("Portal confirmed the progress share");
      expect(kv.get(pendingKey(scope.project))).toEqual(marker);
      expect(kv.get(pendingKey("other-project"))).toEqual(unrelated);
      await act(() => render(null,root));
      mini.context = scope;
      await act(() => render(<Inspector c={c} s={c.state} />,root));
      scenario = "replace";
      await check();
      await vi.waitFor(() => expect(root.textContent).toContain("The saved check changed"));
      expect(kv.get(pendingKey(scope.project))).toEqual(unrelated);
      kv.set(pendingKey(scope.project), marker);
      scenario = "exact";
      await check();
      await vi.waitFor(() => expect(root.textContent).toContain(`Portal confirmed the progress share was ${state}`));
      expect(button()).toBeUndefined();
      expect(root.textContent).not.toContain("Send progress checkpoint");
      expect(kv.has(pendingKey(scope.project))).toBe(false);
      expect(kv.get(pendingKey("other-project"))).toEqual(unrelated);
      expect(calls).toEqual(Array(5).fill("checkAgentProgressTerminal"));
      expect(requests).toHaveLength(before);
    } finally {
      render(null,root); root.remove();
      vi.unstubAllEnvs();
      await done();
    }
  });

  it("reads one saved progress checkpoint only on request and hides it across a project switch", async () => {
    const scope = {account:"fixture-account",workspace:"fixture-account/ws",org:"fixture-org",project:"fixture-project"};
    const { c, mini, requests, kv, done } = await make(GRAPH, undefined, mini => { mini.context = scope; });
    const root = document.createElement("div");
    const renderView = () => render(<Inspector c={c} s={c.state} />,root);
    document.body.append(root);
    const id = "agp_1234567890abcdef1234567890abcdef";
    const now = Date.now();
    const item = {id,projectId:scope.project,fromUserId:"fixture-private-sender",toUserId:"fixture-private-reader",
      status:"waiting-for-review",observedAt:now-1000,sharedAt:now-500,expiresAt:now+60_000};
    let next: () => Promise<object> = async () => ({checkpoint:item});
    const reads: unknown[] = [];
    const listeners = new Set<() => void>();
    const rawOn = mini.on;
    mini.on = (event?: string, listener?: () => void) => {
      if (event !== "context" || !listener) return rawOn();
      listeners.add(listener);
      return () => { listeners.delete(listener); return undefined; };
    };
    const rawCap = mini.cap;
    mini.cap = async (name, op, args) => {
      if (name !== "portal.api") return rawCap(name,op,args);
      expect(op).toBe("readAgentProgress");
      reads.push(args);
      return next();
    };
    const panel = () => root.querySelector('[aria-label="Saved Agent progress"]');
    const button = () => panel()?.querySelector("button");
    const enter = (value: string) => {
      const input = panel()?.querySelector("input");
      if (!input) throw new Error("Missing checkpoint input");
      input.value = value;
      input.dispatchEvent(new Event("input",{bubbles:true}));
    };
    const read = async () => {
      const b = button();
      if (!b || b.disabled) throw new Error("Missing or disabled checkpoint check");
      await act(async () => { b.click(); });
    };
    const label = "Sender-reported status, not live progress.";
    let release = () => {};
    try {
      vi.stubEnv("VITE_MINI_AGENT_PROGRESS_PREVIEW","0");
      c.set({inspectorOpen:true,inspectorTab:"plan"});
      await act(async () => renderView());
      expect(panel()).toBeNull();
      vi.stubEnv("VITE_MINI_AGENT_PROGRESS_PREVIEW","1");
      await act(async () => renderView());
      expect(panel()).not.toBeNull();
      const before = structuredClone(kv);
      await act(async () => enter("not-a-checkpoint"));
      expect(button()?.disabled).toBe(true);
      expect(reads).toEqual([]);

      await act(async () => enter(id));
      expect(reads).toEqual([]);
      await read();
      await vi.waitFor(() => expect(panel()?.textContent).toContain(label));
      expect(reads).toEqual([{checkpointId:id,expectedContext:scope}]);
      expect(panel()?.textContent).toContain("Waiting for review");
      expect(panel()?.textContent).not.toContain("fixture-private");
      expect(panel()?.textContent).not.toContain("Revoke checkpoint access"); // An older Host did not supply eligibility.
      expect([...need(panel(), "panel").querySelectorAll("time")].map(t => t.dateTime)).toEqual(
        [item.observedAt,item.sharedAt,item.expiresAt].map(ms => new Date(ms).toISOString()));
      await act(async () => { window.dispatchEvent(new Event("focus")); });
      expect(panel()?.textContent).not.toContain(label);
      expect(reads).toHaveLength(1);

      next = async () => ({checkpoint:{...item,id:"wrong-id"}});
      await read();
      await vi.waitFor(() => expect(panel()?.textContent).toContain("unavailable"));
      next = async () => { throw new Error("Portal operation not supported"); };
      await read();
      await vi.waitFor(() => expect(panel()?.textContent).toContain("unavailable"));
      expect(reads).toHaveLength(3);

      let entered = () => {};
      const seen = new Promise<void>(resolve => { entered = resolve; });
      const wait = new Promise<void>(resolve => { release = resolve; });
      next = async () => { entered(); await wait; return {checkpoint:item,canRevoke:true}; };
      await read();
      await seen;
      const switchedScope = {...scope,project:"different-fixture-project"};
      mini.context = switchedScope;
      expect(listeners.size).toBeGreaterThan(0);
      await act(async () => { for (const listener of listeners) listener(); });
      await act(async () => release());
      expect(panel()).toBeNull();
      expect(root.textContent).not.toContain(label);
      expect(kv).toEqual(before);
      expect(requests).toEqual([]);
      expect(reads).toHaveLength(4);
    } finally {
      release();
      render(null,root); root.remove();
      vi.unstubAllEnvs();
      await done();
    }
  });

  it("can inspect both lost-result snapshots without dispatching an apply again", async () => {
    const dir = await mkdtemp(join(tmpdir(), "mini-graph-recovery-"));
    const marker = join(dir, "fixture-effect");
    const f = await make();
    const { c, beforeSet, beforeModel, kv, requests } = f;
    let accept = () => {};
    let respond = () => {};
    const acceptance = new Promise<void>((resolve) => { accept = resolve; });
    const response = new Promise<void>((resolve) => { respond = resolve; });
    let applying: Promise<void> | undefined;
    const snapshots: { before?: Map<string, unknown>; after?: Map<string, unknown> } = {};
    try {
      c.setInteractionMode("plan");
      await c.send("Prepare the fixture change");
      await c.session.idle();
      const id = c.state.conv?.activeGraphId;
      const conv = c.state.conv?.id;
      if (!id || !conv) throw new Error("No proposed fixture plan");
      await c.loadTaskGraph(id);
      await c.runTaskGraph();
      const graph = c.state.taskGraph;
      if (!graph?.fromRunId) throw new Error("No planning run");
      expect(statuses(graph).review).toBe("awaiting_decision");
      const ownerKey = `run:${graph.fromRunId}`;
      const graphKey = `task-graph:${id}`;

      // Hold the actual child job's admission write. By now the graph reservation is already in storage.
      beforeSet.fn = async (key, value) => {
        if (key !== ownerKey || !(value as Run).childJobs?.some((job) => job.state === "running")) return;
        if (!snapshots.before) {
          snapshots.before = structuredClone(kv);
          await acceptance;
        }
      };
      // The real worker turn reaches our scripted provider. Its one fixture effect stands in for a file action.
      beforeModel.fn = async () => {
        await appendFile(marker, "applied once\n");
        snapshots.after = structuredClone(kv);
        await response;
      };
      const requestCount = requests.length;
      applying = c.decideTaskGraphNode("review", "approve");
      await vi.waitFor(() => expect(snapshots.before).toBeDefined());
      const pre = snapshots.before;
      if (!pre) throw new Error("Reservation snapshot not captured");
      expect((pre.get(graphKey) as TaskGraph).nodes.find((node) => node.id === "apply")).toMatchObject({ status: "running", attempts: 1 });
      expect((pre.get(ownerKey) as Run).childJobs?.filter((job) => job.state === "running")).toEqual([]);
      await expect(readFile(marker, "utf8")).rejects.toMatchObject({ code: "ENOENT" });
      expect(requests).toHaveLength(requestCount);

      accept();
      await vi.waitFor(() => expect(snapshots.after).toBeDefined());
      const post = snapshots.after;
      if (!post) throw new Error("Pending-result snapshot not captured");
      expect((post.get(ownerKey) as Run).childJobs?.filter((job) => job.state === "running")).toHaveLength(1);
      expect(requests).toHaveLength(requestCount + 1);
      expect(await readFile(marker, "utf8")).toBe("applied once\n");

      // Clean up the live fixture, then reopen only the storage captured at each interruption boundary.
      respond();
      await applying;
      expect(statuses(c.state.taskGraph).apply).toBe("done");
      const now = Date.now;
      const time = vi.spyOn(Date, "now").mockImplementation(() => now() + GRAPH_STALE_MS + 1000);
      try {
        for (const stored of [pre, post]) {
          const observer = stub(() => { throw new Error("Inspection must not dispatch any worker."); });
          for (const [key, value] of stored) observer.kv.set(key, structuredClone(value));
          const reopened = new Controller(observer.mini as never, { settings: {}, token: "t", hostUrl: "http://h", app: { id: "dev.mini.agent", version: "1" }, view: { id: "main", instance: "reopened", slot: "pane" }, context: { workspace: "local:w" }, theme: "light" } as never);
          const root = document.createElement("div");
          document.body.append(root);
          try {
            await reopened.load({ conversationId: conv });
            await reopened.loadTaskGraph(id);
            const pending = reopened.state.taskGraph;
            if (!pending) throw new Error("No reopened plan");
            const beforeCheck = structuredClone(observer.kv);
            await act(async () => { render(<TaskGraphCard graph={pending} onRun={() => void reopened.runTaskGraph()} onInspect={() => reopened.inspectTaskGraph(id)} />, root); });
            const button = (label: string) => [...root.querySelectorAll("button")].find((b) => b.textContent?.trim() === label);
            expect(button("Run ready steps")?.disabled).toBe(true);
            for (const label of ["Check what ran", "Check again"]) {
              const check = button(label);
              if (!check) throw new Error(`Missing ${label}`);
              await act(async () => { check.click(); });
              await vi.waitFor(() => expect(root.textContent).toContain("Apply the change: Outcome unknown."));
            }
            expect(observer.requests).toEqual([]);
            expect(observer.kv).toEqual(beforeCheck);
            expect(await readFile(marker, "utf8")).toBe("applied once\n");
          } finally {
            render(null, root); root.remove();
            await reopened.dispose();
          }
        }
      } finally { time.mockRestore(); }
    } finally {
      accept(); respond();
      await applying?.catch(() => undefined);
      await f.done();
      await rm(dir, { recursive: true, force: true });
    }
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

  it("shows an expired owner as needing a check, without offering a new run", () => {
    const g = graph();
    g.owner = { token: "previous-pane", heartbeatAt: Date.now() - 60_000 };
    const m = mount(<TaskGraphCard graph={g} onRun={vi.fn()} onStop={vi.fn()} />);
    try {
      expect(m.root.textContent).toContain("The previous pane stopped reporting");
      expect((m.buttons("Run ready steps")[0] as HTMLButtonElement).disabled).toBe(true);
      expect(m.buttons("Stop")).toHaveLength(0);
    } finally { m.unmount(); }
  });

  it("lets a person inspect a stopped apply without offering to rerun it", async () => {
    const g = graph();
    const node = (i: number) => need(g.nodes[i], `node ${i}`);
    node(0).status = "done"; node(1).status = "done"; node(2).status = "approved";
    node(3).status = "outcome_unknown";
    const inspect = vi.fn(async () => ({ steps: [{
      id: "apply", title: "Apply the change", kind: "apply" as const, evidence: "error" as const,
    }] }));
    const run = vi.fn(), retry = vi.fn();
    const m = mount(<TaskGraphCard graph={g} onRun={run} onRetry={retry} onInspect={inspect} />);
    try {
      expect(m.buttons("Run ready steps")[0]?.disabled).toBe(true);
      expect(m.buttons("Retry")).toHaveLength(0);
      expect(m.buttons("Check what ran")).toHaveLength(1);
      await act(async () => { need(m.buttons("Check what ran")[0], "Check what ran button").click(); });
      expect(m.root.textContent).toContain("Apply the change: Worker reported an error.");
      expect(m.root.textContent).toContain("Worker status does not confirm what changed.");
      expect(inspect).toHaveBeenCalledOnce();
      expect(run).not.toHaveBeenCalled();
      expect(retry).not.toHaveBeenCalled();
    } finally { m.unmount(); }
  });

  it("offers approve and reject at the review, and stop while running", () => {
    const g = graph();
    g.nodes[0]!.status = "done"; g.nodes[1]!.status = "done"; g.nodes[2]!.status = "awaiting_decision";
    const onDecide = vi.fn();
    const m = mount(<TaskGraphCard graph={g} onDecide={onDecide} onRun={vi.fn()} onStop={vi.fn()} />);
    try {
      expect(m.root.textContent).toContain("Needs your decision");
      act(() => m.buttons("Don’t allow")[0]?.click());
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

if (process.env.MINI_P153_READER_FIXTURE) it("reads a named Agent checkpoint in two installed Mini profiles", async () => {
  const f = JSON.parse(need(process.env.MINI_P153_READER_FIXTURE, "MINI_P153_READER_FIXTURE")) as {
    base: string; org: string; workspace: string; project: string; id: string; sender?: boolean; revoke?: boolean; reopen?: boolean; recoverRevocation?: boolean; terminal?: boolean; readerId: string;
    observedAt: number; sharedAt: number; expiresAt: number;
  };
  const binary = process.env.MINI_P153_READER_HOST;
  const packageHash = process.env.MINI_P153_READER_PACKAGE_SHA256;
  const url = new URL(f.base);
  if (url.protocol !== "http:" || url.hostname !== "127.0.0.1" || !url.port ||
    !binary || !/^[a-f0-9]{64}$/.test(packageHash ?? "") ||
    createHash("sha256").update(await readFile(binary)).digest("hex") !== process.env.MINI_P153_READER_HOST_SHA256) {
    throw new Error("Expected a checksum-pinned disposable Agent reader and loopback Portal.");
  }
  const app = "dev.mini.agent";
  const fixtureForApp = () => guardedHostFixture(binary, app, (code,msg,status) => Object.assign(new Error(msg), {code,status}));
  const readerFixture = await fixtureForApp();
  const otherFixture = await fixtureForApp();
  const senderFixture = f.sender ? await fixtureForApp() : undefined;
  vi.stubEnv("VITE_MINI_AGENT_PROGRESS_PREVIEW", "1");
  const connect = async (fixture: typeof readerFixture, email: string) => {
    const host = await fixture.open();
    const {id:account} = await host.shell("POST","/accounts",{portalUrl:url.origin,email,password:"correct horse"});
    const active = {account,org:f.org,workspace:`${account}/${f.workspace}`,project:f.project};
    expect((await host.shell("PUT","/contexts/active",active)).active).toMatchObject(active);
    const install = await host.shell("POST","/apps/install",{source:{kind:"catalog",from:"local",packageId:app},trustFirstParty:true});
    if (install.status === "review") await host.shell("POST","/apps/install/confirm",{reviewId:install.review.id,
      grants:install.review.capabilities.filter((cap:{id:string;autoGranted:boolean}) => !cap.autoGranted && cap.id === "portal.api")
        .map((cap:{id:string}) => cap.id)});
    expect(await host.shell("GET",`/apps/${app}`)).toMatchObject({id:app,sha256:packageHash,firstParty:true,enabled:true});

    return { host, active };
  };
  type Checkpoint = {id:string; observedAt:number; sharedAt:number; expiresAt:number};
  const share = async (fixture: typeof readerFixture, readByTeammates: (expected: Checkpoint) => Promise<void>) => {
    const connection = await connect(fixture,"progress-author@acme.test");
    const { active } = connection;
    let host = connection.host;
    let journal = await host.appKv();
    let markerKey: string | undefined;
    let checkpoint: Checkpoint | undefined;
    let requestKey: string | undefined;
    const calls: string[] = [];
    let revokeAttempts = 0;
    let portalRevokes = 0;
    const createView = () => make(GRAPH,undefined,mini => {
      mini.context = active;
      const original = mini.cap;
      const originalGet = mini.kv.get;
      mini.kv.get = key => key.startsWith("agent.progress.pending.v1:") ?
        journal.get(key,active.workspace) : originalGet(key);
      Object.assign(mini,{portal:{request: (account:string,method:string,path:string) => {
        expect(account).toBe(active.account);
        expect(method).toBe("GET");
        expect(["/me", `/projects/${f.project}/members`]).toContain(path);
        return host.appRequest(method,`/portal/${account}${path}`);
      }}});
      mini.cap = async (name,op,args) => {
        if (name === "storage.kv" && op === "compareExchange" && args.key.startsWith("agent.progress.pending.v1:")) {
          markerKey = args.key;
          expect(args.expectedWorkspace).toBe(active.workspace);
          return {swapped:await journal.compareExchange(args.key,args.expected.value,args.replacement.value,active.workspace)};
        }
        if (name !== "portal.api") return original(name,op,args);
        expect(args.expectedContext).toEqual(active);
        calls.push(op);
        if (op === "shareAgentProgress") {
          requestKey = args.share.requestKey;
          expect(args.share).toMatchObject({toUserId:f.readerId,status:"waiting-for-review"});
          expect(Object.keys(args.share).sort()).toEqual(["observedAt","requestKey","status","toUserId"]);
          const saved = await host.appViewRequest<{checkpoint:Checkpoint}>("POST",`/cap/portal.api/${op}`,"p153-fixture-view",active,args);
          checkpoint = saved.checkpoint;
          expect(checkpoint.observedAt).toBe(args.share.observedAt);
          throw new Error("Portal committed the checkpoint, but the renderer did not receive its response.");
        }
        if (op === "revokeAgentProgress" || op === "readAgentProgress" || op === "checkAgentProgressRevocation") {
          expect(args.checkpointId).toBe(checkpoint?.id);
          if (op === "revokeAgentProgress" && f.recoverRevocation && ++revokeAttempts === 1)
            throw new Error("Request was lost before reaching Portal.");
          const result = await host.appViewRequest<object>("POST",`/cap/portal.api/${op}`,"p153-fixture-view",active,args);
          if (op === "revokeAgentProgress") {
            portalRevokes++;
            if (f.recoverRevocation) throw new Error("Revocation reached Portal but its reply was lost.");
          }
          return result;
        }
        if (op === "checkAgentProgressTerminal") {
          expect(f.terminal).toBe(true);
          expect(args.requestKey).toBe(requestKey);
          expect(args.witness).toMatch(/^[a-f0-9]{64}$/);
          return host.appViewRequest<object>("POST",`/cap/portal.api/${op}`,"p153-fixture-view",active,args);
        }
        expect(op).toBe("checkAgentProgressSend");
        expect(args.requestKey).toBe(requestKey);
        return host.appViewRequest<object>("POST",`/cap/portal.api/${op}`,"p153-fixture-view",active,args);
      };
    });
    const root = document.createElement("div");
    document.body.append(root);
    const click = async (label: string) => {
      const button = [...root.querySelectorAll("button")].find(b => b.textContent?.trim() === label);
      if (!button || button.disabled) throw new Error(`Missing or disabled ${label}; view: ${root.textContent}`);
      await act(async () => button.click());
    };
    const views: Awaited<ReturnType<typeof createView>>[] = [];
    const renderView = async (view: Awaited<ReturnType<typeof createView>>) => {
      view.c.set({inspectorOpen:true,inspectorTab:"plan"});
      await act(async () => render(<Inspector c={view.c} s={view.c.state} />,root));
    };
    try {
      const sender = await createView();
      views.push(sender);
      sender.c.setInteractionMode("plan");
      await sender.c.send("Prepare the fixture greeting");
      await sender.c.session.idle();
      const graphId = sender.c.state.conv?.activeGraphId;
      if (!graphId) throw new Error("No proposed fixture plan");
      await sender.c.loadTaskGraph(graphId);
      await sender.c.runTaskGraph();
      const modelCalls = sender.requests.length;
      const privateGraph = structuredClone(sender.kv.get(`task-graph:${graphId}`));
      expect(privateGraph).toBeDefined();
      await renderView(sender);
      await click("Preview progress");
      await vi.waitFor(() => expect(root.textContent).toContain("Choose progress recipient"));
      await click("Choose progress recipient");
      await vi.waitFor(() => {
        expect(root.textContent).toContain("Alex Rivera · progress-reader@acme.test");
        expect(root.textContent).toContain("Alex Rivera · other-reader@acme.test");
      });
      const picker = root.querySelector("select");
      if (!picker) throw new Error("Missing project teammate picker");
      await act(async () => { picker.value = f.readerId; picker.dispatchEvent(new Event("change",{bubbles:true})); });
      await click("Review recipient");
      await vi.waitFor(() => expect(root.textContent).toContain("Send progress checkpoint"));
      expect(calls).toEqual([]);
      await click("Send progress checkpoint");
      await vi.waitFor(() => expect(root.textContent).toContain("This send needs checking"));
      if (!checkpoint || !markerKey) throw new Error("Portal did not save the attempted share.");
      expect(calls).toEqual(["shareAgentProgress"]);
      expect(await journal.get(markerKey,active.workspace)).toEqual({requestKey,witness:expect.stringMatching(/^[a-f0-9]{64}$/)});
      expect(root.textContent).not.toContain(checkpoint.id);
      expect(sender.requests).toHaveLength(modelCalls);
      expect(sender.kv.get(`task-graph:${graphId}`)).toEqual(privateGraph);
      await act(async () => render(null,root));
      await sender.done();
      views.pop();

      const beforePid = host.pid;
      host = await fixture.restart();
      expect(host.pid).not.toBe(beforePid);
      expect(await host.shell("GET",`/apps/${app}`)).toMatchObject({id:app,sha256:packageHash,firstParty:true,enabled:true});
      journal = await host.appKv();
      expect(await journal.get(markerKey,active.workspace)).toMatchObject({requestKey});
      const reopened = await createView();
      views.push(reopened);
      await renderView(reopened);
      await vi.waitFor(() => expect(root.textContent).toContain("Check sent progress"));
      expect(calls).toEqual(["shareAgentProgress"]);
      if (f.terminal) {
        const saved = { ...checkpoint };
        await readByTeammates(saved);
        await click("Check if progress share ended");
        await vi.waitFor(() => expect(root.textContent).toContain("This progress checkpoint is unavailable"));
        expect(await journal.get(markerKey, active.workspace)).toMatchObject({requestKey});

        // Fixture setup: the original sender revokes the exact checkpoint separately while the
        // rendered send still lacks its confirmation. The check control must not do the revoke.
        expect(await host.appViewRequest<object>("POST","/cap/portal.api/revokeAgentProgress","p153-fixture-view",active,
          {expectedContext:active,checkpointId:saved.id})).toMatchObject({revoked:true,checkpointId:saved.id});

        await click("Check if progress share ended");
        await vi.waitFor(() => expect(root.textContent).toContain("Portal confirmed the progress share was revoked"));
        expect(root.textContent).toContain("Nothing was sent again");
        expect(root.textContent).not.toContain("Copy checkpoint instructions");
        expect(await journal.get(markerKey, active.workspace)).toBeUndefined();
        expect(calls).toEqual(["shareAgentProgress","checkAgentProgressTerminal","checkAgentProgressTerminal"]);
        expect(reopened.requests).toEqual([]);
        const afterRevoke = await fixtureForApp();
        try { await visit(afterRevoke,"progress-reader@acme.test",false,saved); }
        finally { await afterRevoke.close(); }
        return;
      }
      await click("Check sent progress");
      const instructions = `In Mini Agent, open Plan, enter ${checkpoint.id}, and choose Check saved status.`;
      await vi.waitFor(() => expect(root.textContent).toContain(instructions));
      expect(root.textContent).toContain("Copy checkpoint instructions");
      const fromScreen = root.textContent?.match(/In Mini Agent, open Plan, enter (agp_[a-f0-9]{32}), and choose Check saved status\./)?.[1];
      expect(fromScreen).toBe(checkpoint.id);
      expect(await journal.get(markerKey,active.workspace)).toBeUndefined();
      expect(calls).toEqual(["shareAgentProgress","checkAgentProgressSend"]);
      expect(reopened.requests).toEqual([]);
      const shared = { ...checkpoint, id:need(fromScreen, "checkpoint id on screen") };
      await readByTeammates(shared);
      if (f.revoke) {
        const beforeRevoke = ["shareAgentProgress","checkAgentProgressSend"];
        const enterExact = async (id: string) => {
          const input = root.querySelector<HTMLInputElement>('[aria-label="Saved Agent progress"] input');
          if (!input) throw new Error("Missing saved progress entry");
          await act(async () => { input.value = id; input.dispatchEvent(new Event("input",{bubbles:true})); });
        };
        if (f.reopen) {
          await act(async () => render(null,root));
          await reopened.done();
          views.pop();
          const previousPid = host.pid;
          host = await fixture.restart();
          expect(host.pid).not.toBe(previousPid);
          journal = await host.appKv();
          const older = await createView();
          views.push(older);
          await renderView(older);
          expect(root.textContent).not.toContain("Copy checkpoint instructions");
          expect(root.textContent).not.toContain("Revoke checkpoint access");
          await enterExact(shared.id);
          expect(calls).toEqual(beforeRevoke);
          await click("Check saved status");
          beforeRevoke.push("readAgentProgress");
          await vi.waitFor(() => expect(root.textContent).toContain("You shared this checkpoint."));
          await click("Revoke checkpoint access");
          await enterExact(f.id);
          expect(root.textContent).not.toContain("Confirm revoke access");
          expect(calls).toEqual(beforeRevoke);
          await enterExact(shared.id);
          await click("Check saved status");
          beforeRevoke.push("readAgentProgress");
          await vi.waitFor(() => expect(root.textContent).toContain("You shared this checkpoint."));
          expect(older.requests).toEqual([]);
        }
        await click("Revoke checkpoint access");
        expect(root.textContent).toContain("won’t remove anything the teammate already copied");
        await click("Keep access");
        expect(calls).toEqual(beforeRevoke);
        await click("Revoke checkpoint access");
        await click("Confirm revoke access");
        beforeRevoke.push("revokeAgentProgress");
        if (f.recoverRevocation) {
          await vi.waitFor(() => expect(root.textContent).toContain("Mini didn’t retry."));
          expect(calls).toEqual(beforeRevoke);
          expect(portalRevokes).toBe(0);
          await click("Check revocation");
          beforeRevoke.push("checkAgentProgressRevocation");
          await vi.waitFor(() => expect(root.textContent).toContain("Portal has not recorded revocation for this checkpoint."));
          expect(calls).toEqual(beforeRevoke);
          expect(root.textContent).not.toContain("Access revoked.");
          // Reopen the same still-active record and confirm a separate, deliberate request.
          await click("Check saved status");
          beforeRevoke.push("readAgentProgress");
          await vi.waitFor(() => expect(root.textContent).toContain("You shared this checkpoint."));
          await click("Revoke checkpoint access");
          await click("Confirm revoke access");
          beforeRevoke.push("revokeAgentProgress");
          await vi.waitFor(() => expect(root.textContent).toContain("Mini didn’t retry."));
          expect(calls).toEqual(beforeRevoke);
          expect(portalRevokes).toBe(1);
          await click("Check revocation");
          beforeRevoke.push("checkAgentProgressRevocation");
        }
        await vi.waitFor(() => expect(root.textContent).toContain("Access revoked."));
        expect(root.textContent).not.toContain("Copy checkpoint instructions");
        expect(calls).toEqual(beforeRevoke);
        expect(portalRevokes).toBe(1);
        if (f.recoverRevocation) {
          await act(async () => render(null,root));
          await views.pop()?.done();
          host = await fixture.restart();
          journal = await host.appKv();
          const afterRestart = await createView();
          views.push(afterRestart);
          await renderView(afterRestart);
          await enterExact(shared.id);
          expect(calls).toEqual(beforeRevoke);
          await click("Check saved status");
          beforeRevoke.push("readAgentProgress");
          await vi.waitFor(() => expect(root.textContent).toContain("This checkpoint is unavailable"));
          await click("If you shared it, check revocation");
          beforeRevoke.push("checkAgentProgressRevocation");
          await vi.waitFor(() => expect(root.textContent).toContain("Portal recorded revocation for this checkpoint."));
          expect(calls).toEqual(beforeRevoke);
          expect(portalRevokes).toBe(1);
          expect(afterRestart.requests).toEqual([]);
        }
        const afterRevoke = await fixtureForApp();
        try { await visit(afterRevoke,"progress-reader@acme.test",false,shared); }
        finally { await afterRevoke.close(); }
      }
    } finally {
      render(null,root); root.remove();
      await Promise.all(views.map(view => view.done()));
    }
  };
  const visit = async (fixture: typeof readerFixture, email:string, named:boolean, expected:Checkpoint) => {
    const {host,active} = await connect(fixture,email);
    const {c,mini,kv,requests,done} = await make(GRAPH,undefined,mini => { mini.context = active; });
    const root = document.createElement("div");
    document.body.append(root);
    const original = mini.cap;
    const calls: unknown[] = [];
    mini.cap = async (name,op,args) => {
      if (name !== "portal.api") return original(name,op,args);
      expect(op).toBe("readAgentProgress");
      calls.push(args);
      return host.appViewRequest<object>("POST", "/cap/portal.api/readAgentProgress", "p153-fixture-view", active, args);
    };
    const panel = () => root.querySelector('[aria-label="Saved Agent progress"]');
    try {
      c.set({inspectorOpen:true,inspectorTab:"plan"});
      await act(async () => render(<Inspector c={c} s={c.state} />,root));
      const before = structuredClone(kv);
      expect(calls).toEqual([]);
      const input = panel()?.querySelector("input");
      if (!input) throw new Error("Fixture recipient view is missing");
      await act(async () => { input.value = expected.id; input.dispatchEvent(new Event("input",{bubbles:true})); });
      expect(calls).toEqual([]);
      const button = panel()?.querySelector("button");
      if (!button || button.disabled) throw new Error("Fixture check was not enabled");
      await act(async () => { button.click(); });
      await vi.waitFor(() => expect(panel()?.textContent).toContain(named ? "Waiting for review" : "unavailable"));
      expect(calls).toEqual([{checkpointId:expected.id,expectedContext:active}]);
      if (named) {
        expect(panel()?.textContent).toContain("Sender-reported status, not live progress.");
        expect(panel()?.textContent).not.toContain("Revoke checkpoint access");
        expect([...need(panel(), "panel").querySelectorAll("time")].map(t => t.dateTime)).toEqual(
          [expected.observedAt,expected.sharedAt,expected.expiresAt].map(ms => new Date(ms).toISOString()));
      } else {
        expect(panel()?.textContent).not.toContain("Waiting for review");
        expect(panel()?.querySelector("time")).toBeNull();
      }
      await act(async () => { window.dispatchEvent(new Event("focus")); });
      expect(panel()?.querySelector("time")).toBeNull();
      expect(calls).toHaveLength(1);
      expect(requests).toEqual([]);
      expect(kv).toEqual(before);
    } finally {
      render(null,root); root.remove();
      await done();
    }
  };
  try {
    const readByTeammates = async (checkpoint: Checkpoint) => {
      await visit(readerFixture,"progress-reader@acme.test",true,checkpoint);
      await visit(otherFixture,"other-reader@acme.test",false,checkpoint);
    };
    if (senderFixture) await share(senderFixture,readByTeammates);
    else await readByTeammates(f);
  } finally {
    vi.unstubAllEnvs();
    await Promise.all([readerFixture.close(),otherFixture.close(),senderFixture?.close()]);
  }
}, 30_000);
