import { describe, expect, it } from "vitest";
import { applyWidths, clampDock, closeView, columns, columnSlots, DEFAULT_DOCK, dockOf, emptyLayout, fromLayout, maxPanesFor, MIN_DOCK, moveView, openView, prune, resetWidths, resizePair, setDockHeight, setMode, sidePanelOf, toLayout, weights, type ShellLayout } from "./layout";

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
    const l = open(open(emptyLayout(2), "a").layout, "b").layout;
    expect(ids(open(l, "c").layout)).toEqual(["a", "c"]);
  });
  it("re-focuses an existing view instead of duplicating it, and updates params", () => {
    const l = open(emptyLayout(2), "a").layout;
    const r = openView(l, { appId: "a", viewId: "main", params: { q: 1 } });
    expect(r.id).toBe("a1");
    expect(columns(r.layout)).toHaveLength(1);
    expect(columns(r.layout)[0].params).toEqual({ q: 1 });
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
    const l = open(open(emptyLayout(2), "a").layout, "b").layout;
    const r = open(l, "c", { slot: "full-page" });
    expect(r.layout.mode).toBe(1);
    expect(ids(r.layout)).toEqual(["c"]);
    expect(r.closed).toHaveLength(2);
  });
  it("full-page keeps the frame of a view that is on screen, and hands it the new params", () => {
    const first = open(open(emptyLayout(2), "a").layout, "b");
    const r = open(first.layout, "b", { slot: "full-page", params: { x: 1 }, id: "another" });
    expect(r.id).toBe(first.id);
    expect(ids(r.layout)).toEqual(["b"]);
    expect(columns(r.layout)[0]?.params).toEqual({ x: 1 });
    expect(r.closed.map((i) => i.appId)).toEqual(["a"]);
    expect(open(first.layout, "b", { slot: "full-page", newInstance: true, id: "another" }).id).toBe("another");
  });
  it("window slot is left to the caller", () => {
    const l = emptyLayout(1);
    expect(openView(l, { appId: "a", viewId: "m", slot: "window" }).id).toBeNull();
  });
});

