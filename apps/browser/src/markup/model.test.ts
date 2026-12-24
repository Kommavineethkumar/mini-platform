import { describe, expect, it } from "vitest";
import { addMarks, arrowShape, BADGE, badgePlaces, coverPixels, edit, EMPTY_DOC, fitScale, HALO, inArea, keptArea, markFrom, markInMiddle, moveMark, numbered, outside, pullHandle, redo, removeMark, resizeMark, setNote, startHistory, undo, type ArrowMark, type BoxMark, type CoverMark, type Doc, type Rect } from "./model";

const must = <T,>(v: T | null | undefined): T => { if (v === null || v === undefined) throw new Error("It is not there"); return v; };
const area: Rect = { x: 0, y: 0, w: 1000, h: 600 };
const box = (id: string, x: number, y: number, w = 100, h = 40, note = ""): BoxMark => ({ id, kind: "box", rect: { x, y, w, h }, note });
const arrow = (id: string, x0: number, y0: number, x1: number, y1: number, note = ""): ArrowMark => ({ id, kind: "arrow", from: { x: x0, y: y0 }, to: { x: x1, y: y1 }, note });
const cover = (id: string, x: number, y: number, w = 100, h = 40, found?: string): CoverMark => ({ id, kind: "cover", rect: { x, y, w, h }, ...(found ? { found } : {}) });
const doc = (...marks: Doc["marks"]): Doc => ({ ...EMPTY_DOC, marks });

describe("marks on a picture", () => {
  it("numbers arrows and boxes in the order they were drawn, never covers", () => {
    const d = doc(box("a", 10, 10), cover("c", 200, 10), arrow("b", 300, 300, 200, 200));
    expect(numbered(d, area).map((x) => [x.n, x.mark.id])).toEqual([[1, "a"], [2, "b"]]);
  });

  it("leaves out what the kept part does not show, and brings it back with the picture", () => {
    const d = { ...doc(box("a", 10, 10), arrow("b", 20, 20, 800, 500), box("c", 700, 480)), cut: { x: 600, y: 400, w: 300, h: 200 } };
    const kept = keptArea(area, d.cut);
    expect(numbered(d, kept).map((x) => [x.n, x.mark.id])).toEqual([[1, "b"], [2, "c"]]);
    expect(outside(d, kept)).toBe(1);
    expect(numbered(d, keptArea(area, null))).toHaveLength(3);
    // An arrow counts by what it points at, wherever it starts.
    expect(inArea(arrow("x", 800, 500, 10, 10), kept)).toBe(false);
  });

  it("keeps every number whole inside the picture, and steps aside from another", () => {
    const d = doc(box("a", 0, 0), box("b", 2, 3), arrow("c", 1000, 600, 500, 300), arrow("e", 999, 0, 400, 300));
    for (const u of [1, 2.5]) {
      const places = badgePlaces(numbered(d, area), area, u), r = (BADGE + HALO) * u;
      for (const p of places.values()) {
        expect(p.x - r).toBeGreaterThanOrEqual(0); expect(p.y - r).toBeGreaterThanOrEqual(0);
        expect(p.x + r).toBeLessThanOrEqual(1000); expect(p.y + r).toBeLessThanOrEqual(600);
      }
      const all = [...places.values()];
      for (let i = 0; i < all.length; i++) for (let j = 0; j < i; j++) expect(Math.hypot(all[i]?.x - all[j]?.x, all[i]?.y - all[j]?.y)).toBeGreaterThan(r * 1.5);
    }
  });

  it("puts an arrow's point exactly where the drag ended", () => {
    const m = markFrom("arrow", "a", { x: 100, y: 100 }, { x: 320, y: 240 }, area, 1) as ArrowMark;
    expect(m.to).toEqual({ x: 320, y: 240 });
    expect(arrowShape(m.from, m.to, 1).head[0]).toEqual({ x: 320, y: 240 });
  });

  it("makes a press with the arrow point at the place pressed, from a side that has room", () => {
    const m = markFrom("arrow", "a", { x: 5, y: 5 }, { x: 6, y: 5 }, area, 1) as ArrowMark;
    expect(m.to).toEqual({ x: 6, y: 5 });
    expect(m.from.x).toBeGreaterThan(40); expect(m.from.y).toBeGreaterThan(40);
    expect(markFrom("box", "b", { x: 5, y: 5 }, { x: 7, y: 6 }, area, 1)).toBeNull();
    expect(markFrom("cover", "c", { x: 5, y: 5 }, { x: 300, y: 6 }, area, 1)).toBeNull();
  });

  it("holds a drag that leaves the picture at its edge", () => {
    expect(markFrom("box", "b", { x: 900, y: 500 }, { x: 4000, y: 4000 }, area, 1)).toMatchObject({ rect: { x: 900, y: 500, w: 100, h: 100 } });
  });

  it("moves and sizes without leaving the picture or turning into nothing", () => {
    expect(moveMark(box("a", 950, 10, 50, 40), 500, -500, area)).toMatchObject({ rect: { x: 950, y: 0 } });
    expect(moveMark(arrow("a", 10, 10, 100, 100), -50, 0, area)).toMatchObject({ from: { x: 0, y: 10 }, to: { x: 90, y: 100 } });
    expect(resizeMark(box("a", 10, 10, 20, 20), -500, 8, area)).toMatchObject({ rect: { x: 10, y: 10, w: 8, h: 28 } });
    expect(resizeMark(arrow("a", 10, 10, 100, 100), 8, 0, area)).toMatchObject({ from: { x: 10, y: 10 }, to: { x: 108, y: 100 } });
    // Pulled past the other side, a box turns over.
    expect(pullHandle(box("a", 100, 100, 50, 50), "nw", { x: 200, y: 180 }, area)).toMatchObject({ rect: { x: 150, y: 150, w: 50, h: 30 } });
  });

  it("puts a mark in the middle for the keyboard", () => {
    for (const tool of ["arrow", "box", "cover"] as const) expect(inArea(markInMiddle(tool, "k", area, 1), { x: 480, y: 280, w: 40, h: 40 })).toBe(true);
  });

  it("takes a personal detail's covers away together, and does not offer it again", () => {
    const d = doc(cover("a", 0, 0, 90, 10, "email:1:1"), cover("b", 0, 12, 40, 10, "email:1:1"), cover("c", 300, 0));
    expect(removeMark(d, "b")).toMatchObject({ marks: [{ id: "c" }], shown: ["email:1:1"] });
    expect(removeMark(d, "c")).toMatchObject({ shown: [] });
  });
});

