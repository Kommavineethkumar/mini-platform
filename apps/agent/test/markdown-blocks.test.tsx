// @vitest-environment happy-dom
// A streaming reply is parsed block by block: the text is cut at blank lines outside code fences and lists, and a finished block is
// memoised on its source, so a token only re-parses the block still growing (ui/markdown.tsx `splitBlocks`, `Block`).
import { render } from "preact";
import { act } from "preact/test-utils";
import { describe, expect, it } from "vitest";
import { Markdown, splitBlocks } from "../src/ui/markdown";

describe("splitBlocks", () => {
  it("cuts paragraphs, headings and tables at blank lines", () => {
    expect(splitBlocks("# Title\n\nOne\ntwo\n\n| a | b |\n|---|---|\n| 1 | 2 |")).toEqual(["# Title", "One\ntwo", "| a | b |\n|---|---|\n| 1 | 2 |"]);
  });
  it("keeps a code fence whole across its blank lines, open or closed", () => {
    expect(splitBlocks("```ts\na\n\nb\n```\n\nafter")).toEqual(["```ts\na\n\nb\n```", "after"]);
    expect(splitBlocks("before\n\n```ts\na\n\nb")).toEqual(["before", "```ts\na\n\nb"]);
  });
  it("does not treat an indented ``` as a fence, so later blocks still split", () => {
    expect(splitBlocks("para\n  ```\n\nnext\n\nlast")).toEqual(["para\n  ```", "next", "last"]);
  });
  it("keeps a list together when blank lines sit between its items or before an indented line", () => {
    expect(splitBlocks("1. a\n\n2. b\n\n   more of b\n\nend")).toEqual(["1. a\n\n2. b\n\n   more of b", "end"]);
  });
  it("drops blank pieces and reads CRLF", () => {
    expect(splitBlocks("\n\na\r\n\r\n\r\nb\n\n")).toEqual(["a", "b"]);
    expect(splitBlocks("")).toEqual([]);
  });
});

describe("Markdown", () => {
  const host = () => { const el = document.createElement("div"); document.body.append(el); return el; };

  it("numbers a loose list once and keeps a fence with blank lines in one block", () => {
    const el = host();
    act(() => render(<Markdown text={"1. a\n\n2. b\n\n```\nx\n\ny\n```"} />, el));
    expect(el.querySelectorAll("ol")).toHaveLength(1);
    expect(el.querySelectorAll("li")).toHaveLength(2);
    expect(el.querySelectorAll("pre")).toHaveLength(1);
  });

  it("leaves a finished block's nodes alone as the next one streams in", () => {
    const el = host();
    act(() => render(<Markdown text={"First.\n\nSec"} caret />, el));
    const first = el.querySelector("p");
    expect(first).not.toBeNull();
    act(() => render(<Markdown text={"First.\n\nSecond one."} caret />, el));
    expect(el.querySelector("p")).toBe(first);
    expect(el.querySelectorAll("p")).toHaveLength(2);
    expect(el.textContent).toContain("Second one.");
    expect(el.querySelectorAll(".caret")).toHaveLength(1);
  });

  it("keeps one ordered list when an incomplete marker finishes streaming after a blank line", () => {
    const el = host();
    act(() => render(<Markdown text={"1. Read the brief\n\n2."} caret />, el));
    expect(el.querySelectorAll("ol li")).toHaveLength(1);

    act(() => render(<Markdown text={"1. Read the brief\n\n2. Share feedback"} caret />, el));
    expect(el.querySelectorAll("ol")).toHaveLength(1);
    expect(Array.from(el.querySelectorAll("ol li"), (item) => item.textContent)).toEqual(["Read the brief", "Share feedback"]);
  });

  it("does not carry a paragraph boundary into another reply with a list continuation", () => {
    const previous = host();
    const next = host();
    act(() => render(<Markdown text={"1. Review the timeline\n\nA separate note"} />, previous));
    expect(previous.querySelector("p")?.textContent).toBe("A separate note");

    act(() => render(<Markdown text={"1. Review the timeline\n\n2. Confirm the dates\r\n\r\nNext steps"} />, next));
    expect(next.querySelectorAll("ol")).toHaveLength(1);
    expect(Array.from(next.querySelectorAll("ol li"), (item) => item.textContent)).toEqual(["Review the timeline", "Confirm the dates"]);
    expect(next.querySelector("p")?.textContent).toBe("Next steps");
  });

  it("shows only the caret before any text arrives", () => {
    const el = host();
    act(() => render(<Markdown text="" caret />, el));
    expect(el.querySelectorAll("p.md-p .caret")).toHaveLength(1);
  });
});
