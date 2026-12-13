// @vitest-environment happy-dom
// AGT-07: the task graph drawn as node boxes in dependency layers. The pure layout (layers, rows, arrows, arrow-key
// steps), the "Waits on" words, and the card: boxes per layer with status and their own actions, arrow keys between
// boxes, and the List view with the same actions.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, describe, expect, it, vi } from "vitest";
import { parseGraph, waitsOn, type GraphRecovery, type TaskGraph } from "../src/core/task-graph";
import { TaskGraphCard } from "../src/ui/TaskGraphCard";
import { Inspector } from "../src/ui/Inspector";
import type { Controller, UiState } from "../src/ui/controller";
import { layoutGraph, stepLayout } from "../src/ui/taskGraphLayout";

const node = (id: string, dependsOn: string[] = []) => ({ id, dependsOn });
function need<T>(value: T | null | undefined, what: string): T {
  if (value === null || value === undefined) throw new Error(`Missing ${what}`);
  return value;
}
/** Sets the statuses of a graph's nodes by id. */
const set = (g: TaskGraph, statuses: Record<string, TaskGraph["nodes"][number]["status"]>) => {
  for (const n of g.nodes) n.status = statuses[n.id] ?? n.status;
};

// The vision's graph (agent.html#flow=AGT-07): read, compare, a review, then the step that waits on the review.
const VISION = {
  title: "Q3 invoices vs budget",
  nodes: [
    { id: "read", title: "Read data", kind: "read", task: "Read the invoices." },
    { id: "compare", title: "Compare", kind: "read", task: "Compare with the budget.", dependsOn: ["read"] },
    { id: "review", title: "Review: figures", kind: "review", task: "Check the figures.", dependsOn: ["compare"] },
    { id: "draft", title: "Draft note", kind: "apply", task: "Write the note.", dependsOn: ["review"] },
  ],
};
const DIAMOND = {
  title: "Friendlier greeting",
  nodes: [
    { id: "src", title: "Read source", kind: "read", task: "Read src/greet.ts." },
    { id: "docs", title: "Read docs", kind: "read", task: "Read README.md." },
    { id: "review", title: "Review the change", kind: "review", task: "Approve the greeting change.", dependsOn: ["src", "docs"] },
    { id: "apply", title: "Apply the change", kind: "apply", task: "Rewrite the greeting.", dependsOn: ["review"] },
  ],
};

function graphOf(input: unknown): TaskGraph {
  const r = parseGraph(input, { now: 1, newId: (p) => `${p}_1` });
  if ("error" in r) throw new Error(r.error);
  return r.graph;
}

describe("layoutGraph", () => {
  it("puts each node one layer after the furthest node it depends on", () => {
    const l = layoutGraph([node("a"), node("b"), node("c", ["a"]), node("d", ["a", "c"]), node("e", ["b"])]);
    expect(l.layers).toEqual([["a", "b"], ["c", "e"], ["d"]]);
    expect(l.place.get("d")).toEqual({ layer: 2, row: 0 });
    expect(l.edges).toEqual([{ from: "a", to: "c" }, { from: "a", to: "d" }, { from: "c", to: "d" }, { from: "b", to: "e" }]);
  });

  it("orders a layer by where its dependencies sit, keeping the graph's order on a tie", () => {
    // "x" comes first in the graph but waits on the lower start node, so it is drawn lower.
    const l = layoutGraph([node("top"), node("bottom"), node("x", ["bottom"]), node("y", ["top"]), node("z", ["top"])]);
    expect(l.layers[1]).toEqual(["y", "z", "x"]);
  });

  it("draws a chain as one node per layer and an empty graph as nothing", () => {
    expect(layoutGraph(graphOf(VISION).nodes).layers).toEqual([["read"], ["compare"], ["review"], ["draft"]]);
    expect(layoutGraph([])).toEqual({ layers: [], place: new Map(), edges: [] });
  });

  it("ignores a dependency on a missing node or on itself, and a repeated one", () => {
    const l = layoutGraph([node("a", ["ghost", "a"]), node("b", ["a", "a"])]);
    expect(l.layers).toEqual([["a"], ["b"]]);
    expect(l.edges).toEqual([{ from: "a", to: "b" }]);
  });

  it("cuts a loop instead of looping (a saved graph never has one)", () => {
    const l = layoutGraph([node("a", ["c"]), node("b", ["a"]), node("c", ["b"])]);
    expect(l.layers.flat().sort()).toEqual(["a", "b", "c"]);
    for (const e of l.edges) expect(need(l.place.get(e.from), e.from).layer).toBeLessThan(need(l.place.get(e.to), e.to).layer);
  });
});

