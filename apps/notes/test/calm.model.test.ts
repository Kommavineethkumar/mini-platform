// The writing mode's rules: what stays lit, what was chosen, and how far a goal is.
import { describe, expect, it } from "vitest";
import { LOOK, litSpan, lookOf, paragraphAt, progressOf, sentenceAt } from "../src/calm/model";
import { coverOf, holeOf } from "../src/calm/mirror";

const T = "# Title\n\nOne is here. Two is here! And three\ngoes on.\n- item a. more\n- item b\n\nLast.";
const lit = (at: number, of = sentenceAt) => { const s = of(T, at); return T.slice(s.from, s.to); };

describe("what stays lit", () => {
  it("is the sentence the caret is in, without the space after it", () => {
    expect(lit(T.indexOf("One"))).toBe("One is here.");
    expect(lit(T.indexOf("Two") + 3)).toBe("Two is here!");
    expect(lit(T.indexOf("goes"))).toBe("goes on.");
    expect(lit(T.length)).toBe("Last.");
  });
  it("stays the sentence before, at the end of a line, until the next has a letter", () => {
    const t = "Hello there. ";
    expect(sentenceAt(t, t.length)).toEqual({ from: 0, to: 12 });
    expect(sentenceAt("Hello there. N", 14)).toEqual({ from: 13, to: 14 });
  });
  it("is the lines written together, and a list item or heading by itself", () => {
    expect(lit(T.indexOf("Two"), paragraphAt)).toBe("One is here. Two is here! And three\ngoes on.");
    expect(lit(T.indexOf("item b"), paragraphAt)).toBe("- item b");
    expect(lit(3, paragraphAt)).toBe("# Title");
    expect(lit(8, paragraphAt)).toBe("");
  });
  it("covers all that is chosen, and nothing with the choice off", () => {
    const from = T.indexOf("is here"), to = T.indexOf("item b") + 2;
    expect(litSpan(T, from, to, "sentence")).toEqual({ from: T.indexOf("One"), to: T.indexOf("item b") + 6 });
    expect(litSpan(T, 0, 0, "off")).toBeNull();
    expect(litSpan("", 0, 0, "sentence")).toEqual({ from: 0, to: 0 });
  });
  it("is a hole in the cover: one line, several, and whole lines for words from the right", () => {
    const at = (top: number, left: number, right: number) => ({ top, bottom: top + 30, left, right, line: 30 });
    expect(holeOf(at(0, 50, 60), at(0, 90, 100), "abc", 400, 20)).toEqual(["69px 0px", "122px 0px", "122px 30px", "69px 30px", "69px 0px"]);
    expect(holeOf(at(0, 50, 60), at(60, 90, 100), "abc", 400, 20)).toHaveLength(9);
    expect(holeOf(at(0, 50, 60), at(30, 90, 100), "שלום", 400, 20)).toEqual(["0px 0px", "400px 0px", "400px 60px", "0px 60px", "0px 0px"]);
    expect(coverOf(10, 20, [["1px 1px", "1px 1px"]])).toBe("polygon(evenodd, 0 0, 10px 0, 10px 20px, 0 20px, 0 0, 1px 1px, 1px 1px, 0 0)");
  });
});

describe("choices", () => {
  it("are read as far as they can be", () => {
    for (const raw of [undefined, null, "x", 4, [], { size: "big", dim: 3, words: Number.NaN }]) expect(lookOf(raw)).toEqual(LOOK);
    expect(lookOf({ dim: "off", face: "book", size: 99, width: "wide", goal: "minutes", minutes: -4, words: 12.4 })).toEqual({ dim: "off", face: "book", size: 4, width: "wide", goal: "minutes", minutes: 1, words: 12 });
  });
});

describe("a goal", () => {
  it("counts new words, then says it is reached and goes on counting", () => {
    const look = { ...LOOK, goal: "words" as const, words: 100 };
    expect(progressOf(LOOK, 5, 5)).toBeNull();
    expect(progressOf(look, -3, 0)).toMatchObject({ share: 0, done: false, words: "0 of 100 new words" });
    expect(progressOf(look, 25, 0)).toMatchObject({ share: 0.25, done: false });
    expect(progressOf(look, 130, 0)).toEqual({ share: 1, done: true, words: "130 new words. Goal reached." });
  });
  it("counts minutes down", () => {
    const look = { ...LOOK, goal: "minutes" as const, minutes: 10 };
    expect(progressOf(look, 0, 0)?.words).toBe("10 minutes left");
    expect(progressOf(look, 0, 9.5 * 60_000)?.words).toBe("1 minute left");
    expect(progressOf(look, 0, 11 * 60_000)).toMatchObject({ share: 1, done: true, words: "11 minutes of writing. Goal reached." });
  });
});
