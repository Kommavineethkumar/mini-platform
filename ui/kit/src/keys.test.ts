// keys.ts: typeahead, list stepping and grid stepping, as pure functions.
import { describe, expect, it } from "vitest";
import { createTypeahead, gridStep, listStep, matchTypeahead, typeaheadChar, type GridRect } from "./keys";

const press = (key: string, mods: Partial<Record<"ctrlKey" | "metaKey" | "altKey" | "isComposing", boolean>> = {}) =>
  ({ key, ctrlKey: false, metaKey: false, altKey: false, isComposing: false, ...mods });

describe("typeaheadChar", () => {
  it("takes one printable character", () => {
    expect(typeaheadChar(press("s"))).toBe("s");
    expect(typeaheadChar(press("S"))).toBe("S");
    expect(typeaheadChar(press("é"))).toBe("é");
    expect(typeaheadChar(press("3"))).toBe("3");
  });
  it("ignores shortcuts, named keys, Space, composition and control characters", () => {
    for (const mod of ["ctrlKey", "metaKey", "altKey"] as const) expect(typeaheadChar(press("s", { [mod]: true }))).toBeNull();
    for (const key of ["Enter", "ArrowDown", "Tab", "Escape", "Dead", "Shift", " ", "", "\u0007"]) expect(typeaheadChar(press(key))).toBeNull();
    expect(typeaheadChar(press("k", { isComposing: true }))).toBeNull();
  });
});

describe("matchTypeahead", () => {
  const labels = ["Open", "Settings", "Share", "Sign out", "Équipe", "  Quit"];
  it("moves to the next item starting with a letter and wraps", () => {
    expect(matchTypeahead(labels, "s", -1)).toBe(1);
    expect(matchTypeahead(labels, "s", 1)).toBe(2);
    expect(matchTypeahead(labels, "s", 3)).toBe(1);
  });
  it("ignores case, accents and leading spaces", () => {
    expect(matchTypeahead(labels, "e", 0)).toBe(4);
    expect(matchTypeahead(labels, "É", 0)).toBe(4);
    expect(matchTypeahead(labels, "q", 0)).toBe(5);
  });
  it("keeps the current item while a longer query still matches it", () => {
    expect(matchTypeahead(labels, "se", 1)).toBe(1);
    expect(matchTypeahead(labels, "sh", 1)).toBe(2);
    expect(matchTypeahead(labels, "sig", 0)).toBe(3);
  });
  it("cycles items with one initial when the same letter is typed again, unless that exact prefix exists", () => {
    expect(matchTypeahead(labels, "ss", 1)).toBe(2);
    expect(matchTypeahead(labels, "sss", 2)).toBe(3);
    expect(matchTypeahead(["Notes", "Noon", "nn tools"], "nn", 0)).toBe(2);
  });
  it("returns -1 when nothing matches or there is nothing to match", () => {
    expect(matchTypeahead(labels, "z", 0)).toBe(-1);
    expect(matchTypeahead(labels, "", 0)).toBe(-1);
    expect(matchTypeahead([], "s", -1)).toBe(-1);
  });
});

describe("createTypeahead", () => {
  it("joins characters typed close together and starts over after a pause", () => {
    let t = 1000;
    const ta = createTypeahead(500, () => t);
    expect(ta.push("s")).toBe("s");
    t += 200; expect(ta.push("e")).toBe("se");
    t += 600; expect(ta.push("q")).toBe("q");
    ta.reset(); expect(ta.push("a")).toBe("a");
  });
});

