// Study (Labs): the model of a PDF's excerpts and their map (src/study/model.ts).
import { describe, expect, it } from "vitest";
import {
  STUDY_LIMITS, addExcerpt, canvasMap, cannotAdd, depthOf, excerptId, lineBoxes, mapOrder, moveUnder, nodeText, readStudy,
  removeExcerpt, sameExcerpt, setHue, setNote, siblingAbove, studyKey, studyMap, turnBoxes, writeStudy, type NewExcerpt, type Study,
} from "../src/study/model";

const must = <T>(v: T | null | undefined): T => { if (v === null || v === undefined) throw new Error("expected a value"); return v; };

const ids = ["xaaaaaaaaaa", "xbbbbbbbbbb", "xcccccccccc", "xdddddddddd", "xeeeeeeeeee"] as const;
const n = (page: number, quote: string, y = 0.1): NewExcerpt => ({ page, quote, rects: [{ x: 0.1, y, w: 0.5, h: 0.02 }], rot: 0, chapter: "" });
const build = (...items: [string, NewExcerpt][]): Study => items.reduce<Study>((s, [id, e], i) => addExcerpt(s, e, id, 1000 + i), { excerpts: [] });
const outline = [
  { title: "One", page: 1, level: 0 },
  { title: "One point one", page: 2, level: 1 },
  { title: "Two", page: 10, level: 0 },
];

