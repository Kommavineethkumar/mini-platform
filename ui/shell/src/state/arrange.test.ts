import { describe, expect, it } from "vitest";
import { createArrangeOps, FINE_STEP, type ArrangeEnv } from "./arrange";
import { columns, dockOf, weights, type ShellLayout, type ViewItem } from "./layout";

const item = (appId: string, slot: ViewItem["slot"] = "pane", extra: Partial<ViewItem> = {}): ViewItem => ({ id: `${appId}1`, appId, viewId: "main", slot, ...extra }) as ViewItem;
function setup(l: ShellLayout, extra: Partial<ArrangeEnv> = {}, row = 1200) {
  const s = { layout: l, focus: undefined as string | undefined };
  const env: ArrangeEnv = {
    layout: () => s.layout,
    commit: (next, focus) => { s.layout = next; s.focus = focus; },
    maxCols: () => 3,
    widths: () => { const w = weights(columns(s.layout)); const sum = w.reduce((a, b) => a + b, 0) || 1; return w.map((x) => (x / sum) * row); },
    areaHeight: () => 800,
    title: (i) => i.appId,
    slots: () => ["pane", "dock", "sidebar-panel"],
    ...extra,
  };
  return { s, ops: createArrangeOps(env) };
}
const two = (): ShellLayout => ({ mode: 2, items: [item("a"), item("b")] });

describe("grips", () => {
  it("lists the snap points between the minimum and the maximum", () => {
    const { ops } = setup(two());
    expect(ops.snapPoints(0).map((p) => [p.label, p.px])).toEqual([["minimum", 280], ["one quarter", 300], ["one third", 400], ["half", 600], ["two thirds", 800], ["three quarters", 900], ["maximum", 920]]);
    expect(ops.snapPoints(1)).toEqual([]);
    expect(ops.snapPoints("dock")).toEqual([]);
  });
  it("reports the value in words", () => {
    const { ops } = setup(two());
    expect(ops.value(0)).toEqual({ now: 50, min: 23, max: 77, text: "a 50 percent, b 50 percent" });
    expect(ops.sizes(0)).toEqual([600, 600]);
  });
  it("steps to the next snap point and says where it landed", () => {
    const { ops, s } = setup(two());
    const r = ops.run({ kind: "resize", grip: 0, step: "snap", dir: 1 }, "a1");
    expect(r).toEqual({ ok: true, announce: "Snapped to two thirds. a 67 percent, b 33 percent.", focus: { itemId: "a1" } });
    expect(columns(s.layout).map((c) => c.size)).toEqual([800, 400]);
    expect(ops.run({ kind: "resize", grip: 0, step: "snap", dir: -1 }, "a1").announce).toBe("Snapped to half. a 50 percent, b 50 percent.");
  });
  it("moves by a fine step", () => {
    const { ops, s } = setup(two());
    expect(ops.run({ kind: "resize", grip: 0, step: "fine", dir: -1 }, "a1").announce).toBe("a 48 percent, b 52 percent.");
    expect(columns(s.layout)[0]!.size).toBe(600 - FINE_STEP);
  });
  it("jumps to a chosen snap point and restores what it had", () => {
    const { ops } = setup(two());
    const before = ops.sizes(0);
    expect(ops.run({ kind: "resizeTo", grip: 0, snap: 410 }, "a1").announce).toBe("Snapped to one third. a 33 percent, b 67 percent.");
    expect(ops.run({ kind: "restore", grip: 0, sizes: before }, "a1").announce).toBe("Size restored. a 50 percent, b 50 percent.");
  });
  it("says why it cannot resize", () => {
    const one = setup({ mode: 1, items: [item("a")] });
    expect(one.ops.run({ kind: "resize", grip: 0, step: "fine", dir: 1 }, "a1")).toMatchObject({ ok: false, announce: "Cannot resize: there is only one pane." });
    expect(one.ops.can({ kind: "resize", grip: "dock", step: "fine", dir: 1 }, "a1")).toEqual({ ok: false, reason: "Cannot resize: nothing is docked." });
    const max = setup({ mode: 2, items: [item("a", "pane", { size: 920 }), item("b", "pane", { size: 280 })] });
    expect(max.ops.can({ kind: "resize", grip: 0, step: "snap", dir: 1 }, "a1")).toEqual({ ok: false, reason: "Cannot resize: already at the maximum." });
  });
  it("resizes the dock by height", () => {
    const { ops, s } = setup({ mode: 2, items: [item("a"), item("b"), item("d", "dock", { size: 200 })] });
    expect(ops.value("dock")).toEqual({ now: 25, min: 15, max: 80, text: "d 25 percent of the height" });
    expect(ops.snapPoints("dock").map((p) => p.label)).toContain("half");
    const r = ops.run({ kind: "resizeTo", grip: "dock", snap: 400 }, "d1");
    expect(r.announce).toBe("Snapped to half. d 50 percent of the height.");
    expect(r.focus).toEqual({ itemId: "d1" });
    expect(dockOf(s.layout)!.size).toBe(400);
  });
});

