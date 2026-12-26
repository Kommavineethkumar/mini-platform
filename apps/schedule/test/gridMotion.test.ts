// @vitest-environment happy-dom
import { applyMotion } from "@mini/kit";
import { afterEach, describe, expect, it } from "vitest";
import { countedKeys, goesHome, placeSig } from "../src/gridMotion";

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

describe("an event that is given up on", () => {
  afterEach(() => applyMotion("full"));
  const held = (moves: Keyframe[][]) => {
    const el = document.createElement("div");
    el.getBoundingClientRect = () => new DOMRect(100, 200, 80, 40);
    el.animate = ((frames: Keyframe[]) => { moves.push(frames); return {}; }) as unknown as typeof el.animate;
    return el;
  };
  it("goes home from where it was in the hand, and is simply there when it is there already or without motion", () => {
    const moves: Keyframe[][] = [], el = held(moves);
    applyMotion("full");
    goesHome(el, { left: 100, top: 200 });
    goesHome(null, { left: 0, top: 0 });
    expect(moves).toEqual([]);
    goesHome(el, { left: 180, top: 150 });
    expect(moves.map((m) => m[0]?.transform)).toEqual(["translate(80px, -50px)"]);
    for (const level of ["reduced", "off"] as const) { applyMotion(level); goesHome(el, { left: 180, top: 150 }); }
    expect(moves).toHaveLength(1);
  });
});
