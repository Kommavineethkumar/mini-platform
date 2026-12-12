// Labs, Ask from where it asked, round forty-eight: which asking chips are out of the strip's view, on which side, and how far a
// press scrolls. Pure.
import { describe, expect, it } from "vitest";
import { askEdges, edgeLabel, edgesKey, outSide, revealDelta } from "./askEdge";

const view = { left: 100, right: 500 };

describe("outSide", () => {
  it("is null for a chip wholly in view, with half a pixel of slack", () => {
    expect(outSide(view, { left: 100, right: 290 })).toBeNull();
    expect(outSide(view, { left: 99.6, right: 500.4 })).toBeNull();
  });
  it("names the side a chip is cut at, even partly", () => {
    expect(outSide(view, { left: 20, right: 210 })).toBe("left");
    expect(outSide(view, { left: -300, right: -110 })).toBe("left");
    expect(outSide(view, { left: 420, right: 610 })).toBe("right");
  });
  it("goes by the middle for a chip wider than the view", () => {
    expect(outSide(view, { left: 0, right: 520 })).toBe("left");
    expect(outSide(view, { left: 90, right: 900 })).toBe("right");
  });
});

describe("askEdges", () => {
  const lines = { b: "news.example is asking to use your camera", d: "maps.example is asking to know your location", e: "Asking to use your microphone" };
  const chips = [
    { id: "a", left: -200, right: -10 }, { id: "b", left: -400, right: -210 },
    { id: "c", left: 150, right: 340 }, { id: "d", left: 520, right: 710 }, { id: "e", left: 720, right: 910 },
  ];

  it("counts only the chips whose mark the strip draws", () => {
    const e = askEdges(view, chips, { c: "x.example is asking to use your camera" });
    expect(e).toEqual({ left: null, right: null });
  });

  it("one asking tab out of view says its own sentence", () => {
    const e = askEdges(view, chips, lines);
    expect(e.left).toEqual({ side: "left", ids: ["b"], reveal: "b", label: "Show the asking tab to the left: news.example is asking to use your camera" });
  });

  it("several on one side are counted, and a press shows the nearest", () => {
    const e = askEdges(view, chips, lines);
    expect(e.right?.ids).toEqual(["d", "e"]);
    expect(e.right?.reveal).toBe("d");
    expect(e.right?.label).toBe("Show the nearest of 2 asking tabs to the right");
    const l = askEdges(view, chips, { a: "1", b: "2" }).left;
    expect(l?.reveal).toBe("a");
  });

  it("no pointer once every asking chip is in view", () => {
    expect(askEdges(view, [{ id: "b", left: 120, right: 300 }], lines)).toEqual({ left: null, right: null });
  });
});

describe("revealDelta and edgeLabel", () => {
  it("scrolls just far enough to clear the pointer", () => {
    expect(revealDelta(view, { left: 520, right: 710 }, 32)).toBe(242);
    expect(revealDelta(view, { left: -400, right: -210 }, 32)).toBe(-532);
    expect(revealDelta(view, { left: 200, right: 390 }, 32)).toBe(0);
  });
  it("scrolls toward the clipped edge, not away from it to make room for padding", () => {
    const narrow = { left: 100, right: 300 };
    expect(outSide(narrow, { left: 120, right: 310 })).toBe("right");
    expect(revealDelta(narrow, { left: 120, right: 310 }, 32)).toBe(20);
    expect(revealDelta(narrow, { left: 90, right: 280 }, 32)).toBe(-20);
  });

  it("says what it points at in sentence case, with no site of its own", () => {
    expect(edgeLabel("right", ["Asking to use your camera"])).toBe("Show the asking tab to the right: Asking to use your camera");
    expect(edgeLabel("left", ["a", "b", "c"])).toBe("Show the nearest of 3 asking tabs to the left");
  });
  it("the key changes only with what the pointers show", () => {
    const a = askEdges(view, [{ id: "b", left: 600, right: 700 }], { b: "x" });
    const b = askEdges(view, [{ id: "b", left: 650, right: 750 }], { b: "x" });
    expect(edgesKey(a)).toBe(edgesKey(b));
    expect(edgesKey(a)).not.toBe(edgesKey(askEdges(view, [], {})));
  });
});