describe("moving panes", () => {
  it("swaps with the neighbour and says where the pane is now", () => {
    const { ops, s } = setup(two());
    expect(ops.run({ kind: "movePane", dir: "right" }, "a1")).toEqual({ ok: true, announce: "a moved to the right of b. 2 panes.", focus: { itemId: "a1" } });
    expect(columns(s.layout).map((c) => c.id)).toEqual(["b1", "a1"]);
    expect(s.focus).toBe("a1");
  });
  it("refuses at the edge, in words, and changes nothing", () => {
    const { ops, s } = setup(two());
    const before = s.layout;
    expect(ops.run({ kind: "movePane", dir: "left" }, "a1")).toEqual({ ok: false, announce: "Cannot move left: a is already at the left edge.", focus: { itemId: "a1" } });
    expect(s.layout).toBe(before);
  });
  it("stacks a pane in the dock and brings it back up", () => {
    const { ops, s } = setup(two());
    expect(ops.run({ kind: "split", axis: "row" }, "b1").announce).toBe("b stacked below a.");
    expect(dockOf(s.layout)?.id).toBe("b1");
    expect(ops.can({ kind: "movePane", dir: "down" }, "b1")).toEqual({ ok: false, reason: "Cannot split: b is already stacked." });
    expect(ops.run({ kind: "movePane", dir: "up" }, "b1").announce).toBe("b moved to the right of a. 2 panes.");
    expect(ops.can({ kind: "split", axis: "row" }, "a1").ok).toBe(true);
  });
  it("will not stack the only pane", () => {
    const { ops } = setup({ mode: 1, items: [item("a")] });
    expect(ops.can({ kind: "split", axis: "row" }, "a1")).toEqual({ ok: false, reason: "Cannot split: only one pane is open." });
  });
  it("moves to a named slot", () => {
    const { ops, s } = setup(two());
    expect(ops.run({ kind: "moveTo", target: { slot: "sidebar-panel" } }, "b1").announce).toBe("b moved to the sidebar panel.");
    expect(s.layout.items.find((i) => i.id === "b1")!.slot).toBe("sidebar-panel");
    expect(ops.can({ kind: "moveTo", target: { slot: "sidebar-panel" } }, "b1")).toEqual({ ok: false, reason: "Cannot move: b is already there." });
  });
  it("respects the slots a view declares", () => {
    const { ops } = setup(two(), { slots: () => ["pane"] });
    expect(ops.can({ kind: "moveTo", target: { slot: "dock" } }, "a1")).toEqual({ ok: false, reason: "Cannot move: a cannot be shown there." });
    expect(ops.can({ kind: "split", axis: "row" }, "a1")).toEqual({ ok: false, reason: "Cannot split: a cannot be docked." });
  });
  it("will not swap a view into a slot it does not declare", () => {
    const layout: ShellLayout = { mode: 2, items: [item("a"), item("b"), item("c", "sidebar-panel")] };
    const { s, ops } = setup(layout, { slots: (i) => (i.appId === "c" ? ["pane", "dock", "sidebar-panel"] : ["pane"]) });
    const move = { kind: "moveTo", target: { slot: "pane", index: 1 } } as const;
    expect(ops.can(move, "c1")).toEqual({ ok: false, reason: "Cannot move: b cannot be shown in the sidebar panel." });
    expect(ops.run(move, "c1").ok).toBe(false);
    expect(s.layout).toBe(layout);
  });
  it("also refuses stacking or moving up when the displaced view cannot take the other place", () => {
    const docked: ShellLayout = { mode: 2, items: [item("a"), item("b"), item("d", "dock")] };
    const full = setup(docked, { slots: (i) => (i.appId === "b" ? ["pane"] : ["pane", "dock"]), maxCols: () => 2 });
    expect(full.ops.can({ kind: "movePane", dir: "up" }, "d1")).toEqual({ ok: false, reason: "Cannot move up: b cannot be shown in the dock." });
    expect(full.ops.run({ kind: "movePane", dir: "up" }, "d1").ok).toBe(false);
    expect(full.s.layout).toBe(docked);
    const stack = setup(docked, { slots: (i) => (i.appId === "d" ? ["dock"] : ["pane", "dock"]) });
    expect(stack.ops.can({ kind: "split", axis: "row" }, "a1")).toEqual({ ok: false, reason: "Cannot split: d cannot be shown in the pane." });
  });
  it("answers for a view that is gone", () => {
    const { ops } = setup(two());
    expect(ops.run({ kind: "movePane", dir: "left" }, "zz")).toEqual({ ok: false, announce: "That view is not open any more.", focus: null });
  });
});

