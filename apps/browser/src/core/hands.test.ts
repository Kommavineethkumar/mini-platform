import { describe, expect, it } from "vitest";
import { HINT_MS, TRAIL_MAX, emptyTrack, grabOutcome, hintShown, moveCursor, sameTarget, targetOf, trailShown, type HandsTrack } from "./hands";

const at = (x: number, y: number) => ({ x, y });
const walk = (...pts: [number, number][]) => pts.reduce<HandsTrack>((t, [x, y]) => moveCursor(t, at(x, y)), emptyTrack());

describe("the trail of the agent's cursor (Visible hands)", () => {
  it("starts empty: the first target is the cursor, not a trail mark", () => {
    expect(walk([10, 10])).toEqual({ cursor: at(10, 10), trail: [] });
  });

  it("keeps the last three targets the cursor left, newest first", () => {
    const t = walk([10, 10], [20, 20], [30, 30], [40, 40], [50, 50]);
    expect(TRAIL_MAX).toBe(3);
    expect(t.cursor).toEqual(at(50, 50));
    expect(t.trail).toEqual([at(40, 40), at(30, 30), at(20, 20)]);
  });

  it("does not grow when the cursor points at the same place again (within 2 px)", () => {
    const t = walk([10, 10], [20, 20], [21, 19]);
    expect(t.trail).toEqual([at(10, 10)]);
    expect(t.cursor).toEqual(at(21, 19));
  });

  it("drops a trail mark that the cursor comes back to, so none sits under it", () => {
    const t = walk([10, 10], [20, 20], [30, 30], [10, 10]);
    expect(t.trail).toEqual([at(30, 30), at(20, 20)]);
  });

  it("can keep fewer marks, or none", () => {
    expect(moveCursor(walk([1, 1], [9, 9]), at(20, 20), 1).trail).toEqual([at(9, 9)]);
    expect(moveCursor(walk([1, 1], [9, 9]), at(20, 20), 0).trail).toEqual([]);
  });

  it("never changes the track it was given", () => {
    const before = walk([10, 10], [20, 20]);
    const copy = JSON.parse(JSON.stringify(before));
    moveCursor(before, at(90, 90));
    expect(before).toEqual(copy);
  });

  it("builds a target from a cursor point and, when sound, the element's box", () => {
    expect(targetOf(undefined)).toBeUndefined();
    expect(targetOf({ x: Number.NaN, y: 1 })).toBeUndefined();
    expect(targetOf(at(5, 6))).toEqual(at(5, 6));
    expect(targetOf(at(5, 6), { x: 1, y: 2, w: 10, h: 8 })).toEqual({ x: 5, y: 6, box: { x: 1, y: 2, w: 10, h: 8 } });
    expect(targetOf(at(5, 6), { x: 1, y: 2, w: 0, h: 8 })).toEqual(at(5, 6));
    expect(sameTarget(at(1, 1), undefined)).toBe(false);
  });

  it("is drawn only with the Labs switch on and never under reduced motion", () => {
    expect(trailShown(true, false)).toBe(true);
    expect(trailShown(true, true)).toBe(false);
    expect(trailShown(false, false)).toBe(false);
    expect(trailShown(false, true)).toBe(false);
  });
});

describe("grabbing the agent's cursor", () => {
  const driving = { labsOn: true, agent: true, control: "agent" as const };
  it("pauses the run while the agent drives an agent tab", () => {
    expect(grabOutcome(driving)).toBe("pause");
    expect(grabOutcome({ ...driving, control: undefined })).toBe("pause");
  });
  it("does nothing with the Labs switch off", () => {
    expect(grabOutcome({ ...driving, labsOn: false })).toBe("ignore");
  });
  it("does nothing when the tab is already in the person's hands or is not an agent tab", () => {
    expect(grabOutcome({ ...driving, control: "person" })).toBe("ignore");
    expect(grabOutcome({ ...driving, paused: true })).toBe("ignore");
    expect(grabOutcome({ ...driving, agent: false })).toBe("ignore");
  });
  it("shows the hint for a moment after the grab, only while paused", () => {
    expect(hintShown(undefined, true, 100)).toBe(false);
    expect(hintShown(100, true, 100 + HINT_MS - 1)).toBe(true);
    expect(hintShown(100, true, 100 + HINT_MS)).toBe(false);
    expect(hintShown(100, false, 101)).toBe(false);
  });
});
