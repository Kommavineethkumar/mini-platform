// @vitest-environment happy-dom
// Restore default and undo through the store: what stays open, what one undo step returns, and the one-step rule for presets.
import { beforeEach, describe, expect, it } from "vitest";
import { CORE, type ShellLayout } from "./layout";
import { emptyHistory } from "./layoutHistory";
import { canUndoLayoutChange, focusedId, insertItem, layout, layoutHistory, moveItem, recordLayout, restoreDefaultArrangement, swapItems, undoLayout } from "./store";

const pane = (id: string, extra: object = {}) => ({ id, appId: CORE, viewId: id, slot: "pane" as const, ...extra });
const three = (): ShellLayout => ({ mode: 3, items: [pane("a"), pane("b"), pane("c")] });

beforeEach(() => { layout.value = three(); focusedId.value = "b"; layoutHistory.value = emptyHistory; });

describe("restore default layout", () => {
  it("collapses to one pane, keeps the others, and undoes in one step", () => {
    const before = layout.value;
    expect(restoreDefaultArrangement()).toEqual({ changed: true, kept: 2 });
    expect(layout.value.mode).toBe(1);
    expect(layout.value.items.map((i) => i.id)).toEqual(["b", "a", "c"]);
    expect(focusedId.value).toBe("b");
    expect(canUndoLayoutChange.value).toBe(true);
    expect(undoLayout()).toBe(true);
    expect(layout.value).toEqual(before);
    expect(canUndoLayoutChange.value).toBe(false);
    expect(undoLayout()).toBe(false);
  });

  it("does nothing, and records nothing, when already default", () => {
    layout.value = { mode: 1, items: [pane("a")] };
    expect(restoreDefaultArrangement().changed).toBe(false);
    expect(canUndoLayoutChange.value).toBe(false);
  });
});

describe("undo", () => {
  it("a move that changes nothing leaves no step, so Undo is never a press that does nothing", () => {
    moveItem("a", { slot: "pane", index: 0 });
    insertItem("a", 0);
    swapItems(1, 1);
    expect(canUndoLayoutChange.value).toBe(false);
  });

  it("steps back through swap, insert and move", () => {
    const l0 = layout.value;
    swapItems(0, 1);
    const l1 = layout.value;
    expect(l1.items.map((i) => i.id)).not.toEqual(l0.items.map((i) => i.id));
    insertItem("c", 0);
    moveItem("a", { slot: "dock" });
    expect(layout.value.items.find((i) => i.id === "a")!.slot).toBe("dock");
    undoLayout();
    undoLayout();
    expect(layout.value).toEqual(l1);
    undoLayout();
    expect(layout.value).toEqual(l0);
  });

  it("is bounded", () => {
    for (let i = 0; i < 30; i++) { layout.value = { mode: 1, items: [pane(`v${i}`)] }; recordLayout(); }
    expect(layoutHistory.value.past).toHaveLength(20);
  });
});