describe("stepLayout", () => {
  const l = layoutGraph([node("a"), node("b"), node("c", ["b"]), node("d", ["a", "c"])]);

  it("moves along the arrows to the next or previous layer, else to the nearest row", () => {
    expect(l.layers).toEqual([["a", "b"], ["c"], ["d"]]);
    expect(stepLayout(l, "b", "ArrowRight")).toBe("c");
    expect(stepLayout(l, "a", "ArrowRight")).toBe("c"); // nothing of a's in the next layer: the nearest row
    expect(stepLayout(l, "c", "ArrowLeft")).toBe("b"); // the node it waits on, not row 0
    expect(stepLayout(l, "d", "ArrowRight")).toBeUndefined();
    expect(stepLayout(l, "a", "ArrowLeft")).toBeUndefined();
  });

  it("moves up and down a layer, and Home / End to the first and last node", () => {
    expect(stepLayout(l, "a", "ArrowDown")).toBe("b");
    expect(stepLayout(l, "b", "ArrowDown")).toBeUndefined();
    expect(stepLayout(l, "b", "ArrowUp")).toBe("a");
    expect(stepLayout(l, "c", "End")).toBe("d");
    expect(stepLayout(l, "d", "Home")).toBe("a");
    expect(stepLayout(l, "a", "Home")).toBeUndefined();
    expect(stepLayout(l, "a", "Enter")).toBeUndefined();
  });
});

describe("waitsOn", () => {
  it("names the unfinished steps a waiting node depends on, and nothing for any other node", () => {
    const g = graphOf(DIAMOND);
    const [src, docs, review, apply] = ["src", "docs", "review", "apply"].map((id) => need(g.nodes.find((n) => n.id === id), id));
    expect(waitsOn(g, review).map((n) => n.id)).toEqual(["src", "docs"]);
    src.status = "done";
    expect(waitsOn(g, review).map((n) => n.id)).toEqual(["docs"]);
    docs.status = "done"; review.status = "awaiting_decision";
    expect(waitsOn(g, review)).toEqual([]);
    expect(waitsOn(g, apply).map((n) => n.title)).toEqual(["Review the change"]);
    review.status = "approved";
    expect(waitsOn(g, apply)).toEqual([]);
  });
});

