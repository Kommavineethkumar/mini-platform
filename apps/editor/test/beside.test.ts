// Write beside the preview (Labs, `labsBeside`): the rules that need no view.
import { expect, it } from "vitest";
import { heightOfLine, heldPart, lineAtHeight, placeInSource, readKept, readingPoint, scrollFor, spotsOf, tickLine, wordAt } from "../src/beside/model";
import { type Block, parseMarkdown, renderMarkdown } from "../src/markdown";

const flat = (bs: Block[]): [string, number, number][] => bs.flatMap((b) => [
  [b.t, b.line ?? 0, b.end ?? 0] as [string, number, number],
  ...(b.t === "quote" ? flat(b.children) : b.t === "list" ? b.items.flatMap((i) => [["item", i.line ?? 0, i.end ?? 0] as [string, number, number], ...flat(i.children)]) : []),
]);

it("notes the source lines of every block, inside lists and quotes too, only when asked", () => {
  const src = ["# Plan", "", "First", "second", "", "- one", "- [ ] two", "", "  more of two", "  - under", "> said", "> - in a quote", "", "```ts", "a", "```", "| a | b |", "|---|---|", "| 1 | 2 |", "Title", "---"].join("\n");
  expect(flat(parseMarkdown(src, true))).toEqual([
    ["heading", 1, 1], ["para", 3, 4],
    ["list", 6, 10], ["item", 6, 6], ["para", 6, 6], ["item", 7, 10], ["para", 7, 7], ["para", 9, 9], ["list", 10, 10], ["item", 10, 10], ["para", 10, 10],
    ["quote", 11, 12], ["para", 11, 11], ["list", 12, 12], ["item", 12, 12], ["para", 12, 12],
    ["code", 14, 16], ["table", 17, 19], ["heading", 20, 21],
  ]);
  expect(JSON.stringify(parseMarkdown(src))).not.toContain('"line"');
  expect(JSON.stringify(renderMarkdown(src))).not.toContain("data-line");
  expect(flat(parseMarkdown("```\nnever closed", true))).toEqual([["code", 1, 2]]);
});

it("reads lines as heights and back, with a list's own end left to what it holds", () => {
  const spots = spotsOf([{ line: 1, end: 1, top: 20, bottom: 50 }, { line: 3, end: 6, top: 60, bottom: 200 }, { line: 3, end: 3, top: 60, bottom: 80 }, { line: 4, end: 6, top: 90, bottom: 200 }], 8, 260);
  for (let i = 1; i < spots.length; i++) expect((spots[i]?.y ?? 0) >= (spots[i - 1]?.y ?? 0) && (spots[i]?.line ?? 0) >= (spots[i - 1]?.line ?? 0)).toBe(true);
  expect(heightOfLine(spots, 4)).toBe(90);
  expect(heightOfLine(spots, 5.5)).toBeCloseTo(145);
  expect(lineAtHeight(spots, 145)).toBeCloseTo(5.5);
  expect(heightOfLine(spots, 9)).toBe(260);
  expect(heightOfLine([], 3)).toBe(0);
});

it("brings both sides to their top and their end together", () => {
  const text = { view: 100, all: 1000 }, page = { view: 100, all: 3000 };
  for (const [top, want] of [[0, 0], [900, 2900]] as const) {
    const at = readingPoint({ top, ...text });
    expect(scrollFor(at.y * 3, at.part, page)).toBe(want);
  }
  expect(scrollFor(5000, 0, page)).toBe(2900);
  expect(readingPoint({ top: 0, view: 100, all: 80 })).toEqual({ y: 0, part: 0 });
});

it("ticks a task's own box and nothing else", () => {
  expect(tickLine("- [ ] call the printer", true)).toBe("- [x] call the printer");
  expect(tickLine("  > 1. [X] done [ ] not this", false)).toBe("  > 1. [ ] done [ ] not this");
  expect(tickLine("- [x] already", true)).toBeNull();
  expect(tickLine("a line with [ ] in it", true)).toBeNull();
  expect(tickLine("- [ ](https://example.com)", true)).toBeNull();
});

it("finds a pressed word in the source by counting it", () => {
  const said = "the van and the driver", at = wordAt(said, said.lastIndexOf("the") + 1);
  expect(at).toEqual({ word: "the", before: 1, into: 1 });
  const src = "- [ ] **the van** and *the* driver";
  expect(placeInSource(src, at)).toBe(src.lastIndexOf("the") + 1);
  expect(wordAt("a, b", 2)).toBeNull();
  expect(placeInSource("## Heading", null)).toBe(3);
  expect(placeInSource("- [x] task", null)).toBe(6);
});

it("keeps both sides wide enough and reads back only what it kept", () => {
  expect(heldPart(0, 1000)).toBeCloseTo(0.3);
  expect(heldPart(1, 1000)).toBeCloseTo(0.7);
  expect(heldPart(0.6, 1000)).toBe(0.6);
  expect(heldPart(0.1, 500)).toBe(0.5);
  expect(readKept({ on: true, part: 0.4 })).toEqual({ on: true, part: 0.4 });
  expect(readKept({ on: "yes", part: 7 })).toEqual({ on: false, part: 0.5 });
  expect(readKept(undefined)).toEqual({ on: false, part: 0.5 });
});