describe("undo", () => {
  it("steps back and forward, and typing in one remark is one step", () => {
    let h = startHistory();
    h = edit(h, addMarks(h.now, box("a", 10, 10)));
    for (const t of ["T", "To", "Too"]) h = edit(h, setNote(h.now, "a", t), "note:a");
    h = edit(h, addMarks(h.now, box("b", 10, 100)));
    h = edit(h, setNote(h.now, "a", "Too high"), "note:a");
    h = undo(undo(h));
    expect(h.now.marks).toMatchObject([{ note: "Too" }]);
    expect(undo(h).now.marks).toMatchObject([{ note: "" }]);
    expect(redo(redo(h)).now.marks).toMatchObject([{ note: "Too high" }, { id: "b" }]);
    expect(undo(undo(undo(h))).now).toBe(EMPTY_DOC);
  });
  it("does not join typing after an undo to the typing before it", () => {
    let h = edit(startHistory(doc(box("a", 1, 1))), doc(box("a", 1, 1, 100, 40, "one")), "note:a");
    h = edit(undo(h), doc(box("a", 1, 1, 100, 40, "two")), "note:a");
    expect(undo(h).now.marks).toMatchObject([{ note: "" }]);
  });
});

describe("the picture that is sent", () => {
  it("rounds a cover outwards to whole pixels, at every scale", () => {
    const c = { x: 100.4, y: 50.6, w: 30.3, h: 12.2 }, part = { x: 20, y: 10, w: 400, h: 300 };
    for (const s of [.31, .5, 1, 1.37, 2, 3]) {
      const r = must(coverPixels(c, part, s));
      for (const v of [r.x, r.y, r.w, r.h]) expect(Number.isInteger(v)).toBe(true);
      expect(r.x).toBeLessThanOrEqual((c.x - 20) * s - 1); expect(r.y).toBeLessThanOrEqual((c.y - 10) * s - 1);
      expect(r.x + r.w).toBeGreaterThanOrEqual((c.x + c.w - 20) * s + 1); expect(r.y + r.h).toBeGreaterThanOrEqual((c.y + c.h - 10) * s + 1);
    }
    expect(coverPixels({ x: 900, y: 0, w: 10, h: 10 }, part, 1)).toBeNull();
  });
  it("shows all of an ordinary picture and only the width of a long page", () => {
    expect(fitScale({ x: 0, y: 0, w: 1000, h: 700 }, 800, 500, 1.25)).toBeCloseTo(500 / 700);
    expect(fitScale({ x: 0, y: 0, w: 1000, h: 9000 }, 800, 500, 1.25)).toBeCloseTo(.8);
    expect(fitScale({ x: 0, y: 0, w: 100, h: 60 }, 800, 500, 1.6)).toBe(1.6);
  });
});
