// Settle merge conflicts: which lines are a conflict, what each choice leaves, and what the sides are called.
import { Text } from "@codemirror/state";
import { describe, expect, it } from "vitest";
import { findConflicts, type Keep, plainName, settled, sideWords, stepTo } from "../src/conflicts/find";
import { worked } from "./cpu";

const doc = (...lines: string[]) => Text.of(lines);
const PAIR = ["<<<<<<< HEAD", "ours", "=======", "theirs", ">>>>>>> feature-x"];
const keep = (lines: string[], how: Keep, n = 0) => {
  const text = doc(...lines), c = findConflicts(text)[n];
  if (!c) throw new Error("no conflict");
  const s = settled(c, how, (a, b) => text.sliceString(a, b), text.length);
  return text.replace(s.from, s.to, Text.of(s.insert.split("\n"))).toJSON();
};

describe("what is a conflict", () => {
  it("is a full set of markers in order, each at the start of its line", () => {
    const [c] = findConflicts(doc("a", ...PAIR, "b"));
    expect(c).toMatchObject({ from: 2, ours: "HEAD", theirs: "feature-x" });
    expect(findConflicts(doc(...PAIR, "x", ...PAIR))).toHaveLength(2);
    expect(findConflicts(doc("<<<<<<<", "=======", ">>>>>>>"))).toMatchObject([{ ours: "", theirs: "" }]);
  });
  it("takes nothing else for one", () => {
    for (const lines of [
      ["Title", "=======", "text"], ["<<<<<<< HEAD", "a test fixture"], ["=======", "x", ">>>>>>> b"], [">>>>>>> b", "=======", "<<<<<<< a"], ["<<<<<<< a", ">>>>>>> b", "======="],
      PAIR.map((l) => ` ${l}`), PAIR.map((l) => `${l[0]}${l}`), PAIR.map((l) => l.slice(1)), ["<<<<<<<HEAD", "=======", ">>>>>>> b"], ["<<<<<<< a", "======= x", ">>>>>>> b"],
    ]) expect(findConflicts(doc(...lines)), lines.join("|")).toEqual([]);
  });
  it("starts again at a second first marker, so a lone one before a conflict does no harm", () => {
    expect(findConflicts(doc("<<<<<<< fixture", "x", ...PAIR))).toMatchObject([{ ours: "HEAD" }]);
  });
  it("offers no choice where it can't tell which line parts the sides", () => {
    expect(findConflicts(doc("<<<<<<< HEAD", "Title", "=======", "=======", "b", ">>>>>>> x"))[0]?.unsure).toBe(true);
  });
  it("stays quick in a very long file", () => {
    const text = Text.of(Array.from({ length: 300_000 }, (_, i) => `const line${i} = ${i};`).concat(PAIR)), t = worked();
    expect(findConflicts(text)).toHaveLength(1);
    expect(worked() - t).toBeLessThan(1000);
  });
});

describe("what a choice leaves", () => {
  it("one side, or both in order", () => {
    const all = ["a", ...PAIR, "b"];
    expect(keep(all, "ours")).toEqual(["a", "ours", "b"]);
    expect(keep(all, "theirs")).toEqual(["a", "theirs", "b"]);
    expect(keep(all, "both")).toEqual(["a", "ours", "theirs", "b"]);
  });
  it("never what both started from", () => {
    const all = ["<<<<<<< HEAD", "ours", "||||||| 1a2b3c4", "old", "=======", "theirs", ">>>>>>> x", ""];
    expect(findConflicts(doc(...all))[0]?.base).toBeDefined();
    expect(keep(all, "ours")).toEqual(["ours", ""]);
    expect(keep(all, "both")).toEqual(["ours", "theirs", ""]);
  });
  it("a side with nothing in it leaves nothing, not an empty line", () => {
    expect(keep(["a", "<<<<<<< HEAD", "=======", "theirs", ">>>>>>> x", "b"], "ours")).toEqual(["a", "b"]);
    expect(keep(["a", "<<<<<<< HEAD", "=======", "theirs", ">>>>>>> x"], "ours")).toEqual(["a"]);
    expect(keep(["a", ...PAIR], "both")).toEqual(["a", "ours", "theirs"]);
    expect(keep(["<<<<<<< HEAD", "=======", "x", ">>>>>>> x"], "ours")).toEqual([""]);
  });
});

it("names the sides as a person would", () => {
  expect(sideWords("ours", "HEAD", "main")).toBe("On this side (main)");
  expect(sideWords("ours", "HEAD", null)).toBe("On this side");
  expect(sideWords("theirs", "feature-x", "main")).toBe("Coming in (feature-x)");
  expect([sideWords("ours", "", null), sideWords("theirs", "", null)]).toEqual(["Current", "Incoming"]);
  expect([sideWords("ours", "Updated upstream", null), sideWords("theirs", "Stashed changes", null)]).toEqual(["On this side", "Coming in (what you set aside)"]);
  expect(plainName("1a2b3c4 (Shorter names)", null)).toBe("Shorter names");
  expect(plainName("1a2b3c4... Shorter names", null)).toBe("Shorter names");
  expect(plainName("0123456789abcdef0123456789abcdef01234567", null)).toBe("commit 0123456");
  expect(plainName("HEAD:src/old.ts", "main")).toBe("main");
  expect(plainName("feature/x:src/new.ts", null)).toBe("feature/x");
});

it("steps to the next one and the one before, round the ends", () => {
  const list = findConflicts(doc(...PAIR, "x", ...PAIR, "x", ...PAIR)), at = (i: number) => (list[i]?.from ?? 0) + 14;
  expect([stepTo(list, 0, 1), stepTo(list, at(0), 1), stepTo(list, at(2), 1)]).toEqual([1, 1, 0]);
  expect([stepTo(list, at(1), -1), stepTo(list, at(0), -1)]).toEqual([0, 2]);
});