describe("TaskGraphCard as node boxes", () => {
  const root = document.createElement("div");
  document.body.append(root);
  afterEach(() => act(() => render(null, root)));
  const show = (node: preact.ComponentChild) => act(() => render(node, root));
  const boxes = () => [...root.querySelectorAll<HTMLElement>(".tg-node")];
  const layers = () => [...root.querySelectorAll(".tg-col")].map((l) => [...l.querySelectorAll<HTMLElement>(".tg-node")].map((b) => b.dataset.node));
  const box = (id: string) => need(boxes().find((b) => b.dataset.node === id), `box ${id}`);
  const click = (b: HTMLButtonElement | undefined) => act(() => need(b, "button").click());
  const buttons = (label: string, within: ParentNode = root) => [...within.querySelectorAll("button")].filter((b) => b.textContent?.trim() === label);
  const key = (el: HTMLElement, k: string) => act(() => { el.dispatchEvent(new KeyboardEvent("keydown", { key: k, bubbles: true })); });

  it("draws the vision's graph as boxes in layers with connectors, each with its status and what it waits on", () => {
    const g = graphOf(VISION);
    set(g, { read: "done", compare: "done", review: "awaiting_decision" });
    show(<TaskGraphCard graph={g} onDecide={vi.fn()} onRetry={vi.fn()} onRun={vi.fn()} />);
    expect(layers()).toEqual([["read"], ["compare"], ["review"], ["draft"]]);
    expect(root.querySelectorAll(".tg-link")).toHaveLength(3);
    expect([...root.querySelectorAll(".tg-link")].every((l) => l.getAttribute("aria-hidden") === "true")).toBe(true);
    expect(box("read").getAttribute("aria-label")).toBe("Read data: done");
    expect(box("read").dataset.tone).toBe("ok");
    expect(box("review").textContent).toContain("needs your decision");
    expect(box("draft").querySelector(".tg-node-waits")?.textContent).toBe("Waits on “Review: figures”");
    expect(box("read").querySelector(".tg-node-waits")).toBeNull();
  });

  it("keeps each node's own actions in its box and calls the same callbacks", () => {
    const g = graphOf(DIAMOND);
    set(g, { src: "done", docs: "error" });
    need(g.nodes.find((n) => n.id === "docs"), "docs").error = "Mock model refused";
    const onRetry = vi.fn(), onDecide = vi.fn();
    show(<TaskGraphCard graph={g} onRetry={onRetry} onDecide={onDecide} onRun={vi.fn()} />);
    expect(layers()).toEqual([["src", "docs"], ["review"], ["apply"]]);
    expect(buttons("Retry")).toHaveLength(1);
    click(buttons("Retry", box("docs"))[0]);
    expect(onRetry).toHaveBeenCalledWith("docs");
    // The blocked review says why, beside what it waits on.
    expect(box("review").textContent).toContain("Waits on “Read docs”");
    expect(box("review").textContent).toContain("Blocked by “Read docs” (failed). Retry it to continue.");

    set(g, { docs: "done", review: "awaiting_decision" });
    show(<TaskGraphCard graph={{ ...g, nodes: g.nodes.map((n) => ({ ...n })) }} onRetry={onRetry} onDecide={onDecide} onRun={vi.fn()} />);
    click(buttons("Approve", box("review"))[0]);
    click(buttons("Don’t allow", box("review"))[0]);
    expect(onDecide.mock.calls).toEqual([["review", "approve"], ["review", "reject"]]);
    // A wait on a person's decision says so beside the Waits line.
    expect(box("apply").textContent).toContain("Waits on “Review the change”");
    expect(box("apply").textContent).toContain("Waiting on your decision: “Review the change”.");
  });

  it("is one tab stop, and the arrow keys move between boxes", () => {
    show(<TaskGraphCard graph={graphOf(DIAMOND)} />);
    // A plain wait is said once, as the Waits line.
    expect(box("review").textContent).toContain("Waits on “Read source”, “Read docs”");
    expect(box("review").textContent).not.toContain("Waiting on");
    expect(boxes().map((b) => b.tabIndex)).toEqual([0, -1, -1, -1]);
    box("src").focus();
    key(box("src"), "ArrowDown");
    expect(document.activeElement).toBe(box("docs"));
    key(box("docs"), "ArrowRight");
    expect(document.activeElement).toBe(box("review"));
    key(box("review"), "End");
    expect(document.activeElement).toBe(box("apply"));
    expect(boxes().filter((b) => b.tabIndex === 0).map((b) => b.dataset.node)).toEqual(["apply"]);
    key(box("apply"), "Home");
    expect(document.activeElement).toBe(box("src"));
  });

  it("switches to a list with the same nodes and actions, and back", () => {
    const g = graphOf(DIAMOND);
    set(g, { src: "done", docs: "done", review: "awaiting_decision" });
    const onDecide = vi.fn();
    show(<TaskGraphCard graph={g} onDecide={onDecide} />);
    const tab = (label: string) => [...root.querySelectorAll<HTMLButtonElement>('[role="tab"]')].find((b) => b.textContent === label);
    expect(tab("Graph")?.getAttribute("aria-selected")).toBe("true");
    click(tab("List"));
    expect(boxes()).toHaveLength(0);
    const rows = [...root.querySelectorAll("ol > li")];
    expect(rows.map((r) => r.getAttribute("aria-label"))).toEqual(["Read source: done", "Read docs: done", "Review the change: needs your decision", "Apply the change: waiting"]);
    click(buttons("Approve")[0]);
    expect(onDecide).toHaveBeenCalledWith("review", "approve");
    click(tab("Graph"));
    expect(boxes()).toHaveLength(4);
  });
});