describe("closeView / setMode", () => {
  it("shrinks the mode to the remaining columns", () => {
    const l = open(open(emptyLayout(2), "a").layout, "b").layout;
    const r = closeView(l, "b1");
    expect(r.layout.mode).toBe(1);
    expect(ids(r.layout)).toEqual(["a"]);
  });
  it("keeps the mode when the last column closes", () => {
    const l = open(emptyLayout(2), "a").layout;
    expect(closeView(l, "a1").layout.mode).toBe(2);
  });
  it("the dock is low for a bar of controls, and a height the person set stays", () => {
    let l = open(emptyLayout(2), "dev.mini.remote", { slot: "dock" }).layout;
    expect(dockOf(l)!.size).toBe(MIN_DOCK);
    l = open(l, "t", { slot: "dock" }).layout;
    expect(dockOf(l)!.size).toBe(DEFAULT_DOCK);
    l = open(setDockHeight(l, 300), "dev.mini.remote", { slot: "dock" }).layout;
    expect(dockOf(l)!.size).toBe(300);
  });
  it("closing the dock leaves columns alone", () => {
    const l = open(open(emptyLayout(2), "a").layout, "t", { slot: "dock" }).layout;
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
  it("lowering the mode keeps the column the person is in", () => {
    let l = emptyLayout(3);
    for (const a of ["a", "b", "c"]) l = open(l, a).layout;
    const id = (a: string) => columns(l).find((c) => c.appId === a)?.id;
    expect(ids(setMode(l, 2, id("c")).layout)).toEqual(["a", "c"]);
    expect(setMode(l, 2, id("c")).closed.map((c) => c.appId)).toEqual(["b"]);
    expect(ids(setMode(l, 1, id("b")).layout)).toEqual(["b"]);
    expect(setMode(l, 1, id("b")).closed.map((c) => c.appId)).toEqual(["a", "c"]);
    expect(ids(setMode(l, 1, "not a column").layout)).toEqual(["a"]);
    expect(columns(setMode({ ...l, items: l.items.map((i) => (i.appId === "c" ? { ...i, col: 2 as const } : i)) }, 1, id("c")).layout)[0]?.col).toBeUndefined();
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
  it("refuses a swap that would put the displaced view in a slot it cannot take", () => {
    const holds = (i: { appId: string }, s: string) => !(i.appId === "b" && s !== "pane");
    const full = open(open(emptyLayout(2), "a").layout, "b").layout;
    const withPanel = open(full, "s", { slot: "sidebar-panel" }).layout;
    expect(moveView(withPanel, "s1", { slot: "pane", index: 1 })).not.toBe(withPanel);
    expect(moveView(withPanel, "s1", { slot: "pane", index: 1 }, holds)).toBe(withPanel);
    const withDock = open(full, "d", { slot: "dock" }).layout;
    expect(moveView(withDock, "d1", { slot: "pane", index: 1 }, holds)).toBe(withDock);
  });
  it("refuses to swap with an occupied dock or sidebar panel that cannot take the mover's slot", () => {
    const holds = (i: { appId: string }, s: string) => !(i.appId === "t" && s !== "dock");
    const docked = open(open(emptyLayout(2), "a").layout, "t", { slot: "dock" }).layout;
    expect(moveView(docked, "a1", { slot: "dock" })).not.toBe(docked);
    expect(moveView(docked, "a1", { slot: "dock" }, holds)).toBe(docked);
    const both = open(docked, "s", { slot: "sidebar-panel" }).layout;
    expect(moveView(both, "s1", { slot: "dock" }, holds)).toBe(both);
  });
  it("never puts a view in a slot its manifest does not list, so the Terminal never lands in the sidebar panel (FR3)", () => {
    // Slots as the manifests declare them (apps/terminal: pane, dock, full-page), checked the way the store's canHold does.
    const slotsByApp: Record<string, string[]> = { a: ["pane"], terminal: ["pane", "dock", "full-page"], panel: ["pane", "sidebar-panel"] };
    const holds = (i: { appId: string }, s: string) => (slotsByApp[i.appId] ?? ["pane"]).includes(s);
    const full = open(open(open(emptyLayout(2), "a").layout, "terminal").layout, "panel", { slot: "sidebar-panel" }).layout;
    // "Move to a pane" from the sidebar panel in a full layout would swap the Terminal's column into the panel: refused.
    expect(moveView(full, "panel1", { slot: "pane", index: columns(full).length })).not.toBe(full);
    expect(moveView(full, "panel1", { slot: "pane", index: columns(full).length }, holds)).toBe(full);
    // Nor can the Terminal be moved into the panel itself.
    expect(moveView(full, "terminal1", { slot: "sidebar-panel" }, holds)).toBe(full);
    // Every move from this layout keeps each view in a slot it allows.
    const targets = [{ slot: "dock" as const }, { slot: "sidebar-panel" as const }, { slot: "pane" as const, index: 0 }, { slot: "pane" as const, index: 1 }];
    for (const item of full.items) for (const to of targets) {
      const next = moveView(full, item.id, to, holds);
      for (const i of next.items) expect(holds(i, i.slot), `${item.id} to ${to.slot} put ${i.appId} in ${i.slot}`).toBe(true);
    }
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

  it("keeps every view's id across a save and a load, the dock's and the side panel's too", () => {
    let l = emptyLayout(1);
    l = open(l, "a").layout;
    l = open(l, "t", { slot: "dock" }).layout;
    l = open(l, "n", { slot: "sidebar-panel" }).layout;
    const back = fromLayout(JSON.parse(JSON.stringify(toLayout(l))));
    expect(back.items.map((i) => i.id)).toEqual(l.items.map((i) => i.id));
    // A layout saved before ids were kept (or with a repeated one) still gets distinct ids.
    const old = fromLayout({ mode: "1", panes: [{ id: "x", appId: "a", viewId: "m", slot: "pane" }], dock: { id: "x", appId: "t", viewId: "m" } as any, sidebarPanel: { appId: "n", viewId: "m" } });
    expect(new Set(old.items.map((i) => i.id)).size).toBe(3);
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
    const l = open(open(emptyLayout(2), "a").layout, "b").layout;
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

// ------------------------------------------------------------- magnetic layout (magnetic-layout-and-runtimes.md § 2.5, § 3)
import { absorb, applyPreset, columnDetents, DETENT_CATCH, DETENT_RELEASE, DETENTS, detentPositions, insertView, magnetize, parseDrop, release, setDockSpan, swapColumns } from "./layout";

type Item = ShellLayout["items"][number];
const it_ = (appId: string, slot: Item["slot"] = "pane", extra: Partial<Item> = {}): Item => ({ id: `${appId}1`, appId, viewId: "main", slot, ...extra }) as Item;
const lay = (mode: 1 | 2 | 3, ...items: Item[]): ShellLayout => ({ mode, items });
const colIds = (l: ShellLayout) => columns(l).map((c) => c.id);

describe("detents", () => {
  it("has the five rest points and a release wider than the catch", () => {
    expect([...DETENTS]).toEqual([0.25, 1 / 3, 0.5, 2 / 3, 0.75]);
    expect(DETENT_CATCH).toBe(10);
    expect(DETENT_RELEASE).toBe(18);
  });
  it("skips detents that would break the minimum on either side", () => {
    expect(detentPositions(1000, 280).map((d) => d.f)).toEqual([1 / 3, 0.5, 2 / 3]);
    expect(detentPositions(2000, 280).map((d) => d.f)).toEqual([...DETENTS]);
    expect(detentPositions(0, 10)).toEqual([]);
  });
  it("catches a free grip within 10px and not at 11", () => {
    const near = magnetize(495, 1000, 280, { held: null });
    expect(near).toEqual({ pos: 500, state: { held: 0.5 }, at: 0.5 });
    const far = magnetize(489, 1000, 280, { held: null });
    expect(far.pos).toBe(489);
    expect(far.at).toBeNull();
  });
  it("holds a caught grip until the pointer is more than 18px away", () => {
    const held = { held: 0.5 };
    expect(magnetize(515, 1000, 280, held).pos).toBe(500);
    expect(magnetize(482, 1000, 280, held).pos).toBe(500);
    const out = magnetize(520, 1000, 280, held);
    expect(out).toEqual({ pos: 520, state: { held: null }, at: null });
  });
  it("moves straight from one detent's hold into the next one's catch", () => {
    const r = magnetize(660, 1000, 280, { held: 0.5 });
    expect(r.at).toBe(2 / 3);
    expect(r.pos).toBeCloseTo(666.67, 1);
  });
  it("keeps the grip inside the minimums when no detent holds it", () => {
    expect(magnetize(100, 1000, 280, { held: null }).pos).toBe(280);
    expect(magnetize(900, 1000, 280, { held: null }).pos).toBe(720);
  });
  it("measures two columns against the pair and three against the whole row", () => {
    expect(columnDetents([400, 400], 0).map((d) => d.f)).toEqual([0.5]);
    expect(columnDetents([400, 400, 400], 0).map((d) => d.f)).toEqual([0.25, 1 / 3]);
    expect(columnDetents([400, 400, 400], 1).map((d) => d.f)).toEqual([2 / 3, 0.75]);
    expect(columnDetents([400, 400], 1)).toEqual([]);
  });
});

describe("drop targets and reorder", () => {
  it("reads zone keys", () => {
    expect(parseDrop("insert:2")).toEqual({ kind: "insert", index: 2 });
    expect(parseDrop("swap:1")).toEqual({ kind: "swap", index: 1 });
    expect(parseDrop("pane:0")).toEqual({ kind: "swap", index: 0 });
    expect(parseDrop("dock")).toEqual({ kind: "dock" });
    expect(parseDrop("side")).toEqual({ kind: "side" });
    expect(parseDrop("tear")).toEqual({ kind: "tear" });
    expect(parseDrop("insert:x")).toBeNull();
    expect(parseDrop(null)).toBeNull();
  });
  it("inserts a column at an index, shifting the others", () => {
    const l = lay(3, it_("a"), it_("b"), it_("c"));
    expect(colIds(insertView(l, "a1", 3, 3))).toEqual(["b1", "c1", "a1"]);
    expect(colIds(insertView(l, "c1", 0, 3))).toEqual(["c1", "a1", "b1"]);
    expect(colIds(insertView(l, "b1", 0, 3))).toEqual(["b1", "a1", "c1"]);
  });
  it("is a no-op for the insertion points next to the dragged column", () => {
    const l = lay(3, it_("a"), it_("b"), it_("c"));
    expect(insertView(l, "a1", 0, 3)).toBe(l);
    expect(insertView(l, "a1", 1, 3)).toBe(l);
    expect(insertView(l, "zz", 1, 3)).toBe(l);
  });
  it("turns a docked view into a column when one is free", () => {
    const l = lay(2, it_("a"), it_("b"), it_("d", "dock", { size: 220 }));
    const r = insertView(l, "d1", 1, 3);
    expect(colIds(r)).toEqual(["a1", "d1", "b1"]);
    expect(r.mode).toBe(3);
    expect(dockOf(r)).toBeUndefined();
  });
  it("swaps a docked view with a column when the row is full", () => {
    const l = lay(2, it_("a"), it_("b"), it_("d", "dock", { size: 220 }));
    const r = insertView(l, "d1", 1, 2);
    expect(columns(r)).toHaveLength(2);
    expect(colIds(r)).toContain("d1");
    expect(r.items).toHaveLength(3);
  });
  it("leaves a full row alone when the column it would swap out cannot be docked", () => {
    const l = lay(2, it_("a"), it_("b"), it_("d", "dock", { size: 220 }));
    expect(insertView(l, "d1", 1, 2, (i) => i.appId !== "b")).toBe(l);
  });
  it("swaps two columns with their sizes", () => {
    const l = lay(2, it_("a", "pane", { size: 2 }), it_("b", "pane", { size: 1 }));
    const r = swapColumns(l, 0, 1);
    expect(columns(r).map((c) => [c.id, c.size])).toEqual([["b1", 1], ["a1", 2]]);
    expect(swapColumns(l, 0, 0)).toBe(l);
    expect(swapColumns(l, 0, 5)).toBe(l);
  });
});

describe("presets and dock span", () => {
  const three = lay(3, it_("a", "pane", { size: 3 }), it_("b"), it_("c"));
  it("equal unsets every size", () => {
    expect(columns(applyPreset(three, "equal", null).layout).map((c) => c.size)).toEqual([undefined, undefined, undefined]);
  });
  it("main-side gives the first column two thirds, side-main the last", () => {
    expect(columns(applyPreset(three, "main-side", null).layout).map((c) => c.size)).toEqual([2, 0.5, 0.5]);
    expect(columns(applyPreset(three, "side-main", null).layout).map((c) => c.size)).toEqual([0.5, 0.5, 2]);
    const two = lay(2, it_("a"), it_("b"));
    expect(weights(columns(applyPreset(two, "main-side", null).layout))).toEqual([2, 1]);
  });
  it("focus keeps the focused column and reports the others as closed", () => {
    const r = applyPreset(three, "focus", "b1");
    expect(colIds(r.layout)).toEqual(["b1"]);
    expect(r.layout.mode).toBe(1);
    expect(r.id).toBe("b1");
    expect(r.closed.map((c) => c.id)).toEqual(["a1", "c1"]);
  });
  it("leaves a single column alone", () => {
    const one = lay(1, it_("a"));
    expect(applyPreset(one, "main-side", null).layout).toBe(one);
  });
  it("dock span is optional and 'first' is the absence of the field", () => {
    const l = lay(2, it_("a"), it_("b"), it_("d", "dock"));
    const all = setDockSpan(l, "all");
    expect(all.dockSpan).toBe("all");
    expect("dockSpan" in setDockSpan(all, "first")).toBe(false);
  });
});

describe("absorb and release", () => {
  const ids_ = () => { let n = 0; return () => `n${++n}`; };
  const t = (appId: string, extra: object = {}) => ({ appId, viewId: "main", ...extra });
  it("appends on the right and grows the mode", () => {
    const r = absorb(lay(1, it_("a")), [t("b")], "right", 3, ids_());
    expect(colIds(r.layout)).toEqual(["a1", "n1"]);
    expect(r.layout.mode).toBe(2);
    expect(r.accepted).toEqual([0]);
    expect(r.ids).toEqual(["n1"]);
  });
  it("inserts on the left in the order sent", () => {
    const r = absorb(lay(1, it_("a")), [t("b"), t("c")], "left", 3, ids_());
    expect(columns(r.layout).map((c) => c.appId)).toEqual(["b", "c", "a"]);
  });
  it("fills the dock after the columns and refuses the rest, closing nothing", () => {
    const full = lay(3, it_("a"), it_("b"), it_("c"));
    const r = absorb(full, [t("d"), t("e")], "auto", 3, ids_());
    expect(r.accepted).toEqual([0]);
    expect(colIds(r.layout)).toEqual(["a1", "b1", "c1"]);
    expect(dockOf(r.layout)).toMatchObject({ appId: "d", size: DEFAULT_DOCK });
    expect(absorb(r.layout, [t("e")], "auto", 3, ids_()).accepted).toEqual([]);
  });
  it("docks one view in an empty sidebar panel and refuses when it is taken", () => {
    const r = absorb(lay(1, it_("a")), [t("b", { params: { url: "https://example.com/" } }), t("c")], "side", 3, ids_());
    expect(r.accepted).toEqual([0]);
    expect(colIds(r.layout)).toEqual(["a1"]);
    expect(r.layout.mode).toBe(1);
    expect(sidePanelOf(r.layout)).toMatchObject({ id: "n1", appId: "b", slot: "sidebar-panel", params: { url: "https://example.com/" } });
    expect(absorb(r.layout, [t("d")], "side", 3, ids_())).toMatchObject({ accepted: [], layout: r.layout });
  });
  it("docks in the sidebar panel even when the same view is open in a column, and only counts the panel as already there", () => {
    const r = absorb(lay(1, it_("a")), [t("a")], "side", 3, ids_());
    expect(r.ids).toEqual(["n1"]);
    expect(sidePanelOf(r.layout)?.appId).toBe("a");
    expect(absorb(r.layout, [t("a")], "side", 3, ids_())).toMatchObject({ accepted: [0], ids: ["n1"] });
  });
  it("respects a narrow window's column limit", () => {
    const r = absorb(lay(1, it_("a")), [t("b")], "right", 1, ids_());
    expect(colIds(r.layout)).toEqual(["a1"]);
    expect(dockOf(r.layout)?.appId).toBe("b");
  });
  it("accepts a view that is already open without duplicating it", () => {
    const l = lay(1, it_("a"));
    const r = absorb(l, [t("a")], "right", 3, ids_());
    expect(r.accepted).toEqual([0]);
    expect(r.ids).toEqual(["a1"]);
    expect(r.layout.items).toHaveLength(1);
    expect(absorb(l, [t("a", { params: { q: 1 } })], "right", 3, ids_()).layout.items).toHaveLength(2);
  });
  it("the dock edge keeps a sensible height", () => {
    expect(dockOf(absorb(lay(1, it_("a")), [t("b", { size: 300 })], "dock", 3, ids_()).layout)?.size).toBe(300);
    expect(dockOf(absorb(lay(1, it_("a")), [t("b", { size: 40 })], "dock", 3, ids_()).layout)?.size).toBe(DEFAULT_DOCK);
  });
  it("returns the same layout when nothing was taken", () => {
    const l = lay(1, it_("a"));
    expect(absorb(l, [], "right", 3).layout).toBe(l);
    expect(absorb(l, [{ appId: 1 } as never], "right", 3).layout).toBe(l);
  });
  it("release removes views, shrinks the mode and reports nothing closed", () => {
    const l = lay(2, it_("a"), it_("b"));
    const r = release(l, ["b1"]);
    expect(colIds(r)).toEqual(["a1"]);
    expect(r.mode).toBe(1);
    expect(release(l, ["zz"])).toBe(l);
  });
  it("release of the dock drops the dock span", () => {
    const l = setDockSpan(lay(2, it_("a"), it_("b"), it_("d", "dock")), "all");
    expect("dockSpan" in release(l, ["d1"])).toBe(false);
  });
});

describe("sparse split columns", () => {
  it("moves a single pane in 2-split mode into column 1 and back without clamping to 0", () => {
    const start = open(emptyLayout(2), "a").layout;
    expect(columnSlots(start).map((c) => c?.id ?? null)).toEqual(["a1", null]);

    const moved = moveView(start, "a1", { slot: "pane", index: 1 });
    expect(moved.mode).toBe(2);
    expect(columnSlots(moved).map((c) => c?.id ?? null)).toEqual([null, "a1"]);

    const back = moveView(moved, "a1", { slot: "pane", index: 0 });
    expect(columnSlots(back).map((c) => c?.id ?? null)).toEqual(["a1", null]);
    expect("col" in columns(back)[0]).toBe(false);
  });

  it("fills the empty first slot when a second view opens, and round-trips sparse col through persistence", () => {
    const sparse = moveView(open(emptyLayout(2), "a").layout, "a1", { slot: "pane", index: 1 });
    const roundTripped = fromLayout(JSON.parse(JSON.stringify(toLayout(sparse))));
    expect(columnSlots(roundTripped).map((c) => c?.id ?? null)).toEqual([null, "a1"]);

    const filled = open(roundTripped, "b").layout;
    expect(columnSlots(filled).map((c) => c?.id ?? null)).toEqual(["b1", "a1"]);
    expect(columns(filled).every((c) => !("col" in c))).toBe(true);
  });

  it("opens directly into a requested empty column index", () => {
    const r = open(emptyLayout(2), "a", {}, { column: 1 });
    expect(columnSlots(r.layout).map((c) => c?.id ?? null)).toEqual([null, "a1"]);
  });
});
