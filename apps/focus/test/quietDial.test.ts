import { describe, expect, it } from "vitest";
import { dialWords, momentOf, parseFace, quietTitle, spokenLeft, stepped } from "../src/quietDial";

it("reads anything it does not know as the full clock", () => {
  expect(["minutes", "ring", "full", "seconds", null, 3, {}].map(parseFace)).toEqual(["minutes", "ring", "full", "full", "full", "full", "full"]);
});

it("steps up, never past a minute's edge, and reaches 0 only at the end", () => {
  expect([1500, 1499, 1486, 1485, 61, 60, 1, 0, -4].map(stepped)).toEqual([1500, 1500, 1500, 1485, 75, 60, 15, 0, 0]);
  for (let s = 0; s <= 3600; s++) expect(Math.ceil(stepped(s) / 60)).toBe(Math.ceil(s / 60));
});

it("knows the last minute, a pause and the end", () => {
  expect([momentOf(61, false), momentOf(60, false), momentOf(0, false), momentOf(30, true)]).toEqual(["running", "last", "up", "paused"]);
});

describe("words", () => {
  it("shows minutes, or nothing but what matters", () => {
    expect(dialWords("minutes", 700, false)).toEqual({ number: "12", words: "min left" });
    expect(dialWords("minutes", 700, true)).toEqual({ number: "12", words: "Paused" });
    expect(dialWords("minutes", 45, false)).toEqual({ number: "1", words: "Last minute" });
    expect(dialWords("minutes", 0, false)).toEqual({ number: "", words: "Time is up" });
    expect(dialWords("ring", 700, false)).toEqual({ number: "", words: "" });
    expect(dialWords("ring", 700, true)).toEqual({ number: "", words: "Paused" });
    expect(dialWords("ring", 45, false)).toEqual({ number: "", words: "Last minute" });
  });
  it("always tells a screen reader the minutes", () => {
    expect([spokenLeft(700, false), spokenLeft(700, true), spokenLeft(20, false), spokenLeft(0, false)]).toEqual(["12 min left", "Paused, 12 min left", "Last minute", "Time is up"]);
  });
  it("never puts seconds in the window title, and no number for the ring", () => {
    expect(quietTitle("Write", "minutes", 700, false)).toBe("12 min · Write");
    expect(quietTitle("Write", "minutes", 700, true)).toBe("12 min · Write · Paused");
    expect(quietTitle("Write", "ring", 700, false)).toBe("Write");
    expect(quietTitle("Write", "ring", 700, true)).toBe("Write · Paused");
    expect(quietTitle("Write", "ring", 45, false)).toBe("Last minute · Write");
    expect(quietTitle("Write", "ring", 0, false)).toBe("Time is up · Write");
  });
});
