// Study (Labs): the view's pure helpers: the hand-off Canvas reads (Canvas's studyArrival.ts), the light on going to an
// excerpt, and where the Excerpt button sits beside the selected words.
import { describe, expect, it } from "vitest";
import { chipPlace } from "../src/study/ExcerptChip";
import { addExcerpt, studyMap, type NewExcerpt, type Study } from "../src/study/model";
import { excerptLight, handoffId, studyHandoff, studyOn } from "../src/study/useStudy";

const must = <T>(v: T | null | undefined): T => { if (v === null || v === undefined) throw new Error("expected a value"); return v; };

const n = (page: number, quote: string): NewExcerpt => ({ page, quote, rects: [{ x: 0.1, y: 0.2, w: 0.5, h: 0.02 }, { x: 0.1, y: 0.23, w: 0.3, h: 0.02 }], rot: 0, chapter: "" });

describe("study view", () => {
  it("is on only for a true switch", () => {
    expect(studyOn({ labsStudy: true })).toBe(true);
    expect(studyOn({ labsStudy: "true" })).toBe(false);
    expect(studyOn(undefined)).toBe(false);
  });

  it("sends Canvas a map it can read: a fresh id, the time, the PDF and a tree with pages and excerpt ids", () => {
    expect(handoffId(() => 0.5)).toMatch(/^[a-z0-9]{16}$/);
    let s: Study = { excerpts: [] };
    s = addExcerpt(s, n(2, "first"), "xaaaaaaaaaa", 1);
    s = addExcerpt(s, n(12, "second"), "xbbbbbbbbbb", 2);
    const branches = studyMap(s, [{ title: "One", page: 1, level: 0 }, { title: "Two", page: 10, level: 0 }]);
    const { handoff, left } = studyHandoff("Cells", "/a/cells.pdf", branches, 99, "abcdefgh1234");
    expect(left).toBe(0);
    expect(handoff).toMatchObject({ v: 1, id: "abcdefgh1234", at: 99, from: "reader", title: "Cells", back: { path: "/a/cells.pdf" } });
    expect(handoff.map.c?.map((c) => c.t)).toEqual(["One", "Two"]);
    expect(handoff.map.c?.[1]?.c?.[0]).toMatchObject({ x: "xbbbbbbbbbb", p: 12 });
  });

  it("lights all of an excerpt's lines as one rectangle", () => {
    const s = addExcerpt({ excerpts: [] }, n(3, "words"), "xaaaaaaaaaa", 1);
    const lit = excerptLight(must(s.excerpts[0]), 0);
    expect(lit).toMatchObject({ page: 3, x: 0.1, y: 0.2, rot: 0 });
    expect(lit?.w).toBeCloseTo(0.5);
    expect(lit?.h).toBeCloseTo(0.05);
  });

  it("puts the Excerpt button above the words, or under them near the top, and inside the pane", () => {
    const root = { left: 0, top: 0, width: 800, height: 600 };
    expect(chipPlace({ x: 400, y: 200, top: 180 }, root)).toEqual({ x: 344, y: 144 });
    // Under the floating bar there is no room, so it goes below; a selection as tall as the pane still leaves it in view.
    expect(chipPlace({ x: 400, y: 100, top: 80 }, root)).toEqual({ x: 344, y: 108 });
    expect(chipPlace({ x: 400, y: 590, top: 20 }, root).y).toBe(560);
    expect(chipPlace({ x: 2, y: 100, top: 80 }, root).x).toBe(8);
    expect(chipPlace({ x: 799, y: 100, top: 80 }, root).x).toBe(680);
  });
});
