// The rows a long settings list shows: six, and any further down that must stay in sight; what a search keeps, and how it is counted.
import { expect, it } from "vitest";
import { countLine, foldRows, matchWords, narrow } from "./longListModel";

const rows = Array.from({ length: 9 }, (_, i) => i);

it("folds after six, keeps the list's own order, and leaves a short list whole", () => {
  expect(foldRows(rows)).toEqual([0, 1, 2, 3, 4, 5]);
  expect(foldRows(rows, (r) => r === 8)).toEqual([0, 1, 2, 3, 4, 5, 8]);
  expect(foldRows(rows.slice(0, 6))).toHaveLength(6);
});

it("matches every word typed, in any order, and everything when nothing is typed", () => {
  expect(matchWords("Mini planning ~/projects/mini", "projects PLAN")).toBe(true);
  expect(matchWords("Mini planning", "mini notes")).toBe(false);
  expect(matchWords("Mini planning", "  ")).toBe(true);
  expect(narrow(rows, (r) => r > 2, (r) => r % 2 === 0)).toEqual([4, 6, 8]);
});

it("says how many match", () => {
  expect(countLine(3, 24, ["app", "apps"])).toBe("3 of 24 apps match");
  expect(countLine(1, 24, ["app", "apps"])).toBe("1 of 24 apps matches");
  expect(countLine(0, 24, ["app", "apps"])).toBe("");
});
