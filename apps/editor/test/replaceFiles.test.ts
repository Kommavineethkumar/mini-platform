// Replace in every file (Labs): the pure half, against the search's own rules.
import { describe, expect, it } from "vitest";
import { applyEdits, changing, doLabel, endLine, MAX_MATCHES, type Outcome, planFiles, swapOf } from "../src/replace/model";
import { groupResults } from "../src/search";

const plan = (files: Record<string, string>, q: string, opts = {}) => {
  const list = Object.entries(files).map(([path, text]) => ({ path, text }));
  return planFiles(groupResults(list, q, opts).groups, new Map(Object.entries(files)), q, opts);
};
const replaced = (text: string, q: string, next: string, opts = {}) => { const f = plan({ "a.txt": text }, q, opts).files[0]; return f ? applyEdits(text, f.matches, next) : text; };

describe("replacing in a text", () => {
  it("replaces every match and keeps each line's own ending", () => {
    expect(replaced("a stall\r\nStall and stall\nno\rstall", "stall", "booth")).toBe("a booth\r\nbooth and booth\nno\rbooth");
  });
  it("follows match case", () => { expect(replaced("Stall stall", "stall", "booth", { caseSensitive: true })).toBe("Stall booth"); });
  it("takes both as plain text, never as a pattern", () => { expect(replaced("a.b axb $1", "a.b", "$& $1")).toBe("$& $1 axb $1"); });
  it("takes out the spaces that were looked for with it", () => { expect(replaced("let a = 1; outlet", "let ", "")).toBe("a = 1; outlet"); expect(replaced("a  b", "a ", "c ")).toBe("c  b"); });
  it("removes with an empty replacement", () => { expect(replaced("aa--bb", "--", "")).toBe("aabb"); });
  it("keeps a byte order mark and characters outside the basic plane", () => { expect(replaced("\uFEFF😀 stall 😀stall", "stall", "é")).toBe("\uFEFF😀 é 😀é"); });
  it("does not replace twice inside one letter that lower case makes longer", () => { expect(replaced("İİİ", "\u0307i", "x")).toBe("x İ".replace(" ", "")); });
  it("does not find the new words again", () => { expect(replaced("color color", "color", "color color")).toBe("color color color color"); });
});

describe("the plan", () => {
  it("has a match for each place, with the line around it, and leaves out files that match by name only", () => {
    const p = plan({ "stall.txt": "nothing", "b.txt": "  one stall, two stall" }, "stall");
    expect(p.files.map((f) => f.path)).toEqual(["b.txt"]);
    expect(p.files[0]?.matches.map((m) => [m.line, m.pre, m.old, m.post])).toEqual([[1, "one ", "stall", ", two stall"], [1, "one stall, two ", "stall", ""]]);
  });
  it("stops at its limit and says so; a file with more lines than are listed is cut too", () => {
    const many = plan({ "a.txt": "ab ".repeat(MAX_MATCHES + 5) }, "ab");
    expect([many.total, many.cut]).toEqual([MAX_MATCHES, true]);
    expect(plan({ "a.txt": "ab\n".repeat(60) }, "ab")).toMatchObject({ total: 50, cut: true });
  });
  it("drops what already reads so", () => { expect(changing(plan({ "a.txt": "Stall stall", "b.txt": "stall" }, "stall").files, "stall").map((f) => [f.path, f.matches.length])).toEqual([["a.txt", 1]]); });
});

it("swapOf gives the smallest stretch", () => { expect(swapOf("a stall b", "a small b")).toEqual({ from: 3, to: 4, insert: "m" }); expect(swapOf("x", "x")).toBeNull(); expect(swapOf("aa", "a")).toEqual({ from: 1, to: 2, insert: "" }); });

describe("the words", () => {
  const o = (name: string, state: Outcome["state"], n = 1): Outcome => ({ path: name, name, n, state });
  it("the button says what it does", () => {
    expect([doLabel(14, 5, "x"), doLabel(1, 1, "x"), doLabel(2, 1, ""), doLabel(0, 0, "x")]).toEqual(["Replace 14 in 5 files", "Replace 1 in 1 file", "Remove 2 in 1 file", "Replace"]);
  });
  it("the end names what was left out", () => {
    expect(endLine([o("a", "done", 3), o("b", "unsaved", 2), o("c", "changed"), o("d", "untouched")], { stopped: true }))
      .toBe("Stopped. Replaced 5 in 2 files. b had unsaved edits, so it is changed in its tab and not saved. c changed in the meantime, so it was left as it is. 1 file was not touched.");
    expect(endLine([o("a", "changed"), o("b", "changed"), o("c", "changed")])).toBe("Nothing was changed. a, b and 1 more changed in the meantime, so they were left as they are.");
    expect(endLine([o("a", "done")], { undo: true })).toBe("Put back 1 file.");
  });
});
