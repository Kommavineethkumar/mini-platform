import { describe, expect, it } from "vitest";
import type { ArticleNote, Block } from "./reader";
import { canJustify, dropCapBlock, marginFits, marginNotesByBlock, notesByBlock, piecesOf, refLabel, scaleVars, typeScale, wideFigure, zoomedScale } from "./typeset";

const multiple = (n: number, unit: number) => Math.abs(n / unit - Math.round(n / unit)) < 1e-6;

describe("typeScale", () => {
  it("is a modular scale whose every line height sits on the body's rhythm", () => {
    for (const base of [14, 16, 19, 22, 28]) {
      const s = typeScale(base);
      expect(s.unit).toBeCloseTo(base * 1.5, 2);
      for (const step of [s.title, s.h2, s.h3, s.h4]) {
        expect(multiple(step.lh, s.unit)).toBe(true);
        expect(step.lh).toBeGreaterThanOrEqual(step.size * 1.1 - 1e-6);
      }
      expect(multiple(s.small.lh, s.unit / 2)).toBe(true);
      expect(s.small.lh).toBeGreaterThanOrEqual(s.small.size * 1.3 - 1e-6);
      // A real scale: each step is the one below times the ratio.
      expect(s.h3.size).toBeCloseTo(base * 1.25, 1);
      expect(s.h2.size).toBeCloseTo(s.h3.size * 1.25, 1);
      expect(s.title.size).toBeCloseTo(base * 1.25 ** 4, 1);
      expect(s.small.size).toBeCloseTo(base / 1.25, 1);
    }
  });

  it("keeps the body size inside sane bounds", () => {
    expect(typeScale(2).base).toBe(10);
    expect(typeScale(400).base).toBe(40);
    expect(typeScale(Number.NaN).base).toBe(19);
  });

  it("gives the view its custom properties, with a measure of about 66 characters", () => {
    const v = scaleVars(typeScale(20));
    expect(v["--ts-base"]).toBe("20px");
    expect(v["--ts-lh"]).toBe("30px");
    expect(v["--ts-measure"]).toBe("66ch");
    expect(Object.keys(v)).toEqual(expect.arrayContaining(["--ts-title", "--ts-h2-lh", "--ts-small-lh"]));
  });
});

describe("canJustify", () => {
  it("justifies only where the language is known and is hyphenated", () => {
    expect(canJustify("en")).toBe(true);
    expect(canJustify("de-CH")).toBe(true);
    expect(canJustify(undefined)).toBe(false);
    expect(canJustify("")).toBe(false);
    expect(canJustify("ja")).toBe(false);
    expect(canJustify("zh-Hant")).toBe(false);
    expect(canJustify("th")).toBe(false);
  });
});

describe("piecesOf", () => {
  const text = "One two three four.";
  it("puts references between the runs and keeps the text exactly", () => {
    const runs = [{ text: "One " }, { text: "two three", id: "h1", color: "yellow" as const }, { text: " four." }];
    const p = piecesOf(text, runs, [{ at: 7, note: "n1" }, { at: text.length, note: "n2" }, { at: 0, note: "n0" }]);
    expect(p).toEqual([
      { kind: "ref", note: "n0" },
      { kind: "text", text: "One " },
      { kind: "text", text: "two", id: "h1", color: "yellow" },
      { kind: "ref", note: "n1" },
      { kind: "text", text: " three", id: "h1", color: "yellow" },
      { kind: "text", text: " four." },
      { kind: "ref", note: "n2" },
    ]);
    expect(p.map((x) => (x.kind === "text" ? x.text : "")).join("")).toBe(text);
  });

  it("clamps a reference past the end and handles no references", () => {
    expect(piecesOf("ab", [{ text: "ab" }], [{ at: 99, note: "n" }])).toEqual([{ kind: "text", text: "ab" }, { kind: "ref", note: "n" }]);
    expect(piecesOf("ab", [{ text: "ab" }])).toEqual([{ kind: "text", text: "ab" }]);
  });
});

describe("notesByBlock", () => {
  const notes: ArticleNote[] = [
    { id: "n1", label: "1", text: "First.", kind: "footnote" },
    { id: "n2", label: "2", text: "Second.", kind: "footnote" },
  ];
  const blocks: Block[] = [
    { t: "p", text: "a", refs: [{ at: 1, note: "n2" }, { at: 0, note: "n1" }] },
    { t: "code", text: "x" },
    { t: "p", text: "b", refs: [{ at: 0, note: "n1" }, { at: 1, note: "missing" }] },
  ];
  it("places each note beside the block that first references it, in reference order", () => {
    const m = notesByBlock(blocks, notes);
    expect(m.get(0)?.map((n) => n.id)).toEqual(["n1", "n2"]);
    expect(m.has(2)).toBe(false);
    expect(notesByBlock(blocks).size).toBe(0);
  });
});

