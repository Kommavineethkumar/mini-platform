// The canvas has one text size, one line height and one way to wrap a line; the graph engines use the same ones.
import { expect, it } from "vitest";
import * as measure from "../src/graph/measure";
import * as render from "../src/render";
import { LINE, TEXT_SIZE, wrapLines } from "../src/textLayout";

it("one TEXT_SIZE and one LINE, shared", () => {
  expect(TEXT_SIZE).toBe(16);
  expect(LINE).toBe(1.3);
  expect(render.TEXT_SIZE).toBe(TEXT_SIZE);
  expect(measure.TEXT_SIZE).toBe(TEXT_SIZE);
  expect(measure.LINE).toBe(LINE);
});

it("wrapText is wrapLines with the default estimate", () => {
  for (const [t, w] of [["one two three four", 75], ["a\n\nb", 100], ["unbreakablyLongWord x", 50], ["", 50]] as const)
    expect(measure.wrapText(t, w)).toEqual(wrapLines(t, w, measure.approxMeasure));
});

it("wrapText wraps with the measure it is given", () => {
  const wide = (s: string) => s.length * 100;
  expect(measure.wrapText("a b c", 150, wide)).toEqual(wrapLines("a b c", 150, wide));
  expect(measure.wrapText("a b c", 150, wide)).toEqual(["a", "b", "c"]);
});

it("keeps intentional blank lines without adding rows for pasted whitespace that wraps", () => {
  const mono = (s: string) => s.length;
  expect(wrapLines("SharedPlan   \n\n    Next owner", 9, mono)).toEqual(["SharedPlan", "", "    Next", "owner"]);
  expect(wrapLines("      Next owner", 9, mono)).toEqual(["Next", "owner"]);
  expect(wrapLines(" Indented", 10, mono)).toEqual([" Indented"]);
});

it("breaks a word longer than its box where the line is full, and only when it is told the box", () => {
  const mono = (s: string) => s.length;
  expect(wrapLines("a unbreakablyLong b", 6, mono)).toEqual(["a", "unbreakablyLong", "b"]);
  expect(wrapLines("a unbreakablyLong b", 6, mono, 8)).toEqual(["a", "unbrea", "kablyL", "ong b"]);
  // A word that only reaches into the margin is still whole, and a box too narrow for a few letters keeps it whole too.
  expect(wrapLines("lengthy one", 6, mono, 8)).toEqual(["lengthy", "one"]);
  expect(wrapLines("lengthy", 2, mono, 2)).toEqual(["lengthy"]);
  expect(wrapLines("abc\u{1F600}def", 4, mono, 4)).toEqual(["abc", "\u{1F600}de", "f"]);
});

it("approxMeasure still estimates in TEXT_SIZE units", () => {
  expect(measure.approxMeasure("abc")).toBeCloseTo(0.54 * 3 * 16, 5);
});
