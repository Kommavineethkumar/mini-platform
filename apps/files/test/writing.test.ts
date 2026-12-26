import { describe, expect, it } from "vitest";
import { headingsOf, lineOf, parsePage } from "../src/previews/markdown";
import { listEnter } from "../src/write/list";
import { lineAt, lineOfOffset, offsetOfLine, yOf } from "../src/write/place";

/** The text after Enter with the cursor at `|`, with the cursor in it. */
const enter = (typed: string): string | null => {
  const at = typed.indexOf("|"), text = typed.replace("|", ""), next = listEnter(text, at);
  return next && `${text.slice(0, next.from)}${next.insert}|${text.slice(at)}`;
};

describe("Enter in a list", () => {
  it("goes on with the same mark, the next number or a box that is not ticked", () => {
    expect(enter("- milk|")).toBe("- milk\n- |");
    expect(enter("a\n  * milk|\nb")).toBe("a\n  * milk\n  * |\nb");
    expect(enter("9. nine|")).toBe("9. nine\n10. |");
    expect(enter("1) one|")).toBe("1) one\n2) |");
    expect(enter("- [x] milk|")).toBe("- [x] milk\n- [ ] |");
    expect(enter("- milk and| bread")).toBe("- milk and\n- | bread");
    expect(enter("- |milk")).toBe("- \n- |milk");
  });
  it("ends the list on a line with nothing in it", () => {
    expect(enter("- milk\n- |")).toBe("- milk\n|");
    expect(enter("- [ ] a\n- [ ] |\nb")).toBe("- [ ] a\n|\nb");
  });
  it("leaves an empty line after a list on a page, so that the next words are not the last item's", () => {
    expect(listEnter("- milk\n- ", 9, true)).toEqual({ from: 7, insert: "\n" });
    expect(listEnter("- ", 2, true)).toEqual({ from: 0, insert: "" });
  });
  it("is an ordinary new line anywhere else", () => {
    for (const text of ["milk|", "|- milk", "-| milk", "-milk|", "1.5 litres|", "---|", ""]) expect(enter(text || "|")).toBeNull();
  });
});

it("knows the line of the file each part of a page begins on", () => {
  const { blocks } = parsePage("# Trip\n\nWords that\ngo on\n\n<!-- a note -->\n- one\n  - in one\n- [ ] two\n\n```\ncode\n```\n\n| a | b |\n| - | - |\n| 1 | 2 |\n\n> said\n> again\n");
  expect(blocks.map((b) => [b.t, lineOf(b)])).toEqual([["heading", 0], ["para", 2], ["list", 6], ["code", 10], ["table", 14], ["quote", 18]]);
  const list = blocks[2], quote = blocks[5];
  expect(list.t === "list" && list.items.map(lineOf)).toEqual([6, 8]);
  expect(list.t === "list" && list.items[0].children.map(lineOf)).toEqual([6, 7]);
  expect(quote.t === "quote" && quote.children.map(lineOf)).toEqual([18]);
});

it("reads the headings of a text being written, and not the lines of code in it", () => {
  expect(headingsOf("# Trip *to* Goa\n\n```sh\n# not one\n```\n#tag\n## Day 1 ##\n#\n").map((h) => [h.text, h.level, h.line])).toEqual([["Trip to Goa", 1, 0], ["Day 1", 2, 6]]);
});

describe("a place in a file", () => {
  it("is found between two marks in proportion, and back again", () => {
    const marks = [{ line: 0, y: 10 }, { line: 4, y: 110 }, { line: 5, y: 130 }];
    expect([0, 10, 60, 110, 999].map((y) => lineAt(marks, y))).toEqual([0, 0, 2, 4, 5]);
    expect([0, 2, 4, 9].map((line) => yOf(marks, line))).toEqual([10, 60, 110, 130]);
    expect([lineAt([], 5), yOf([], 5)]).toEqual([undefined, undefined]);
  });
  it("is a line of the text", () => {
    const text = "a\nbb\n\nc";
    expect([0, 1, 2, 3, 9].map((line) => offsetOfLine(text, line))).toEqual([0, 2, 5, 6, 7]);
    expect([0, 1, 2, 5, 7].map((at) => lineOfOffset(text, at))).toEqual([0, 0, 1, 2, 3]);
  });
});
