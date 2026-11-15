import { describe, expect, it } from "vitest";
import { applyWidths, clampDock, closeView, columns, DEFAULT_DOCK, dockOf, emptyLayout, fromLayout, maxPanesFor, moveView, openView, prune, resetWidths, resizePair, setMode, sidePanelOf, toLayout, weights, type ShellLayout } from "./layout";

const open = (l: ShellLayout, appId: string, extra: object = {}, opts = {}) => openView(l, { appId, viewId: "main", id: `${appId}1`, ...extra }, opts);
const ids = (l: ShellLayout) => columns(l).map((c) => c.appId);

describe("openView", () => {
  it("fills free columns then replaces the focused one", () => {
    let l: ShellLayout = emptyLayout(2);
    l = open(l, "a").layout; l = open(l, "b").layout;
    expect(ids(l)).toEqual(["a", "b"]);
    const r = open(l, "c", {}, { focusedId: "a1" });
    expect(ids(r.layout)).toEqual(["c", "b"]);
    expect(r.closed.map((c) => c.appId)).toEqual(["a"]);
  });
  it("replaces the last column when focus is unknown", () => {
    let l = open(open(emptyLayout(2), "a").layout, "b").layout;
    expect(ids(open(l, "c").layout)).toEqual(["a", "c"]);
  });
  it("re-focuses an existing view instead of duplicating it, and updates params", () => {
    const l = open(emptyLayout(2), "a").layout;
    const r = openView(l, { appId: "a", viewId: "main", params: { q: 1 } });
    expect(r.id).toBe("a1");
    expect(columns(r.layout)).toHaveLength(1);
    expect(columns(r.layout)[0]!.params).toEqual({ q: 1 });
  });
  it("newInstance forces a second copy", () => {
    const l = open(emptyLayout(2), "a").layout;
    const r = openView(l, { appId: "a", viewId: "main", newInstance: true });
    expect(columns(r.layout)).toHaveLength(2);
  });
  it("beside grows the mode up to 3 and then replaces the last column", () => {
    let l = open(emptyLayout(1), "a").layout;
    l = open(l, "b", {}, { placement: "beside" }).layout;
    expect(l.mode).toBe(2);
    l = open(l, "c", {}, { placement: "beside" }).layout;
    expect(l.mode).toBe(3);
    const r = open(l, "d", {}, { placement: "beside" });
    expect(r.layout.mode).toBe(3);
    expect(ids(r.layout)).toEqual(["a", "b", "d"]);
  });
  it("dock and sidebar-panel hold one view each", () => {
    let l = open(emptyLayout(1), "a").layout;
    l = open(l, "t", { slot: "dock" }).layout;
    l = open(l, "u", { slot: "dock" }).layout;
    expect(dockOf(l)!.appId).toBe("u");
    expect(dockOf(l)!.size).toBe(DEFAULT_DOCK);
    l = open(l, "n", { slot: "sidebar-panel" }).layout;
    expect(sidePanelOf(l)!.appId).toBe("n");
    expect(columns(l)).toHaveLength(1);
  });
  it("full-page collapses to one column", () => {
    let l = open(open(emptyLayout(2), "a").layout, "b").layout;
    const r = open(l, "c", { slot: "full-page" });
    expect(r.layout.mode).toBe(1);
    expect(ids(r.layout)).toEqual(["c"]);
    expect(r.closed).toHaveLength(2);
  });
  it("window slot is left to the caller", () => {
    const l = emptyLayout(1);
    expect(openView(l, { appId: "a", viewId: "m", slot: "window" }).id).toBeNull();
  });
});

describe("closeView / setMode", () => {
  it("shrinks the mode to the remaining columns", () => {
    let l = open(open(emptyLayout(2), "a").layout, "b").layout;
    const r = closeView(l, "b1");
    expect(r.layout.mode).toBe(1);
    expect(ids(r.layout)).toEqual(["a"]);
  });
  it("keeps the mode when the last column closes", () => {
    const l = open(emptyLayout(2), "a").layout;
    expect(closeView(l, "a1").layout.mode).toBe(2);
  });
  it("closing the dock leaves columns alone", () => {
    let l = open(open(emptyLayout(2), "a").layout, "t", { slot: "dock" }).layout;
    const r = closeView(l, "t1");
    expect(r.layout.mode).toBe(2);
    expect(dockOf(r.layout)).toBeUndefined();
  });
  it("lowering the mode closes the rightmost columns", () => {
    let l = emptyLayout(3);
    for (const a of ["a", "b", "c"]) l = open(l, a).layout;
    const r = setMode(l, 2);
    expect(ids(r.layout)).toEqual(["a", "b"]);
    expect(r.closed.map((c) => c.appId)).toEqual(["c"]);
  });
});

