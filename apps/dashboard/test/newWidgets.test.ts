import { describe, expect, it } from "vitest";
import { NEW_FOR_MS, newKeys, noteSeen } from "../src/core/newWidgets";

describe("New badges in the catalog", () => {
  it("counts everything as already seen on the first look", () => {
    const s = noteSeen(null, ["a", "b"], 1000);
    expect(s).toEqual({ a: 0, b: 0 });
    expect(newKeys(s, 1000).size).toBe(0);
  });

  it("marks a widget that shows up later as new for a week, then not", () => {
    const s = noteSeen({ a: 0 }, ["a", "c"], 5000);
    expect(s).toEqual({ a: 0, c: 5000 });
    expect([...newKeys(s, 6000)]).toEqual(["c"]);
    expect(newKeys(s, 5000 + NEW_FOR_MS).size).toBe(0);
  });

  it("returns the same record when nothing changed", () => {
    const prev = { a: 0, c: 5 };
    expect(noteSeen(prev, ["a", "c"], 9)).toBe(prev);
  });
});