describe("study model", () => {
  it("keys by workspace and path", () => {
    expect(studyKey("w", "/a b.pdf")).toBe("mini.reader.study.v1:w:%2Fa%20b.pdf");
  });

  it("makes ids it reads back", () => {
    const id = excerptId(() => 0.5);
    expect(id).toMatch(/^x[a-z0-9]{10}$/);
    const s = addExcerpt({ excerpts: [] }, n(1, "hello"), id, 5);
    expect(readStudy(writeStudy(s)).excerpts).toHaveLength(1);
  });

  it("reads each excerpt on its own and drops the bad ones", () => {
    const good = must(addExcerpt({ excerpts: [] }, n(2, "  some\nwords  "), ids[0], 9).excerpts[0]);
    expect(good.quote).toBe("some words");
    const stored = { v: 1, excerpts: [good, { ...good }, { ...good, id: "nope" }, { ...good, id: ids[1], page: 0 }, { ...good, id: ids[2], quote: "  " }, { ...good, id: ids[3], rects: [{ x: 2, y: 0, w: 1, h: 1 }], hue: "lime", rot: 45 }] };
    const r = readStudy(stored);
    expect(r.excerpts.map((e) => e.id)).toEqual([ids[0], ids[3]]);
    expect(r.excerpts[1]).toMatchObject({ rects: [], hue: "amber", rot: 0 });
    expect(readStudy({ v: 2, excerpts: [good] }).excerpts).toEqual([]);
    expect(readStudy(null).excerpts).toEqual([]);
    // A shorter document drops excerpts past its end.
    expect(readStudy(stored, 1).excerpts).toEqual([]);
  });

  it("reads a lost or looping parent as none", () => {
    let s = build([ids[0], n(1, "a")], [ids[1], n(1, "b")]);
    const looped = { v: 1, excerpts: s.excerpts.map((e) => ({ ...e, parent: e.id === ids[0] ? ids[1] : ids[0] })) };
    expect(readStudy(looped).excerpts.map((e) => e.parent)).toEqual([null, null]);
    s = { excerpts: s.excerpts.map((e) => ({ ...e, parent: "xzzzzzzzzzz" })) };
    expect(readStudy(writeStudy(s)).excerpts.map((e) => e.parent)).toEqual([null, null]);
  });

  it("adds once, refuses empty words and a full study", () => {
    const s = build([ids[0], n(3, "The cell")]);
    expect(sameExcerpt(s, n(3, " The  cell "))?.id).toBe(ids[0]);
    expect(addExcerpt(s, n(3, "The cell"), ids[1], 2)).toBe(s);
    expect(cannotAdd(s, n(3, "   "))).toMatch(/Select some words/);
    const full: Study = { excerpts: Array.from({ length: STUDY_LIMITS.excerpts }, (_, i) => ({ ...must(s.excerpts[0]), id: `x${String(i).padStart(10, "0")}` })) };
    expect(cannotAdd(full, n(1, "more"))).toMatch(/already has/);
  });

  it("keeps notes and hues, and leaves the study alone when nothing changes", () => {
    const s = build([ids[0], n(1, "a")]);
    const t = setNote(s, ids[0], "  my words\r\n\r\n\r\nmore  ");
    expect(t.excerpts[0]?.note).toBe("my words\n\nmore");
    expect(setNote(t, ids[0], "my words\n\nmore")).toBe(t);
    expect(setHue(t, ids[0], "blue").excerpts[0]?.hue).toBe("blue");
    expect(setHue(t, ids[0], "lime" as never)).toBe(t);
  });

  it("hangs cards under others without loops or too deep", () => {
    let s = build([ids[0], n(1, "a")], [ids[1], n(1, "b")], [ids[2], n(1, "c")]);
    s = moveUnder(s, ids[1], ids[0]);
    s = moveUnder(s, ids[2], ids[1]);
    expect(depthOf(s, ids[2])).toBe(2);
    expect(moveUnder(s, ids[0], ids[2])).toBe(s);
    expect(moveUnder(s, ids[0], ids[0])).toBe(s);
    expect(moveUnder(s, ids[0], "xzzzzzzzzzz")).toBe(s);
    // Removing the middle one moves its card up.
    const r = removeExcerpt(s, ids[1]);
    expect(r.excerpts.find((e) => e.id === ids[2])?.parent).toBe(ids[0]);
  });

  it("maps cards under the PDF's top chapters in reading order", () => {
    let s = build([ids[0], n(11, "late")], [ids[1], n(2, "lower", 0.8)], [ids[2], n(2, "upper", 0.2)], [ids[3], n(3, "child")]);
    s = moveUnder(s, ids[3], ids[2]);
    const map = studyMap(s, outline);
    expect(map.map((b) => [b.title, b.page])).toEqual([["One", 1], ["Two", 10]]);
    expect(map[0]?.cards.map((c) => c.excerpt.quote)).toEqual(["upper", "lower"]);
    expect(map[0]?.cards[0]?.children[0]?.excerpt.quote).toBe("child");
    expect(mapOrder(map).map((e) => e.quote)).toEqual(["upper", "child", "lower", "late"]);
    // Without an outline the chapter a card was kept with names its branch.
    const flat = studyMap(s, []);
    expect(flat).toHaveLength(1);
    expect(flat[0]?.title).toBe("");
  });

  it("finds the card Tab hangs a card under", () => {
    let s = build([ids[0], n(2, "a", 0.1)], [ids[1], n(2, "b", 0.2)], [ids[2], n(2, "c", 0.3)], [ids[3], n(11, "d")]);
    const map = () => studyMap(s, outline);
    expect(siblingAbove(s, map(), ids[0])).toBeNull();
    expect(siblingAbove(s, map(), ids[1])).toBe(ids[0]);
    s = moveUnder(s, ids[1], ids[0]);
    expect(siblingAbove(s, map(), ids[2])).toBe(ids[0]);
    // Not across chapters.
    expect(siblingAbove(s, map(), ids[3])).toBeNull();
  });

  it("turns boxes with the page", () => {
    const b = [{ x: 0.1, y: 0.2, w: 0.3, h: 0.05 }];
    const q = must(turnBoxes(b, 0, 90)[0]);
    expect(q.x).toBeCloseTo(0.75); expect(q.y).toBeCloseTo(0.1); expect(q.w).toBeCloseTo(0.05); expect(q.h).toBeCloseTo(0.3);
    const back = must(turnBoxes(turnBoxes(b, 0, 270), 270, 0)[0]);
    expect(back.x).toBeCloseTo(0.1); expect(back.y).toBeCloseTo(0.2);
    expect(turnBoxes(b, 90, 90)).toEqual(b);
  });

  it("joins a selection's boxes into lines on the page", () => {
    const page = { left: 100, top: 50, width: 400, height: 800 };
    const lines = lineBoxes([
      { left: 120, top: 100, width: 100, height: 16 },
      { left: 220, top: 101, width: 80, height: 14 },
      { left: 110, top: 120, width: 200, height: 16 },
      { left: 0, top: 0, width: 50, height: 10 }, // off the page
    ], page);
    expect(lines).toHaveLength(2);
    expect(lines[0]).toMatchObject({ x: 0.05, y: 0.0625, w: 0.45 });
    expect(lineBoxes([{ left: 0, top: 0, width: 5, height: 5 }], { left: 0, top: 0, width: 0, height: 10 })).toEqual([]);
  });

  it("sends Canvas a bounded map with the way back", () => {
    let s = build([ids[0], n(2, "upper", 0.2)], [ids[1], n(11, "late")]);
    s = setNote(s, ids[0], "Why it matters");
    const { map, left } = canvasMap("Biology", studyMap(s, outline));
    expect(left).toBe(0);
    expect(map.t).toBe("Biology");
    expect(map.c?.map((c) => c.t)).toEqual(["One", "Two"]);
    expect(map.c?.[0]?.c?.[0]).toEqual({ t: "Why it matters\n“upper”", x: ids[0], p: 2 });
    expect(nodeText(must(s.excerpts[1]))).toBe("“late”");
    // No chapters: the cards hang right under the title.
    expect(canvasMap("B", studyMap(s, [])).map.c?.map((c) => c.x)).toEqual([ids[0], ids[1]]);
    const many: Study = { excerpts: Array.from({ length: 200 }, (_, i) => ({ ...must(s.excerpts[1]), id: `x${String(i).padStart(10, "0")}`, at: i })) };
    const big = canvasMap("B", studyMap(many, []));
    expect(big.left).toBe(200 - 149);
    expect(big.map.c).toHaveLength(149);
  });
});
