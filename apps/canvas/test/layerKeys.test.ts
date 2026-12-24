// The keys on a row of Layers (src/layerKeys.ts): which row they go to, and when they fold or open a frame.
import { describe, expect, it } from "vitest";
import { rowStep, type RowsSeen } from "../src/layerKeys";
import type { ShapeId } from "../src/model";

const id = (s: string) => s as ShapeId;
/** Top: a, a frame f with x and y in it, then b. */
const seen = (folded = false): RowsSeen => ({
  rows: (folded ? ["a", "f", "b"] : ["a", "f", "x", "y", "b"]).map(id),
  holds: (i) => i === id("f"), folded: () => folded, frameOf: (i) => (i === id("x") || i === id("y") ? id("f") : undefined),
});

describe("the keys in Layers", () => {
  it("go up and down, and stay at the ends", () => {
    expect(rowStep("ArrowDown", id("a"), seen())).toEqual({ go: "f" });
    expect(rowStep("ArrowUp", id("f"), seen())).toEqual({ go: "a" });
    expect(rowStep("ArrowUp", id("a"), seen())).toBe("stay");
    expect(rowStep("ArrowDown", id("b"), seen())).toBe("stay");
    expect(rowStep("Home", id("y"), seen())).toEqual({ go: "a" });
    expect(rowStep("End", id("a"), seen())).toEqual({ go: "b" });
  });

  it("open a folded frame and go into an open one", () => {
    expect(rowStep("ArrowRight", id("f"), seen(true))).toEqual({ fold: "f" });
    expect(rowStep("ArrowRight", id("f"), seen())).toEqual({ go: "x" });
    expect(rowStep("ArrowRight", id("a"), seen())).toBe("stay");
  });

  it("fold an open frame, and go from what it holds to the frame", () => {
    expect(rowStep("ArrowLeft", id("f"), seen())).toEqual({ fold: "f" });
    expect(rowStep("ArrowLeft", id("y"), seen())).toEqual({ go: "f" });
    expect(rowStep("ArrowLeft", id("b"), seen())).toBe("stay");
    expect(rowStep("ArrowLeft", id("f"), seen(true))).toBe("stay");
  });

  it("leave every other key alone", () => {
    expect(rowStep("Delete", id("a"), seen())).toBeNull();
  });
});
