// @vitest-environment happy-dom
// Molt (labs.molt, frame/Molt.tsx): what the veil draws in each pane at each phase.
import { describe, expect, it } from "vitest";
import { drawsFor } from "./Molt";
import { moltTimes, type Molt } from "../state/molt";

const boxes: Record<string, { x: number; y: number; w: number; h: number }> = { a: { x: 0, y: 0, w: 400, h: 300 }, b: { x: 600, y: 0, w: 400, h: 300 } };
const boxOf = (id: string) => boxes[id] ?? null;
const molt = (over: Partial<Molt>): Molt => ({
  id: 1, appId: "notes", name: "Notes", kind: "update", origin: { x: 100, y: 100 },
  panes: [{ itemId: "a", delay: 0 }, { itemId: "b", delay: 190 }, { itemId: "gone", delay: 0 }], phase: "closing", at: 0, ...over,
});

describe("Molt veil", () => {
  it("shows a breathing drop only in the pressed pane while the new version loads", () => {
    const d = drawsFor(molt({ phase: "still" }), 0, false, boxOf);
    expect(d.map((x) => x.itemId)).toEqual(["a"]);
    expect(d[0]).toMatchObject({ ox: 100, oy: 100, open: false, ring: 1 });
    expect(drawsFor(molt({ phase: "still" }), 0, true, boxOf)).toEqual([]);
  });
  it("reaches the farther pane later, entering from the side facing the press", () => {
    const t = moltTimes(false);
    const d = drawsFor(molt({}), t.close, false, boxOf);
    expect(d.map((x) => x.itemId)).toEqual(["a", "b"]);
    expect(d[0].k).toBe(1);
    expect(d[1].k).toBeLessThan(1);
    expect(d[1]).toMatchObject({ ox: 0, oy: 100 });
  });
  it("fades instead of rippling in reduced motion", () => {
    const t = moltTimes(true);
    const half = drawsFor(molt({ panes: [{ itemId: "a", delay: 0 }] }), t.close / 2, true, boxOf)[0];
    expect(half.ring).toBe(0);
    expect(half.fade).toBeCloseTo(0.5);
    const opening = drawsFor(molt({ phase: "opening", panes: [{ itemId: "a", delay: 0 }] }), t.open, true, boxOf)[0];
    expect(opening.fade).toBeCloseTo(0);
  });
  it("hides the edge once the veil is shut", () => {
    expect(drawsFor(molt({ phase: "shut" }), 0, false, boxOf).every((x) => x.ring === 0 && x.fade === 1)).toBe(true);
  });
});
