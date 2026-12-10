// @vitest-environment happy-dom
// AGT-11: an app opens one of its views and names it (`openView` with `undoName`): the shell says "Opened “name” in a
// pane", with Undo that puts the panes back only while they are as that open left them.
import { beforeEach, describe, expect, it } from "vitest";
import { CORE, type ShellLayout } from "./layout";
import { emptyHistory } from "./layoutHistory";
import { focusedId, layout, layoutHistory, moveItem, openViewUndoable, toasts } from "./store";

const pane = (id: string, extra: object = {}) => ({ id, appId: CORE, viewId: id, slot: "pane" as const, ...extra });
const one = (): ShellLayout => ({ mode: 1, items: [pane("tasks")] });
function last() {
  const t = toasts.value[toasts.value.length - 1];
  if (!t) throw new Error("no toast");
  return t;
}
/** Press the toast's button, as the person would. */
const press = (t: { onAction?: () => void }) => { if (!t.onAction) throw new Error("no action"); t.onAction(); };

beforeEach(() => { layout.value = one(); focusedId.value = "tasks"; layoutHistory.value = emptyHistory; toasts.value = []; });

describe("openViewUndoable", () => {
  it("opens the view, says so with the name, and Undo puts the panes back as they were", () => {
    const before = layout.value;
    const id = openViewUndoable({ appId: CORE, viewId: "requests", slot: "pane" }, "Tidy Downloads", "Agent");
    expect(id).toBeTruthy();
    expect(layout.value.items.some((i) => i.id === id && i.slot === "pane")).toBe(true);
    const t = last();
    expect(t.text).toBe("Opened “Tidy Downloads” in a pane");
    expect(t.action).toBe("Undo");
    expect(t.undo).toBe(true);
    expect(t.from).toBe("Agent");
    press(t);
    expect(layout.value).toEqual(before);
    expect(layoutHistory.value.past).toHaveLength(0);
  });

  it("puts nothing back once the panes changed since, and says so", () => {
    openViewUndoable({ appId: CORE, viewId: "requests", slot: "pane" }, "Weekly report");
    const t = last();
    moveItem(layout.value.items[0]?.id ?? "", { slot: "dock" });
    const changed = layout.value;
    press(t);
    expect(layout.value).toBe(changed);
    expect(last().text).toBe("The panes changed since, so nothing was put back.");
  });

  it("re-focusing a pane already open says so without Undo; an open that changes nothing says nothing", () => {
    layout.value = { mode: 2, items: [pane("tasks"), pane("requests", { viewId: "requests" })] };
    openViewUndoable({ appId: CORE, viewId: "requests", slot: "pane", params: { id: "r1" } }, "Weekly report");
    const t = last();
    expect(t.text).toBe("Opened “Weekly report” in a pane");
    expect(t.action).toBeUndefined();
    expect(layoutHistory.value.past).toHaveLength(0);
    toasts.value = [];
    openViewUndoable({ appId: CORE, viewId: "requests", slot: "pane", params: { id: "r1" } }, "Weekly report");
    expect(toasts.value).toHaveLength(0);
  });

  it("cuts a long name in the toast", () => {
    openViewUndoable({ appId: CORE, viewId: "requests", slot: "pane" }, "x".repeat(120));
    expect(last().text).toBe(`Opened “${"x".repeat(79)}…” in a pane`);
  });
});
