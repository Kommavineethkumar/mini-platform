import { describe, expect, it } from "vitest";
import { DEFAULT_KEEP_ALIVE, checkpointDecision, clampLimit, park, planDiscard, removedItems, reusable, touch, type Parked } from "./frameLru";
import type { ViewItem } from "./layout";

const v = (id: string, appId = `app.${id}`, viewId = "main", slot: ViewItem["slot"] = "pane"): ViewItem => ({ id, appId, viewId, slot });
const p = (id: string, lastActive: number, appId = `app.${id}`, viewId = "main"): Parked => ({ item: v(id, appId, viewId), lastActive });
const none = new Set<string>();

describe("removedItems", () => {
  it("lists app views that left, never core pages", () => {
    const prev = [v("a"), v("b"), v("s", "core", "settings")];
    expect(removedItems(prev, [v("b")]).map((i) => i.id)).toEqual(["a"]);
  });
  it("a move between slots keeps the id, so nothing left", () => {
    expect(removedItems([v("a")], [v("a", "app.a", "main", "dock")])).toEqual([]);
  });
});

describe("park", () => {
  it("parks views that were replaced, not the ones the person closed", () => {
    const out = park([], [v("a"), v("b")], new Set(), new Set(["b"]), 10);
    expect(out.map((x) => [x.item.id, x.lastActive])).toEqual([["a", 10]]);
  });
  it("takes a view back out when it returns to the layout", () => {
    const out = park([p("a", 1), p("b", 2)], [], new Set(["a"]), none, 5);
    expect(out.map((x) => x.item.id)).toEqual(["b"]);
  });
  it("never parks the same view twice", () => {
    const out = park([p("a", 1)], [v("a")], new Set(), none, 9);
    expect(out).toHaveLength(1);
    expect(out[0]!.lastActive).toBe(1);
  });
});

describe("planDiscard (LRU)", () => {
  const list = [p("a", 1), p("b", 5), p("c", 3), p("d", 4), p("e", 2)];
  it("keeps the most recently used, discards the rest oldest first", () => {
    expect(planDiscard(list, 2, () => false)).toEqual(["a", "e", "c"]);
  });
  it("keeps everything within the limit", () => {
    expect(planDiscard(list, 6, () => false)).toEqual([]);
    expect(planDiscard(list, DEFAULT_KEEP_ALIVE, () => false)).toEqual([]);
  });
  it("never discards keep-alive views, and they do not count against the limit", () => {
    const keep = (i: ViewItem) => i.id === "a" || i.id === "b";
    expect(planDiscard(list, 1, keep)).toEqual(["e", "c"]);
    expect(planDiscard(list, 0, keep)).toEqual(["e", "c", "d"]);
  });
  it("skips frames already being discarded", () => {
    expect(planDiscard(list, 2, () => false, new Set(["a"]))).toEqual(["e", "c"]);
  });
  it("touch makes a frame recent again", () => {
    expect(planDiscard(touch(list, "a", 10), 2, () => false)).toEqual(["e", "c", "d"]);
  });
});

describe("reusable", () => {
  it("finds the most recent parked frame of the same view", () => {
    const list = [p("x1", 1, "app.x"), p("x2", 7, "app.x"), p("y", 9, "app.y"), p("x3", 3, "app.x", "panel")];
    expect(reusable(list, "app.x", "main")).toBe("x2");
    expect(reusable(list, "app.x", "panel")).toBe("x3");
    expect(reusable(list, "app.z", "main")).toBeUndefined();
  });
  it("does not hand out a frame that is being discarded", () => {
    expect(reusable([p("x1", 1, "app.x"), p("x2", 7, "app.x")], "app.x", "main", new Set(["x2"]))).toBe("x1");
  });
});

describe("clampLimit", () => {
  it("reads numbers and numeric strings, falls back on garbage", () => {
    expect(clampLimit(3)).toBe(3);
    expect(clampLimit("4")).toBe(4);
    expect(clampLimit(0)).toBe(0);
    expect(clampLimit(2.7)).toBe(2);
    expect(clampLimit(-1)).toBe(DEFAULT_KEEP_ALIVE);
    expect(clampLimit("lots")).toBe(DEFAULT_KEEP_ALIVE);
    expect(clampLimit(undefined)).toBe(DEFAULT_KEEP_ALIVE);
    expect(clampLimit(1000)).toBe(24);
  });
});

it("discards only after the Editor confirms its checkpoint, with a legacy path for an absent handler", () => {
  expect(checkpointDecision({ output: { saved: true } })).toBe("drop");
  expect(checkpointDecision({ output: { saved: false } })).toBe("keep");
  expect(checkpointDecision({ output: { saved: "yes" } })).toBe("keep");
  expect(checkpointDecision({ error: { code: "timeout" } })).toBe("keep");
  expect(checkpointDecision({ error: { code: "not_found" }, handled: true })).toBe("keep");
  expect(checkpointDecision({ error: { code: "not_found" } })).toBe("legacy");
});