it("checks interrupted worker records once even when the recover button is clicked twice before repaint", async () => {
  const root = document.body.appendChild(document.createElement("div"));
  const graph = graphOf(DIAMOND);
  set(graph, { apply: "outcome_unknown" });
  const inspect = vi.fn(async () => ({ steps: [{ id: "apply", title: "Apply the change", kind: "apply" as const, evidence: "unknown" as const }] }));
  try {
    await act(() => render(<TaskGraphCard graph={graph} onInspect={inspect} />, root));
    const button = (label: string) => need([...root.querySelectorAll("button")].find((b) => b.textContent === label), label);
    await act(async () => {
      const recovery = button("Check what ran");
      recovery.click();
      recovery.click();
    });
    expect(inspect).toHaveBeenCalledTimes(1);
    expect(root.textContent).toContain("Apply the change: Outcome unknown.");
    await act(async () => { button("Check again").click(); });
    expect(inspect).toHaveBeenCalledTimes(2);
  } finally {
    await act(() => render(null, root));
    root.remove();
  }
});

it("keeps the last worker evidence during a failed recheck without unlocking the plan", async () => {
  const root = document.body.appendChild(document.createElement("div"));
  const graph = graphOf(DIAMOND);
  set(graph, { src: "done", docs: "done", review: "approved", apply: "outcome_unknown" });
  const report = (evidence: "error" | "done"): GraphRecovery => ({ steps: [
    { id: "apply", title: "Apply the change", kind: "apply", evidence },
  ] });
  let fail!: (error: Error) => void;
  const held = new Promise<never>((_, reject) => { fail = reject; });
  const inspect = vi.fn<() => Promise<GraphRecovery>>().mockResolvedValueOnce(report("error"))
    .mockReturnValueOnce(held).mockResolvedValueOnce(report("done"));
  const run = vi.fn(), retry = vi.fn();
  const button = (label: string) => [...root.querySelectorAll("button")].find(b => b.textContent === label);
  try {
    await act(() => render(<TaskGraphCard graph={graph} onRun={run} onRetry={retry} onInspect={inspect} />, root));
    await act(async () => button("Check what ran")?.click());
    expect(root.textContent).toContain("Apply the change: Worker reported an error.");
    const again = need(button("Check again"), "Check again");
    await act(() => { again.click(); again.click(); });
    expect(inspect).toHaveBeenCalledTimes(2);
    expect(root.textContent).toContain("Apply the change: Worker reported an error.");
    expect(root.textContent).toContain("Showing the last records Mini could read.");
    await act(async () => { fail(new Error("Fixture store temporarily unavailable")); });
    expect(root.querySelector('[role="alert"]')?.textContent).toContain("Fixture store temporarily unavailable");
    expect(root.textContent).toContain("Apply the change: Worker reported an error.");
    expect(root.textContent).toContain("Showing the last records Mini could read.");
    expect(button("Run ready steps")?.disabled).toBe(true);
    expect(button("Retry")).toBeUndefined();
    await act(async () => button("Check again")?.click());
    expect(inspect).toHaveBeenCalledTimes(3);
    expect(root.textContent).toContain("Apply the change: Worker reported completion.");
    expect(root.textContent).not.toContain("Showing the last records Mini could read.");
    expect(run).not.toHaveBeenCalled();
    expect(retry).not.toHaveBeenCalled();
  } finally {
    await act(() => render(null, root));
    root.remove();
  }
});

