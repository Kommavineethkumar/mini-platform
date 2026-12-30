import { describe, expect, it } from "vitest";
import { axisMarks, scaleOf, share, shortNumber, splitTime } from "../src/view/chartMath";
import { colAt, edgesOf, fitWidths, forms, oneLine, pasted, sampleRows, sortWords, tallPlace, tallScroll, wantWidth, wordsPattern } from "../src/view/gridMath";

describe("a table taller than a browser will draw", () => {
  const real = 56_000_000, most = 15_000_000, view = 600;
  it("moves by exactly as much as the wheel does, and by its share when the scroll bar is dragged", () => {
    const mid = tallScroll({ top: 0, off: 0 }, 7_499_700, view, real, most);
    expect(mid.top + mid.off).toBeCloseTo((real - view) / 2, -1);
    const next = tallScroll(mid, mid.top + 90, view, real, most);
    expect(next.top + next.off - (mid.top + mid.off)).toBe(90);
  });
  it("reaches the first and the last row, and any row asked for", () => {
    const end = tallScroll({ top: 14_000_000, off: 1 }, most - view, view, real, most);
    expect(end.top + end.off).toBe(real - view);
    expect(tallScroll(end, 0, view, real, most)).toEqual({ top: 0, off: 0 });
    const there = tallPlace(33_333_333, view, real, most);
    expect(there.top + there.off).toBe(33_333_333);
    expect(there.top).toBeLessThanOrEqual(most - view);
  });
  it("leaves a shorter table alone", () => { expect(tallScroll({ top: 0, off: 0 }, 5_000, view, 5_600_000, most)).toEqual({ top: 5_000, off: 0 }); });
});

describe("columns", () => {
  it("finds the column under a point", () => {
    const edges = edgesOf([100, 50, 200]);
    expect(edges).toEqual([0, 100, 150, 350]);
    expect([0, 99, 100, 149, 150, 900].map((x) => colAt(edges, x))).toEqual([0, 0, 1, 1, 2, 2]);
  });
  it("keeps a long column within reason, gives it what is left of a wide pane, and never touches a width set by hand", () => {
    expect(fitWidths([120, 900], [], 500)).toEqual([120, 380]);
    expect(fitWidths([120, 900], [], 2_000)).toEqual([120, 560]);
    expect(fitWidths([120, 900], [undefined, 90], 2_000)).toEqual([120, 90]);
    expect(fitWidths([120, 900], [], 300)[1]).toBeLessThanOrEqual(186);
  });
  it("counts a hyphen as wide as a figure, as it is among figures of one width, so a date keeps its time", () => {
    const pen = { cell: (t: string) => [...t].reduce((w, c) => w + (c === "0" ? 8 : 4), 0), head: () => 0 }, sheet = (text: string) => ({ rows: 1, columns: [{ name: "" }], text: () => text }) as unknown as Parameters<typeof wantWidth>[0];
    expect(wantWidth(sheet("2026-12-24 09:00"), 0, pen)).toBe(14 * 8 + 2 * 4 + 26);
  });
  it("judges a column from rows all over the sheet", () => {
    const some = sampleRows(200_000);
    expect(some.length).toBeLessThan(200);
    expect(some[some.length - 1]).toBe(199_999);
    expect(sampleRows(3)).toEqual([0, 1, 2]);
  });
});

describe("cells as text", () => {
  it("shows many lines on one, and cuts what nobody reads in a cell", () => {
    expect(oneLine("a\r\nb\tc")).toBe("a ↵ b c");
    expect(oneLine("x".repeat(9_999)).length).toBe(301);
  });
  it("copies as tabs and lines, and as a table in which nothing from a cell is markup", () => {
    const out = forms([["Name", "Note"], ["<img src=x onerror=1>", 'two\nlines "here"']], true);
    expect(out.text).toBe('Name\tNote\n<img src=x onerror=1>\t"two\nlines ""here"""');
    expect(out.html).toBe('<table><tr><th>Name</th><th>Note</th></tr><tr><td>&lt;img src=x onerror=1&gt;</td><td>two<br>lines &quot;here&quot;</td></tr></table>');
  });
  it("reads back what it copied", () => { expect(pasted(forms([["a", 'b "c"\nd'], ["", "e"]]).text)).toEqual([["a", 'b "c"\nd'], ["", "e"]]); });
  it("keeps a quote that does not go round the whole cell, as spreadsheets and pages copy one", () => {
    expect(pasted('"Big" Tom\t12" screen\n"no end\tnext\n"two\nlines"\t""')).toEqual([['"Big" Tom', '12" screen'], ['"no end', "next"], ["two\nlines", ""]]);
  });
  it("takes what was looked for as plain text, not as a pattern", () => {
    expect("a.b axb".split(wordsPattern("a.b") as RegExp)).toEqual(["", "a.b", " axb"]);
    expect(wordsPattern("  ")).toBeNull();
  });
  it("says a sort in words that fit the column", () => { expect([sortWords({ kind: "date" }, true), sortWords({ kind: "number" }, false), sortWords({ kind: "text" }, false)]).toEqual(["Newest first", "Smallest first", "A to Z"]); });
});

describe("an axis", () => {
  it("has round steps, always with nought, on both sides when values go below it", () => {
    expect(scaleOf([12, 7_365]).ticks).toEqual([0, 2_500, 5_000, 7_500]);
    const both = scaleOf([-80, 300]);
    expect(both.ticks).toContain(0);
    expect(both.low).toBeLessThanOrEqual(-80);
    expect(share(0, both)).toBeGreaterThan(0);
    expect(scaleOf([0, 0]).ticks).toEqual([0]);
  });
  it("writes large numbers short", () => {
    expect([shortNumber(12_000, { prefix: "$", suffix: "" }), shortNumber(-1_500_000), shortNumber(2_500), shortNumber(12, { prefix: "", suffix: "%" })]).toEqual(["$12K", "−1.5M", "2,500", "12%"]);
  });
  it("says a year once, and leaves out labels that would run into each other", () => {
    const months = ["Nov 2025", "Dec 2025", "Jan 2026", "Feb 2026"];
    expect(axisMarks(months, 600).map((m) => `${m.name} ${m.year}`.trim())).toEqual(["Nov 2025", "Dec", "Jan 2026", "Feb"]);
    expect(axisMarks(months, 80).length).toBeLessThan(4);
    expect(splitTime("Week of 2 Mar 2026")).toEqual({ name: "2 Mar", year: "2026" });
    expect(splitTime("2026")).toEqual({ name: "2026", year: "" });
  });
});
