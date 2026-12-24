import { describe, expect, it } from "vitest";
import { countedKeys, placeSig } from "../src/gridMotion";

describe("grid motion", () => {
  it("names the pieces of an event by order, not by day, so one moved to another day keeps its key", () => {
    const key = countedKeys();
    expect(["a", "b", "a", "a"].map(key)).toEqual(["a#0", "b#0", "a#1", "a#2"]);
    expect(countedKeys()("a")).toBe("a#0");
  });

  it("tells a moved event from one whose words changed", () => {
    const at = (start: number, end: number, title = "x") => ({ value: { start, end, title } });
    expect(placeSig([at(1, 2, "one")])).toBe(placeSig([at(1, 2, "two")]));
    expect(placeSig([at(1, 2)])).not.toBe(placeSig([at(2, 3)]));
    expect(placeSig([at(1, 2)], [{ start: 5, end: 6 }])).not.toBe(placeSig([at(1, 2)], [{ start: 6, end: 7 }]));
  });
});