it("removes saved worker evidence and retires its controls when Inspector changes project", async () => {
  const root = document.body.appendChild(document.createElement("div"));
  const graph = graphOf(DIAMOND);
  set(graph, { src: "done", docs: "done", review: "approved", apply: "outcome_unknown" });
  const changes = new Set<() => void>();
  const mini = { context: { account: "fixture", org: "fixture", workspace: "fixture", project: "first" },
    on: (type: string, listener: () => void) => { if (type === "context") changes.add(listener); return () => changes.delete(listener); },
  };
  const first: GraphRecovery = { steps: [{ id: "apply", title: "Last private fixture", kind: "apply", evidence: "done" }] };
  let finish!: (value: GraphRecovery) => void;
  const held = new Promise<GraphRecovery>(resolve => { finish = resolve; });
  const inspect = vi.fn<() => Promise<GraphRecovery>>().mockResolvedValueOnce(first).mockReturnValueOnce(held);
  const state = { inspectorOpen: true, inspectorTab: "plan", session: { running: false },
    conv: { id: "fixture-chat", activeGraphId: graph.id }, taskGraph: graph, runs: {},
  } as unknown as UiState;
  const c = { state, mini, todoItems: () => [], loadTaskGraph: async () => {}, ownsTaskGraph: () => false,
    canPreviewTaskGraphProgress: () => false, inspectTaskGraph: inspect,
  } as unknown as Controller;
  const button = (label: string) => [...root.querySelectorAll("button")].find(b => b.textContent === label);
  const move = (project: string) => { mini.context = { ...mini.context, project }; changes.forEach(listener => listener()); };
  try {
    await act(() => render(<Inspector c={c} s={state} />, root));
    // A scope update must also repaint controls when no check was ever opened yet.
    await act(() => move("before-first-check"));
    await act(async () => need(button("Check what ran"), "Check what ran").click());
    expect(root.textContent).toContain("Last private fixture");
    const stale = need(button("Check again"), "Check again");
    await act(() => { move("second"); stale.click(); });
    expect(inspect).toHaveBeenCalledTimes(1);
    expect(root.textContent).not.toContain("Last private fixture");

    await act(() => need(button("Check what ran"), "Check what ran").click());
    expect(inspect).toHaveBeenCalledTimes(2);
    await act(async () => { move("third"); finish(first); await held; });
    expect(root.textContent).not.toContain("Last private fixture");
    expect(button("Check what ran")).toBeDefined();
  } finally {
    finish(first);
    await act(() => render(null, root));
    root.remove();
  }
});

it("retries one exact read of a completed saved plan without restarting or changing it", async () => {
  const root = document.body.appendChild(document.createElement("div"));
  const graph = graphOf(DIAMOND);
  set(graph, { src: "done", docs: "done", review: "approved", apply: "done" });
  const state = { inspectorOpen: true, inspectorTab: "plan", session: { running: false },
    conv: { id: "fixture-chat", activeGraphId: graph.id }, taskGraph: graph, runs: {},
  } as unknown as UiState;
  let finish!: () => void;
  const held = new Promise<void>(resolve => { finish = resolve; });
  const read = vi.fn<Controller["loadTaskGraph"]>().mockRejectedValueOnce(new Error("Fixture store unavailable")).mockReturnValueOnce(held);
  const run = vi.fn(), decide = vi.fn(), retryNode = vi.fn();
  const c = { state, mini: { context: { account: "fixture", workspace: "fixture", project: "fixture-project" } }, todoItems: () => [],
    loadTaskGraph: read, ownsTaskGraph: () => false, canPreviewTaskGraphProgress: () => false,
    runTaskGraph: run, decideTaskGraphNode: decide, retryTaskGraphNode: retryNode,
  } as unknown as Controller;
  const button = () => [...root.querySelectorAll<HTMLButtonElement>("button")].find(b => b.textContent === "Retry saved plan");
  try {
    await act(async () => render(<Inspector c={c} s={state} />, root));
    await vi.waitFor(() => expect(root.textContent).toContain("Could not refresh this plan"));
    expect(root.textContent).toContain("Review the change");
    expect(read).toHaveBeenCalledExactlyOnceWith(graph.id, { readOnly: true });
    const retry = need(button(), "Retry saved plan");
    // The old Plan control may still be painted when the controller selects another tab.
    await act(() => { state.inspectorTab = "run"; retry.click(); state.inspectorTab = "plan"; });
    expect(read).toHaveBeenCalledTimes(1);
    await act(() => { retry.click(); retry.click(); });
    expect(read.mock.calls).toEqual([[graph.id, { readOnly: true }], [graph.id, { readOnly: true }]]);
    expect(root.textContent).toContain("Checking the saved plan");
    await act(async () => { finish(); await held; });
    await vi.waitFor(() => expect(root.textContent).not.toContain("Could not refresh this plan"));
    expect(root.textContent).not.toContain("Checking the saved plan");
    expect(root.textContent).toContain("Review the change");
    expect(button()).toBeUndefined();
    await act(() => retry.click());
    expect(read).toHaveBeenCalledTimes(2);
    expect(run).not.toHaveBeenCalled();
    expect(decide).not.toHaveBeenCalled();
    expect(retryNode).not.toHaveBeenCalled();
  } finally {
    finish();
    await act(() => render(null, root));
    root.remove();
  }
});
