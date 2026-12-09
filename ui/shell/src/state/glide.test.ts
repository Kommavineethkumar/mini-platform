import { describe, expect, it } from "vitest";
import type { ShellLayout, ViewItem } from "./layout";
import { columnSlots } from "./layout";
import {
  GLIDE_GAP, GLIDE_SCALE, MRU_LIMIT, appHue, cardStatuses, nextNeeding, cameraOn, canvasBox, canvasTransform, cardBox, frontLayout, glideItems, overviewCamera, pullback, stepIndex, toMinimap, touchMru, viewportBox,
} from "./glide";

const pane = (id: string, extra: Partial<ViewItem> = {}): ViewItem => ({ id, appId: `app.${id}`, viewId: "main", slot: "pane", ...extra });
const L = (mode: 1 | 2 | 3, items: ViewItem[]): ShellLayout => ({ mode, items });
const view = { w: 1000, h: 600 };

describe("touchMru", () => {
  it("puts the id first, once, and keeps the list short", () => {
    expect(touchMru(["a", "b", "c"], "c")).toEqual(["c", "a", "b"]);
    expect(touchMru(["a"], null)).toEqual(["a"]);
    const long = Array.from({ length: MRU_LIMIT + 5 }, (_, i) => `v${i}`);
    expect(touchMru(long, "x")).toHaveLength(MRU_LIMIT);
  });
});

describe("glideItems", () => {
  it("lists the view in front first, then recent ones, then the rest; never the dock or the sidebar panel", () => {
    const l = L(1, [pane("a"), pane("b"), pane("c"), pane("d"), { ...pane("k"), slot: "dock" }, { ...pane("s"), slot: "sidebar-panel" }]);
    expect(glideItems(l, "a", ["c", "a", "k", "gone"]).map((i) => i.id)).toEqual(["a", "c", "b", "d"]);
  });
  it("starts from the first shown column when focus is on the dock", () => {
    const l = L(2, [pane("a"), pane("b"), pane("c"), { ...pane("k"), slot: "dock" }]);
    expect(glideItems(l, "k", []).map((i) => i.id)).toEqual(["a", "b", "c"]);
  });
});

describe("canvas and camera", () => {
  it("stacks views the size of the panes with a gap", () => {
    expect(cardBox(0, view)).toEqual({ x: 0, y: 0, w: 1000, h: 600 });
    expect(cardBox(2, view).y).toBeCloseTo(2 * 600 * (1 + GLIDE_GAP));
    expect(canvasBox(3, view).h).toBeCloseTo(3 * 600 + 2 * 600 * GLIDE_GAP);
  });
  it("at full size the first view lands exactly on the panes", () => {
    const panes = { x: 260, y: 48, w: 1000, h: 600 };
    const t = canvasTransform(cameraOn(0, view, 1), { x: panes.x + panes.w / 2, y: panes.y + panes.h / 2 });
    expect(t).toBe("translate3d(260px, 48px, 0) scale(1)");
  });
  it("the overview shows every view and is never closer than choosing", () => {
    const cam = overviewCamera(5, view);
    expect(cam.s).toBeLessThanOrEqual(GLIDE_SCALE);
    const vp = viewportBox(cam, view);
    const all = canvasBox(5, view);
    expect(vp.y).toBeLessThanOrEqual(all.y);
    expect(vp.y + vp.h).toBeGreaterThanOrEqual(all.y + all.h);
  });
  it("pullback is 0 at full size and 1 at the choosing scale or further", () => {
    expect(pullback(1)).toBe(0);
    expect(pullback(GLIDE_SCALE)).toBeCloseTo(1);
    expect(pullback(0.1)).toBe(1);
    expect(pullback(1.05)).toBe(0);
  });
  it("draws the canvas in the minimap, centred", () => {
    const all = canvasBox(2, view);
    const m = toMinimap(all, all, { w: 100, h: 100 });
    expect(m.h).toBeCloseTo(100);
    expect(m.x).toBeCloseTo((100 - m.w) / 2);
  });
  it("wraps steps and gives each app one hue", () => {
    expect(stepIndex(0, -1, 3)).toBe(2);
    expect(stepIndex(2, 1, 3)).toBe(0);
    expect(stepIndex(0, 1, 0)).toBe(0);
    expect(appHue("dev.mini.browser")).toBe(appHue("dev.mini.browser"));
    expect(appHue("dev.mini.browser")).toBeGreaterThanOrEqual(0);
  });
});

describe("frontLayout", () => {
  it("needs no change for a view already on screen", () => {
    expect(frontLayout(L(2, [pane("a"), pane("b"), pane("c")]), "a", "b")).toBeNull();
  });
  it("swaps a view kept behind into the focused column, keeping that column's place and width", () => {
    const l = L(2, [pane("a", { size: 2 }), pane("b", { col: 1, size: 1 }), pane("c")]);
    const next = frontLayout(l, "b", "c")!;
    const shown = columnSlots(next, 2).map((i) => i?.id);
    expect(shown).toEqual(["a", "c"]);
    expect(next.items.find((i) => i.id === "c")).toMatchObject({ col: 1, size: 1 });
    expect(next.items.map((i) => i.id).sort()).toEqual(["a", "b", "c"]); // nothing closed
  });
  it("brings a hidden view to the front of a one-pane layout", () => {
    const next = frontLayout(L(1, [pane("a"), pane("b"), pane("c")]), "a", "c")!;
    expect(columnSlots(next, 1)[0]?.id).toBe("c");
    expect(next.items).toHaveLength(3);
  });
  it("leaves unknown or non-pane targets alone", () => {
    const l = L(1, [pane("a"), { ...pane("k"), slot: "dock" }]);
    expect(frontLayout(l, "a", "k")).toBeNull();
    expect(frontLayout(l, "a", "nope")).toBeNull();
  });
});

describe("live lines", () => {
  it("keeps one line per app, the one most worth stopping for", () => {
    const st = cardStatuses([
      { appId: "app.a", kind: "working", text: "Reading 3 pages", progress: 1.4 },
      { appId: "app.a", kind: "needs", text: "Allow a file write?" },
      { appId: "app.b", kind: "done", text: "Done" },
      { appId: "app.c", kind: "working", text: "Building", progress: 0.5 },
    ]);
    expect(st.get("app.a")).toEqual({ kind: "needs", text: "Allow a file write?" });
    expect(st.has("app.b")).toBe(false);
    expect(st.get("app.c")).toEqual({ kind: "working", text: "Building", progress: 0.5 });
  });
  it("finds the next view that needs you, wrapping, or none", () => {
    const items = [pane("a"), pane("b"), pane("c")];
    const st = cardStatuses([{ appId: "app.a", kind: "needs", text: "" }]);
    expect(nextNeeding(items, 1, st)).toBe(0);
    expect(nextNeeding(items, 0, st)).toBe(0);
    expect(nextNeeding(items, 0, new Map())).toBe(-1);
  });
});
