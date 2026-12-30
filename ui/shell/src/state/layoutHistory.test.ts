import { describe, expect, it } from "vitest";
import type { ShellLayout, ViewItem } from "./layout";
import { HISTORY_LIMIT, canUndoLayout, emptyHistory, hiddenAfterRestore, popLayout, pushLayout, restoreDefaultLayout, sameLayout } from "./layoutHistory";

const item = (id: string, slot: ViewItem["slot"] = "pane", extra: Partial<ViewItem> = {}): ViewItem => ({ id, appId: "a", viewId: id, slot, ...extra });
const lay = (mode: ShellLayout["mode"], ...items: ViewItem[]): ShellLayout => ({ mode, items });

describe("layout history", () => {
  it("starts empty and pops nothing", () => {
    expect(canUndoLayout(emptyHistory)).toBe(false);
    expect(popLayout(emptyHistory)).toBeNull();
  });

  it("pushes and pops newest first", () => {
    const a = lay(1, item("a")), b = lay(2, item("a"), item("b"));
    const h = pushLayout(pushLayout(emptyHistory, a), b);
    const r1 = popLayout(h)!;
    expect(r1.layout).toBe(b);
    expect(popLayout(r1.history)!.layout).toBe(a);
    expect(popLayout(popLayout(r1.history)!.history)).toBeNull();
  });

  it("goes back to the home page, which is a layout with no panes", () => {
    const home = lay(1), r = popLayout(pushLayout(pushLayout(emptyHistory, lay(1, item("older"))), home));
    expect(r?.layout).toBe(home);
    expect(r?.history.past).toHaveLength(1);
  });

  it("ignores a repeat of the newest entry", () => {
    const a = lay(1, item("a"));
    const h = pushLayout(emptyHistory, a);
    expect(pushLayout(h, JSON.parse(JSON.stringify(a)))).toBe(h);
    expect(sameLayout(a, lay(1, item("a", "pane", { size: 2 })))).toBe(false);
  });

  it("keeps the last HISTORY_LIMIT snapshots", () => {
    let h = emptyHistory;
    for (let i = 0; i < HISTORY_LIMIT + 5; i++) h = pushLayout(h, lay(1, item(`v${i}`)));
    expect(h.past).toHaveLength(HISTORY_LIMIT);
    expect(h.past[0].items[0].id).toBe("v5");
    expect(popLayout(h)!.layout.items[0].id).toBe(`v${HISTORY_LIMIT + 4}`);
  });

  it("does not mutate the history it is given", () => {
    const h = pushLayout(emptyHistory, lay(1, item("a")));
    popLayout(h);
    pushLayout(h, lay(1, item("b")));
    expect(h.past).toHaveLength(1);
  });
});

describe("restoreDefaultLayout", () => {
  it("makes one pane, no dock, no sizes, and keeps every view", () => {
    const l: ShellLayout = { mode: 3, dockSpan: "all", items: [
      item("a", "pane", { size: 2, col: 0 }), item("b", "pane", { size: 1, col: 2 }), item("c", "pane"), item("d", "dock", { size: 300 }), item("s", "sidebar-panel"),
    ] };
    const r = restoreDefaultLayout(l, "b");
    expect(r.mode).toBe(1);
    expect(r.dockSpan).toBeUndefined();
    expect(r.items.map((i) => i.id)).toEqual(["b", "a", "c", "d", "s"]);
    expect(r.items.filter((i) => i.slot === "pane").map((i) => i.id)).toEqual(["b", "a", "c", "d"]);
    expect(r.items.some((i) => i.slot === "dock" || i.size !== undefined || i.col !== undefined)).toBe(false);
    expect(r.items.find((i) => i.id === "s")!.slot).toBe("sidebar-panel");
    expect(hiddenAfterRestore(r)).toBe(3);
  });

  it("falls back to the first pane, then the dock, and keeps params", () => {
    expect(restoreDefaultLayout(lay(2, item("a"), item("b")), "zzz").items[0].id).toBe("a");
    const only = restoreDefaultLayout(lay(1, item("d", "dock", { params: { x: 1 } })));
    expect(only.items).toEqual([{ id: "d", appId: "a", viewId: "d", slot: "pane", params: { x: 1 } }]);
  });

  it("is stable: restoring a default layout changes nothing", () => {
    const r = restoreDefaultLayout(lay(3, item("a"), item("b")), "a");
    expect(sameLayout(restoreDefaultLayout(r, "a"), r)).toBe(true);
  });

  it("handles an empty layout", () => {
    expect(restoreDefaultLayout(lay(2))).toEqual({ mode: 1, items: [] });
  });
});
