import { describe, expect, it } from "vitest";
import { changeName, changesOf, type Choices, chosenCount, chosenText, nextOpen, piecesOf, type Side } from "../src/choose";
import { compare } from "../src/compare";

const between = (a: string, b: string) => piecesOf(compare(a, b).parts);
const all = (p: ReturnType<typeof between>, side: Side): Choices => new Map(changesOf(p).map((c) => [c.key, side]));

describe("choosing what to keep", () => {
  const before = "The meeting is on Monday at ten.\nBring the old plan.", after = "The meeting is on Tuesday at ten sharp.\nBring the plan.";
  it("makes a change of the words that went and those that came in their place", () => {
    const p = between(before, after);
    expect(changesOf(p).map(changeName)).toEqual(["“Monday” became “Tuesday”", "“sharp” added", "“old” taken away"]);
    const [day, , old] = changesOf(p);
    expect(chosenText(p, new Map([[day?.key ?? "", "before"], [old?.key ?? "", "before"]]))).toBe("The meeting is on Monday at ten sharp.\nBring the old plan.");
  });
  it("gives either text back letter for letter, whatever they are", () => {
    const words = ["one", "two ", " three", "\n", "four.", "five\n\n", " ", "六七"];
    for (let i = 0; i < 200; i++) {
      const make = (k: number) => Array.from({ length: 14 }, (_, j) => words[(i * k + j * j * k + j) % words.length]).join(i % 2 ? " " : "");
      const a = make(3 + (i % 5)), b = make(1 + (i % 7)), p = between(a, b);
      expect(chosenText(p, all(p, "before"))).toBe(a);
      expect(chosenText(p, all(p, "after"))).toBe(b);
      expect(chosenText(p, new Map())).toBe(b);
    }
  });
  it("tells two like changes apart, and knows a change again when the text is changed elsewhere", () => {
    const p = between("- tea\n- tea\n- tea", "- milk\n- milk\n- milk"), keys = changesOf(p).map((c) => c.key);
    expect(new Set(keys).size).toBe(keys.length); expect(keys.length).toBe(3);
    const first = changesOf(between("a red car in the long street", "a blue car in the long street"))[0]?.key;
    expect(changesOf(between("a red car in the long street", "a blue car in the short street"))[0]?.key).toBe(first);
  });
  it("leads to the next open change, round the end, and stays when all are chosen", () => {
    const p = between("a b c d e", "a X c Y e"), c = changesOf(p), one = new Map<string, Side>([[c[1]?.key ?? "", "after"]]);
    expect([chosenCount(c, one), nextOpen(c, one, 1), nextOpen(c, all(p, "after"), 1)]).toEqual([1, 0, 1]);
  });
  it("names a change that has no letters", () => {
    expect(changesOf(between("a\nb", "a b")).map(changeName)).toEqual(["a new line became a space"]);
    expect(changeName({ key: "", was: "", now: "\n" })).toBe("a new line added");
  });
});