describe("listStep", () => {
  it("steps and stops at the ends", () => {
    expect(listStep("ArrowDown", 0, 3)).toBe(1);
    expect(listStep("ArrowDown", 2, 3)).toBe(2);
    expect(listStep("ArrowUp", 0, 3)).toBe(0);
    expect(listStep("ArrowUp", 2, 3)).toBe(1);
  });
  it("wraps when asked", () => {
    expect(listStep("ArrowDown", 2, 3, true)).toBe(0);
    expect(listStep("ArrowUp", 0, 3, true)).toBe(2);
  });
  it("jumps with Home and End, starts from nothing and clamps a stale index", () => {
    expect(listStep("Home", 2, 3)).toBe(0);
    expect(listStep("End", 0, 3)).toBe(2);
    expect(listStep("ArrowDown", -1, 3)).toBe(0);
    expect(listStep("ArrowUp", -1, 3)).toBe(2);
    expect(listStep("ArrowUp", 9, 3)).toBe(1);
  });
  it("ignores other keys and empty lists", () => {
    expect(listStep("ArrowLeft", 0, 3)).toBeNull();
    expect(listStep("Enter", 0, 3)).toBeNull();
    expect(listStep("ArrowDown", 0, 0)).toBeNull();
  });
});

describe("gridStep by column count", () => {
  // 7 cells in rows of 3:  0 1 2 / 3 4 5 / 6
  const step = (key: string, i: number, o: Parameters<typeof gridStep>[3] = {}) => gridStep(key, i, 7, { columns: 3, ...o });
  it("moves left and right in reading order, across the end of a row, and stops at the ends of the grid", () => {
    expect(step("ArrowRight", 0)).toBe(1);
    expect(step("ArrowRight", 2)).toBe(3);
    expect(step("ArrowLeft", 3)).toBe(2);
    expect(step("ArrowRight", 6)).toBe(6);
    expect(step("ArrowLeft", 0)).toBe(0);
  });
  it("stops at the row's edge when wrapping is off", () => {
    expect(step("ArrowRight", 2, { wrap: false })).toBe(2);
    expect(step("ArrowLeft", 3, { wrap: false })).toBe(3);
    expect(step("ArrowRight", 4, { wrap: false })).toBe(5);
  });
  it("moves up and down a column, to the last cell when the row below is shorter, and not past the top or bottom row", () => {
    expect(step("ArrowDown", 1)).toBe(4);
    expect(step("ArrowDown", 4)).toBe(6);
    expect(step("ArrowDown", 5)).toBe(6);
    expect(step("ArrowDown", 6)).toBe(6);
    expect(step("ArrowUp", 4)).toBe(1);
    expect(step("ArrowUp", 6)).toBe(3);
    expect(step("ArrowUp", 1)).toBe(1);
  });
  it("Home and End go to the row's ends, or the grid's with Ctrl or ⌘", () => {
    expect(step("Home", 4)).toBe(3);
    expect(step("End", 4)).toBe(5);
    expect(step("End", 6)).toBe(6);
    expect(step("Home", 4, { ctrl: true })).toBe(0);
    expect(step("End", 1, { ctrl: true })).toBe(6);
  });
  it("mirrors the horizontal arrows right to left", () => {
    expect(step("ArrowLeft", 0, { rtl: true })).toBe(1);
    expect(step("ArrowRight", 1, { rtl: true })).toBe(0);
    expect(step("ArrowLeft", 2, { rtl: true })).toBe(3);
    expect(step("ArrowDown", 0, { rtl: true })).toBe(3);
  });
  it("starts from no cell, clamps a stale index and treats more columns than cells as one row", () => {
    expect(step("ArrowRight", -1)).toBe(0);
    expect(step("ArrowDown", -1)).toBe(0);
    expect(step("Home", -1)).toBe(0);
    expect(step("ArrowLeft", -1)).toBe(6);
    expect(step("ArrowUp", -1)).toBe(6);
    expect(step("End", -1)).toBe(6);
    expect(step("ArrowLeft", -1, { rtl: true })).toBe(0);
    expect(step("ArrowLeft", 9)).toBe(5);
    expect(gridStep("ArrowDown", 1, 3, { columns: 8 })).toBe(1);
    expect(gridStep("End", 0, 3, { columns: 8 })).toBe(2);
  });
  it("lets every other key through and ignores an empty grid", () => {
    for (const key of ["Enter", " ", "PageDown", "Tab", "a"]) expect(step(key, 0)).toBeNull();
    expect(gridStep("ArrowDown", 0, 0, { columns: 3 })).toBeNull();
  });
});

