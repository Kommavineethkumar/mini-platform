// The wall's shapes (frames/wall/shapes.tsx): which shape each app and each row wears.
import { describe, expect, it } from "vitest";
import { SHAPES, shapeAt, shapesOf } from "./shapes";

describe("the wall's shapes", () => {
  it("are the mock's six, in its order: Browser circle, Agent clover, Notes squircle, Files arch, Terminal pill, Editor diamond", () => {
    expect(SHAPES).toEqual(["circle", "clover", "squircle", "arch", "pill", "diamond"]);
    expect([0, 1, 2, 3, 4, 5].map(shapeAt)).toEqual([...SHAPES]);
  });
  it("cycle past six, and take the first for a place that is not a whole number from zero", () => {
    expect(shapeAt(6)).toBe("circle");
    expect(shapeAt(13)).toBe("clover");
    expect(shapeAt(-1)).toBe("circle");
    expect(shapeAt(1.5)).toBe("circle");
  });
  it("go to each app by its place in the list, and a row with no known app is a circle", () => {
    const of = shapesOf(["dev.mini.browser", "dev.mini.agent", "dev.mini.notes"]);
    expect(of("dev.mini.agent")).toBe("clover");
    expect(of("dev.mini.notes")).toBe("squircle");
    expect(of("gone.app")).toBe("circle");
    expect(of(undefined)).toBe("circle");
  });
});
