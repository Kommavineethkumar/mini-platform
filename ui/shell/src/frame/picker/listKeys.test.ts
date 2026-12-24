import { describe, expect, it } from "vitest";
import { PAGE_ROWS } from "./keys";
import { endPress, groupStarts, pageRows, stepGroup } from "./listKeys";

describe("groups", () => {
  it("start where the rows before them end, and an empty one has no start", () => {
    expect(groupStarts([2, 0, 3, 1])).toEqual([0, 2, 5]);
  });
  it("down goes to the next group, and from the last one to the last row", () => {
    expect([0, 1, 2, 5, 6].map((at) => stepGroup(at, [0, 2, 5], 8, true))).toEqual([2, 2, 5, 7, 7]);
  });
  it("up goes to this group's first row, then to the one before", () => {
    expect([7, 5, 3, 2, 0].map((at) => stepGroup(at, [0, 2, 5], 8, false))).toEqual([5, 2, 2, 0, 0]);
  });
});

describe("a page", () => {
  it("is what is in sight less one row", () => {
    expect(pageRows({ clientHeight: 400, scrollHeight: 1600 }, 40)).toBe(9);
    expect(pageRows({ clientHeight: 400, scrollHeight: 1600 }, 40, 4), "lines of a grid").toBe(1);
  });
  it("is never less than a row, and a fixed one where nothing is laid out", () => {
    expect(pageRows({ clientHeight: 30, scrollHeight: 900 }, 10)).toBe(1);
    expect([pageRows(null, 9), pageRows({ clientHeight: 0, scrollHeight: 0 }, 9)]).toEqual([PAGE_ROWS, PAGE_ROWS]);
  });
});

describe("Home and End", () => {
  it("move the caret while it has somewhere to go, then the selection", () => {
    expect([endPress("Home", "", 0, 0), endPress("End", "", 0, 0)]).toEqual(["row", "row"]);
    expect([endPress("Home", "tea", 3, 3), endPress("End", "tea", 1, 1)]).toEqual(["caret", "caret"]);
    expect([endPress("Home", "tea", 0, 0), endPress("End", "tea", 3, 3)]).toEqual(["row", "row"]);
    expect([endPress("Home", "tea", 0, 3), endPress("End", "tea", 0, 3)], "selected text is let go first").toEqual(["caret", "caret"]);
  });
});