describe("gridStep by measured geometry", () => {
  /** Cells of `w` x `h` laid out `cols` to a row with 12 px gaps, as `repeat(auto-fill, minmax(…))` does. */
  const laid = (count: number, cols: number, w = 270, h = 124): GridRect[] =>
    Array.from({ length: count }, (_, i) => ({ left: (i % cols) * (w + 12), top: Math.floor(i / cols) * (h + 12), width: w, height: h }));

  it("finds the rows of a reflowing grid from the boxes, whatever the column count", () => {
    const three = laid(8, 3);
    expect(gridStep("ArrowDown", 2, 8, { rects: three })).toBe(5);
    expect(gridStep("ArrowDown", 5, 8, { rects: three })).toBe(7);
    expect(gridStep("ArrowUp", 7, 8, { rects: three })).toBe(4);
    expect(gridStep("End", 3, 8, { rects: three })).toBe(5);
    const two = laid(8, 2);
    expect(gridStep("ArrowDown", 1, 8, { rects: two })).toBe(3);
    expect(gridStep("Home", 5, 8, { rects: two })).toBe(4);
  });
  it("keeps cells of different heights on one row while their centres share it", () => {
    const rects: GridRect[] = [
      { left: 0, top: 10, width: 100, height: 60 }, { left: 112, top: 0, width: 100, height: 90 }, { left: 224, top: 20, width: 100, height: 40 },
      { left: 0, top: 102, width: 100, height: 60 }, { left: 112, top: 102, width: 100, height: 60 },
    ];
    expect(gridStep("ArrowDown", 2, 5, { rects })).toBe(4);
    expect(gridStep("End", 0, 5, { rects })).toBe(2);
    expect(gridStep("ArrowUp", 3, 5, { rects })).toBe(0);
  });
  it("goes to the nearest cell by horizontal centre when the columns do not line up", () => {
    // Row one: a wide cell then a narrow one; row two: narrow, then wide (a wrapping flex row of chips).
    const rects: GridRect[] = [
      { left: 0, top: 0, width: 200, height: 40 }, { left: 210, top: 0, width: 60, height: 40 },
      { left: 0, top: 50, width: 40, height: 40 }, { left: 50, top: 50, width: 220, height: 40 },
    ];
    expect(gridStep("ArrowDown", 0, 4, { rects })).toBe(3); // centre 100: 60 from cell 3's centre, 80 from cell 2's (the same column)
    expect(gridStep("ArrowDown", 1, 4, { rects })).toBe(3);
    expect(gridStep("ArrowUp", 2, 4, { rects })).toBe(0);
  });
  it("reads each row by position, so a row laid out right to left (or reordered by CSS) still steps as it looks", () => {
    // Item order 0 1 2, drawn 2 1 0 from the left (direction: rtl).
    const rects: GridRect[] = [{ left: 224, top: 0, width: 100, height: 50 }, { left: 112, top: 0, width: 100, height: 50 }, { left: 0, top: 0, width: 100, height: 50 }];
    expect(gridStep("ArrowLeft", 0, 3, { rects, rtl: true })).toBe(1);
    expect(gridStep("Home", 2, 3, { rects, rtl: true })).toBe(0);
    expect(gridStep("ArrowRight", 0, 3, { rects })).toBe(0); // read left to right, item 0 is the last cell
    expect(gridStep("ArrowLeft", 0, 3, { rects })).toBe(1);
  });
  it("treats cells it cannot place as one row: missing or short geometry, or boxes with no layout", () => {
    expect(gridStep("ArrowDown", 0, 3)).toBe(0);
    expect(gridStep("ArrowRight", 0, 3)).toBe(1);
    expect(gridStep("ArrowDown", 0, 3, { rects: laid(2, 1) })).toBe(0);
    const none: GridRect[] = Array.from({ length: 3 }, () => ({ left: 0, top: 0, width: 0, height: 0 }));
    expect(gridStep("ArrowDown", 1, 3, { rects: none })).toBe(1);
    expect(gridStep("End", 0, 3, { rects: none })).toBe(2);
  });
  it("prefers a known column count to measured boxes", () => {
    expect(gridStep("ArrowDown", 0, 8, { columns: 2, rects: laid(8, 4) })).toBe(2);
  });
});