describe("attach, detach and merge", () => {
  it("attaches a docked view as a new column", () => {
    const { ops, s } = setup({ mode: 2, items: [item("a"), item("b"), item("d", "dock")] });
    expect(ops.run({ kind: "attachBeside", side: "right" }, "d1").announce).toBe("d moved to the right of b. 3 panes.");
    expect(columns(s.layout).map((c) => c.id)).toEqual(["a1", "b1", "d1"]);
    expect(ops.can({ kind: "attachBeside", side: "left" }, "a1")).toEqual({ ok: false, reason: "Cannot attach: this window already has 3 panes." });
  });
  it("opens a second copy of a column through the window", () => {
    const calls: string[] = [];
    const { ops, s } = setup(two(), { openBeside: (i, side) => { calls.push(`${i.id}:${side}`); s.layout = { mode: 3, items: [...s.layout.items, item("c")] }; return "c1"; } });
    expect(ops.run({ kind: "split", axis: "column" }, "a1")).toEqual({ ok: true, announce: "a opened to the right of b. 3 panes.", focus: { itemId: "c1" } });
    expect(calls).toEqual(["a1:right"]);
    expect(setup(two()).ops.can({ kind: "attachBeside", side: "right" }, "a1")).toEqual({ ok: false, reason: "Cannot attach: this window cannot open another copy." });
  });
  it("detaches to a new window when the window can", () => {
    expect(setup(two()).ops.can({ kind: "detach" }, "a1")).toEqual({ ok: false, reason: "Cannot detach: this window cannot open new windows." });
    expect(setup(two(), { detach: () => true }).ops.run({ kind: "detach" }, "a1")).toEqual({ ok: true, announce: "a detached to a new window. Focus is in a.", focus: { itemId: "a1", windowId: "new" } });
    expect(setup(two(), { detach: () => false }).ops.run({ kind: "detach" }, "a1")).toMatchObject({ ok: false, announce: "Cannot detach: a could not be moved to a new window." });
  });
  it("merges into a named window", () => {
    expect(setup(two()).ops.can({ kind: "merge", into: "main" }, "a1")).toEqual({ ok: false, reason: "Cannot merge: there is no other window." });
    const w = setup(two(), { merge: () => true, windowTitle: (id) => (id === "main" ? "Main" : undefined) });
    expect(w.ops.run({ kind: "merge", into: "main" }, "a1")).toEqual({ ok: true, announce: "a merged into Main.", focus: { itemId: "a1", windowId: "main" } });
    expect(w.ops.run({ kind: "merge", into: "win_9" }, "a1").announce).toBe("a merged into the other window.");
    expect(w.ops.can({ kind: "merge", into: "" }, "a1")).toEqual({ ok: false, reason: "Cannot merge: choose a window." });
  });
});
