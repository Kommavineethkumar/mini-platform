import { expect, it } from "vitest";
import { foldersTo, treeRows, treeStep, type Branch } from "../src/tree/rows";

const dir = (path: string, extra: Partial<Branch> = {}): Branch => ({ path, kind: "dir", ...extra });
const file = (path: string, extra: Partial<Branch> = {}): Branch => ({ path, kind: "file", ...extra });
const top = [dir("A"), dir("B"), dir("tokens", { blocked: true }), file("z.md")];
const read = new Map([["A", [file("A/2.md"), dir("A/In"), file("A/1.md"), file("A/.x", { hidden: true }), file("A/.env", { hidden: true, blocked: true })]], ["A/In", [file("A/In/deep.md")]]]);
const byPath = (rows: Branch[]) => [...rows].sort((a, b) => (a.path < b.path ? -1 : 1));

it("puts an open folder's rows under it, each folder in its own order, with hidden items left out and blocked ones kept", () => {
  const { rows, places } = treeRows(top, new Set(["A", "A/In", "B"]), read, byPath);
  expect(rows.map((r) => r.path)).toEqual(["A", "A/.env", "A/1.md", "A/2.md", "A/In", "A/In/deep.md", "B", "tokens", "z.md"]);
  expect(places.get("A/In/deep.md")).toEqual({ depth: 2, at: 1, of: 1 });
  expect(places.get("A/In")).toEqual({ depth: 1, at: 4, of: 4, open: true });
  // Open but not read yet: no rows under it. Blocked: nothing to open.
  expect(places.get("B")).toEqual({ depth: 0, at: 2, of: 4, open: true });
  expect(places.get("tokens")).toEqual({ depth: 0, at: 3, of: 4 });
  expect(treeRows(top, new Set(["A/In"]), read, byPath).rows).toEqual(top);
});

it("finds the folders between the top and a file", () => {
  expect(foldersTo("", "A/In/deep.md")).toEqual(["A", "A/In"]);
  expect(foldersTo("A", "A/In/deep.md")).toEqual(["A/In"]);
  expect(foldersTo("A", "A/1.md")).toEqual([]);
  expect(foldersTo("A", "Ab/In/x.md")).toEqual([]);
  expect(foldersTo("", "z.md")).toEqual([]);
});

it("opens, steps in, closes and steps out with the arrow keys", () => {
  const { rows, places } = treeRows(top, new Set(["A", "B"]), read, byPath);
  const step = (key: string, at: string | null) => treeStep(key, rows, places, at);
  expect(step("ArrowRight", "A/In")).toEqual({ open: "A/In" });
  expect(step("ArrowRight", "A")).toEqual({ go: "A/.env" });
  expect(step("ArrowRight", "B")).toEqual({ stay: true });
  expect(step("ArrowRight", "z.md")).toEqual({ stay: true });
  expect(step("ArrowLeft", "A/1.md")).toEqual({ go: "A" });
  expect(step("ArrowLeft", "A")).toEqual({ close: "A" });
  expect(step("ArrowLeft", "z.md")).toEqual({ stay: true });
  expect(step("ArrowLeft", null)).toEqual({ stay: true });
  expect(step("Home", "z.md")).toEqual({ go: "A" });
  expect(step("End", "A")).toEqual({ go: "z.md" });
  expect(step("ArrowDown", "A")).toBeUndefined();
});
