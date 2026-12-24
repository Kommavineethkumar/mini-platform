// The line a provider cuts around the words of a search (keptMatch.ts), and that Notes' boundary takes it.
import { describe, expect, it } from "vitest";
import { keptAround, keptHasAll, keptMatchIn, keptQueryWords, parseKeptItem } from "../src/kept";

const LONG = `${"The harbour sleeps in winter. ".repeat(20)}A limestone wall keeps the tide out. ${"Boats lie still. ".repeat(20)}`;
describe("the line around the words", () => {
  it("holds them, on one line, within its size, with … where there is more", () => {
    const line = keptAround(LONG, ["limestone", "tide"], 120);
    expect(line).toContain("A limestone wall keeps the tide out.");
    expect(line.length).toBeLessThanOrEqual(120);
    expect([line.startsWith("…"), line.endsWith("…"), line.includes("\n")]).toEqual([true, true, false]);
  });
  it("goes to the place with the most of them, not the first word it meets", () => {
    expect(keptAround(`wall ${"x ".repeat(200)} a limestone wall ${"y ".repeat(200)}`, ["limestone", "wall"], 60)).toContain("a limestone wall");
  });
  it("is the whole of a short text, and nothing where they are not", () => {
    expect(keptAround("a  short\nline", ["line"], 60)).toBe("a short line");
    expect(keptAround(LONG, ["granite"], 60)).toBe("");
    expect(keptAround("", ["a"], 60)).toBe("");
  });
  it("is safe with one endless word and letters that grow in lower case", () => {
    expect(keptAround("z".repeat(5000), ["zz"], 100).length).toBeLessThanOrEqual(100);
    expect(keptAround(`${"İ".repeat(300)} wall`, ["wall"], 50)).toContain("wall");
  });
});
describe("a row's match", () => {
  it("is absent when the row shows the words, else the text that has what it lacks, with its label", () => {
    expect(keptMatchIn("A limestone wall", ["wall"], [{ text: LONG }])).toBeUndefined();
    expect(keptMatchIn("A wall", ["wall", "mira"], [{ text: "a wall" }, { text: "Ask Mira", label: "Your note" }])).toBe("Your note: Ask Mira");
    expect(keptMatchIn("A wall", ["granite"], [{ text: "a wall" }])).toBeUndefined();
  });
  it("comes through Notes' boundary as one line of at most 300 characters", () => {
    const item = { id: "a", source: "s", title: "t", open: { view: "main" } };
    expect(parseKeptItem({ ...item, match: "one\ntwo" })?.match).toBe("one two");
    expect(parseKeptItem({ ...item, match: "x".repeat(900) })?.match).toHaveLength(300);
    expect(parseKeptItem({ ...item, match: 4 })).toEqual(item);
  });
  it("reads a query as at most 8 different words", () => {
    expect(keptQueryWords("  Tide TIDE wall ")).toEqual(["tide", "wall"]);
    expect(keptQueryWords("a b c d e f g h i j")).toHaveLength(8);
    expect(keptQueryWords(["a"])).toEqual([]);
    expect(keptHasAll("The Tide", ["tide", "the"])).toBe(true);
  });
});