describe("marginNotesByBlock", () => {
  const a = (id: string, block: number, start: number, note?: string, found = true) => ({
    highlight: { id, color: "blue" as const, ...(note ? { note } : {}) }, parts: [{ block, start, text: `passage ${id}` }], found,
  });
  it("shows highlights that carry a thought, or the one being written, beside the block where they start", () => {
    const m = marginNotesByBlock([a("x", 2, 5, "Later"), a("y", 2, 1, "Earlier"), a("z", 0, 0), a("lost", 1, 0, "Gone", false), a("w", 3, 0)], "w");
    expect([...m.keys()].sort()).toEqual([2, 3]);
    expect(m.get(2)?.map((n) => n.id)).toEqual(["y", "x"]);
    expect(m.get(3)).toEqual([{ id: "w", color: "blue", note: "", quote: "passage w", editing: true }]);
  });
});

describe("small rules", () => {
  it("drops a cap only on a first paragraph that opens with a letter and is long enough", () => {
    const long = "A".padEnd(100, "a");
    expect(dropCapBlock([{ t: "h", level: 2, text: "Intro" }, { t: "p", text: long }])).toBe(1);
    expect(dropCapBlock([{ t: "p", text: `“${long}` }])).toBe(-1);
    expect(dropCapBlock([{ t: "p", text: "Short." }])).toBe(-1);
    expect(dropCapBlock([{ t: "code", text: long }])).toBe(-1);
  });

  it("sets clearly landscape, large figures wide", () => {
    expect(wideFigure({ t: "figure", text: "", alt: "", w: 1600, h: 800 })).toBe(true);
    expect(wideFigure({ t: "figure", text: "", alt: "", w: 800, h: 600 })).toBe(false);
    expect(wideFigure({ t: "figure", text: "", alt: "" })).toBe(false);
  });

  it("names references in words", () => {
    expect(refLabel({ id: "n1", label: "4", text: "", kind: "footnote" })).toBe("Note 4");
    expect(refLabel({ id: "n1", label: "", text: "", kind: "margin" })).toBe("Margin note");
    expect(refLabel(undefined)).toBe("Note");
  });
});

describe("zoomedScale (the tab's zoom)", () => {
  it("is the Reader's scale at 100 percent, or with no zoom", () => {
    expect(zoomedScale(19)).toEqual(typeScale(19));
    expect(zoomedScale(19, 1)).toEqual(typeScale(19));
    expect(zoomedScale(19, Number.NaN)).toEqual(typeScale(19));
  });

  it("scales every step and the rhythm together, so the page keeps its proportions", () => {
    const s = zoomedScale(20, 1.5);
    expect(s.base).toBe(30);
    expect(s.unit).toBe(45);
    for (const step of [s.title, s.h2, s.h3, s.h4]) expect(multiple(step.lh, s.unit)).toBe(true);
    expect(s.h2.size / s.base).toBeCloseTo(typeScale(20).h2.size / 20, 2);
    // The measure is in characters, so it stays about 66 a line at any size.
    expect(scaleVars(s)["--ts-measure"]).toBe("66ch");
    expect(scaleVars(s)["--ts-base"]).toBe("30px");
  });

  it("clamps the text size first and the zoom to the Browser's 30 to 300 percent", () => {
    expect(zoomedScale(400, 2).base).toBe(80);
    expect(zoomedScale(19, 10).base).toBe(57);
    expect(zoomedScale(19, 0.01).base).toBeCloseTo(5.7, 2);
  });
});

describe("marginFits", () => {
  it("opens the margin in a wide pane at 100 percent, about where it always opened", () => {
    const s = typeScale(19);
    expect(marginFits(1000, s)).toBe(true);
    expect(marginFits(780, s)).toBe(true);
    expect(marginFits(700, s)).toBe(false);
  });

  it("folds the margin away when a zoom would leave the text too short a line beside it", () => {
    expect(marginFits(1000, zoomedScale(19, 1))).toBe(true);
    expect(marginFits(1000, zoomedScale(19, 1.5))).toBe(false);
    // A wider pane has room again, in step with the zoom.
    expect(marginFits(1300, zoomedScale(19, 1.5))).toBe(true);
    // Zoomed out, a narrower pane is enough.
    expect(marginFits(600, zoomedScale(19, 0.75))).toBe(true);
  });

  it("never opens it before the page is measured", () => {
    expect(marginFits(0, typeScale(19))).toBe(false);
    expect(marginFits(Number.NaN, typeScale(19))).toBe(false);
  });
});
