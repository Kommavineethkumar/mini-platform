// "Outline of a long note" (labs): which lines are headings, how they nest, the to-dos under each, and where a place is.
import { describe, expect, it } from "vitest";
import { doneWords, headingAt, headingAtHeight, headingsOf, plainTitle, readingHeight, sameHeading } from "../src/outline/headings";

const seen = (text: string) => headingsOf(text).map((h) => `${"  ".repeat(h.depth)}${h.title}${h.total ? ` ${h.done}/${h.total}` : ""}`);

describe("the headings of a note", () => {
  it("nest by level, with the note's own title at the edge beside its sections", () => {
    expect(seen("# Plan\n\n## One\n### Detail\n## Two\n")).toEqual(["Plan", "One", "  Detail", "Two"]);
    expect(seen("Plan\n\n# One\n## Detail\n# Two\n")).toEqual(["One", "  Detail", "Two"]);
    expect(seen("# One\n## Detail\n# Two\n")).toEqual(["One", "  Detail", "Two"]);
    // A skipped level is one step, not two.
    expect(seen("## One\n#### Deep\n## Two")).toEqual(["One", "  Deep", "Two"]);
  });
  it("are the lines the preview draws as headings", () => {
    expect(seen("#tag\n##No space\n    ## Indented too far\n## Yes ##\n   ## Yes too\n## \n> ## Quoted")).toEqual(["Yes", "Yes too"]);
  });
  it("never come from a code block, a longer fence or one left open", () => {
    expect(seen("## A\n```sh\n# not this\n```\n## B\n````\n```\n# nor this\n````\n## C\n~~~\n# nor that")).toEqual(["A", "B", "C"]);
  });
  it("count the to-dos under them, those of the sections inside them too", () => {
    expect(seen("# Plan\n- [ ] first\n## One\n- [x] a\n  - [ ] b\n### Detail\n1. [X] c\n```\n- [ ] code\n```\n## Two\ntext")).toEqual(["Plan 2/4", "One 2/3", "  Detail 1/1", "Two"]);
    expect(doneWords({ done: 1, total: 3 })).toBe("1 of 3 done");
  });
  it("say where they start, with Windows line ends too", () => {
    const text = "Top\r\n## One\r\nwords\r\n## Two\r\n";
    expect(headingsOf(text).map((h) => [h.line, text.slice(h.at, h.at + 6), h.title])).toEqual([[1, "## One", "One"], [3, "## Two", "Two"]]);
    expect(headingsOf("")).toEqual([]);
  });
  it("read as plain words", () => {
    expect(plainTitle("**Costs** for [the hall](https://example.com) and [[Maps|the maps]], `v2` *soon*")).toBe("Costs for the hall and the maps, v2 soon");
    expect(plainTitle("2 * 3 * 4")).toBe("2 * 3 * 4");
  });
});

describe("where the person is", () => {
  const text = "intro\n## One\na\n## Two\nb\n## One\nc";
  const list = headingsOf(text);
  it("is the last heading at or before the caret, or at or above a height", () => {
    expect(headingAt(list, 0)).toBe(-1);
    expect(headingAt(list, 6)).toBe(0);
    expect(headingAt(list, text.indexOf("b"))).toBe(1);
    expect(headingAt(list, text.length)).toBe(2);
    expect(headingAtHeight([10, 200, Number.NaN, 400], 399)).toBe(1);
    expect(headingAtHeight([10, 200], 5)).toBe(-1);
  });
  it("is read near the top at the start, and down at the end when the text runs out", () => {
    expect(readingHeight(0, 600, 3_000)).toBe(48);
    expect(readingHeight(900, 600, 3_000)).toBe(1_100);
    expect(readingHeight(2_400, 600, 3_000)).toBe(3_000);
    expect(readingHeight(0, 600, 640)).toBe(48);
    expect(readingHeight(40, 600, 640)).toBe(640);
    expect(readingHeight(0, 600, 500)).toBe(48);
  });
  it("a row drawn from an older text still finds its heading", () => {
    const third = list[2];
    if (!third) throw new Error("no heading");
    const now = headingsOf(`## Zero\n${text}`);
    expect(sameHeading(now, third, 2)?.line).toBe(6);
    expect(sameHeading(headingsOf("## A\n## B"), third, 2)?.title).toBe("B");
    expect(sameHeading([], third, 2)).toBeUndefined();
  });
});
