// Files for each branch (Labs): what is kept, the words, and the command for Terminal.
import { expect, it } from "vitest";
import { type Offer, offerWords, switchCommand } from "../src/branchfiles/model";
import { type BranchSet, MAX_BRANCHES, readSets, setsTogether } from "../src/branchfiles/sets";

const set = (name: string, at: number, ...paths: string[]): BranchSet => ({ name, at, files: paths.map((path) => ({ path })) });

it("keeps the newest branches, of each the newer set, and nothing that is not sound", () => {
  const many = Array.from({ length: 30 }, (_, i) => set(`b${i}`, i + 1, "a"));
  expect(setsTogether(many, []).map((s) => s.name)).toEqual(Array.from({ length: MAX_BRANCHES }, (_, i) => `b${29 - i}`));
  expect(setsTogether([set("x", 5, "new")], [set("x", 3, "old"), set("y", 9)])).toEqual([set("y", 9), set("x", 5, "new")]);
  expect(readSets([{ name: "x", at: 1, front: "zz", files: [{ path: "a", line: 3, column: 0, hash: "h", text: "words" }, { path: "draft:1" }, 7] }, { name: "", at: 1, files: [] }, "junk"])).toEqual([{ name: "x", at: 1, files: [{ path: "a", line: 3, column: 1, hash: "h" }] }]);
  expect(readSets("junk")).toEqual([]);
});

it("quotes an odd name, and refuses one no quoting makes safe", () => {
  expect(switchCommand("feature/x-1", false)).toBe("git switch feature/x-1");
  expect(switchCommand("a$(x)", false)).toBe("git switch 'a$(x)'");
  for (const name of ["-f", "it's", "a\u202eb", "a\nb", ""]) expect(switchCommand(name, false), name).toBeUndefined();
  expect(switchCommand("a&b", true)).toBeUndefined();
  expect(switchCommand("a%PATH%", true)).toBeUndefined();
});

it("says it in counts that read right", () => {
  const o: Offer = { dir: "", branch: "main", from: "x", reopen: [{ path: "a" }, { path: "b" }, { path: "c" }], keep: [], missing: 2, closed: 1 };
  expect(offerWords(o, { unsaved: 2, others: 4 })).toEqual({ ask: "You're on main now. Reopen the 3 files you had here?", more: ["2 more are not on this branch now.", "1 open file is not on this branch, so it was closed.", "The 4 other open files close until you are back on x.", "2 files with unsaved changes stay open."] });
  expect(offerWords({ ...o, reopen: [], missing: 0 }, { unsaved: 0, others: 0 })).toEqual({ ask: "You're on main now.", more: ["1 open file is not on this branch, so it was closed."] });
});