describe("moveView", () => {
  const three = () => { let l = emptyLayout(3); for (const a of ["a", "b", "c"]) l = open(l, a).layout; return l; };
  it("swaps columns", () => {
    expect(ids(moveView(three(), "a1", { slot: "pane", index: 2 }))).toEqual(["c", "b", "a"]);
  });
  it("is a no-op onto itself", () => {
    const l = three();
    expect(moveView(l, "b1", { slot: "pane", index: 1 })).toBe(l);
  });
  it("column to dock, occupant returns to the column", () => {
    let l = open(open(emptyLayout(2), "a").layout, "t", { slot: "dock" }).layout;
    l = moveView(l, "a1", { slot: "dock" });
    expect(dockOf(l)!.appId).toBe("a");
    expect(ids(l)).toEqual(["t"]);
  });
  it("dock to an empty column slot", () => {
    let l = open(open(emptyLayout(2), "a").layout, "t", { slot: "dock" }).layout;
    l = moveView(l, "t1", { slot: "pane", index: 1 });
    expect(ids(l)).toEqual(["a", "t"]);
    expect(dockOf(l)).toBeUndefined();
  });
  it("dock to an occupied column swaps", () => {
    let l = open(open(emptyLayout(2), "a").layout, "t", { slot: "dock" }).layout;
    l = moveView(l, "t1", { slot: "pane", index: 0 });
    expect(ids(l)).toEqual(["t"]);
    expect(dockOf(l)!.appId).toBe("a");
  });
  it("column to sidebar panel", () => {
    let l = open(open(emptyLayout(2), "a").layout, "b").layout;
    l = moveView(l, "b1", { slot: "sidebar-panel" });
    expect(sidePanelOf(l)!.appId).toBe("b");
    expect(ids(l)).toEqual(["a"]);
  });
  it("unknown id changes nothing", () => {
    const l = three();
    expect(moveView(l, "zzz", { slot: "dock" })).toBe(l);
  });
});

describe("resize", () => {
  it("moves the grip but keeps both sides above the minimum", () => {
    expect(resizePair([500, 500], 0, 100)).toEqual([600, 400]);
    expect(resizePair([500, 500], 0, 400)).toEqual([720, 280]);
    expect(resizePair([500, 500], 0, -400)).toEqual([280, 720]);
    expect(resizePair([400, 300, 300], 1, 100)).toEqual([400, 320, 280]);
  });
  it("ignores out of range grips", () => {
    expect(resizePair([500, 500], 1, 50)).toEqual([500, 500]);
  });
  it("stores widths as weights and resets them", () => {
    let l = emptyLayout(2);
    l = open(open(l, "a").layout, "b").layout;
    l = applyWidths(l, [600, 400]);
    expect(weights(columns(l))).toEqual([600, 400]);
    l = resetWidths(l);
    expect(weights(columns(l))).toEqual([1, 1]);
  });
  it("unset weights take the average of set ones", () => {
    expect(weights([{ id: "1", appId: "a", viewId: "m", slot: "pane", size: 300 }, { id: "2", appId: "b", viewId: "m", slot: "pane" }])).toEqual([300, 300]);
  });
  it("clamps the dock height", () => {
    expect(clampDock(10, 800)).toBe(120);
    expect(clampDock(900, 800)).toBe(640);
    expect(clampDock(300, 800)).toBe(300);
  });
  it("breakpoints", () => {
    expect([1440, 1280, 1279, 1100, 1099, 700].map(maxPanesFor)).toEqual([3, 3, 2, 2, 1, 1]);
  });
});

describe("persistence", () => {
  it("round-trips through the host Layout shape", () => {
    let l = emptyLayout(2);
    l = open(open(l, "a").layout, "b").layout;
    l = open(l, "t", { slot: "dock" }).layout;
    l = open(l, "n", { slot: "sidebar-panel" }).layout;
    const raw = toLayout(l);
    expect(raw.mode).toBe("2");
    expect(raw.panes.map((p) => p.appId)).toEqual(["a", "b"]);
    expect(raw.dock?.appId).toBe("t");
    expect(raw.sidebarPanel?.appId).toBe("n");
    const back = fromLayout(JSON.parse(JSON.stringify(raw)));
    expect(back.mode).toBe(2);
    expect(back.items.map((i) => `${i.slot}:${i.appId}`)).toEqual(["pane:a", "pane:b", "dock:t", "sidebar-panel:n"]);
  });
  it("tolerates garbage", () => {
    expect(fromLayout(null)).toEqual(emptyLayout());
    expect(fromLayout({ mode: "9" as any, panes: [{ nope: 1 } as any, { id: "x", appId: "a", viewId: "m", slot: "pane" }] }).items).toHaveLength(1);
  });
  it("de-duplicates ids and limits columns to three", () => {
    const p = (n: number) => ({ id: "same", appId: `a${n}`, viewId: "m", slot: "pane" as const });
    const l = fromLayout({ mode: "1", panes: [p(1), p(2), p(3), p(4)] });
    expect(columns(l)).toHaveLength(3);
    expect(new Set(l.items.map((i) => i.id)).size).toBe(3);
    expect(l.mode).toBe(3);
  });
  it("prune removes unavailable views and shrinks the mode", () => {
    let l = open(open(emptyLayout(2), "a").layout, "b").layout;
    const r = prune(l, (i) => i.appId !== "b");
    expect(ids(r)).toEqual(["a"]);
    expect(r.mode).toBe(1);
    expect(prune(l, () => true)).toBe(l);
  });
});

it("keeps narrow explicit splits non-negative while resizing", () => {
  expect(resizePair([100, 100], 0, 400)).toEqual([100, 100]);
  expect(resizePair([0, 0], 0, 100)).toEqual([0, 0]);
});
