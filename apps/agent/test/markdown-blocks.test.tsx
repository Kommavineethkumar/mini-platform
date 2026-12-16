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

describe("Markdown table cells", () => {
  const html = (text: string) => {
    const el = document.createElement("div");
    document.body.append(el);
    act(() => render(<Markdown text={text} />, el));
    return el;
  };
  const tbl = (cellText: string) => `| h |\n|---|\n| ${cellText} |`;

  it("leaves a cell without a break as it was", () => {
    const el = html(tbl("- n/a"));
    expect(el.querySelector("td")?.textContent).toBe("- n/a");
    expect(el.querySelector("td ul, td br")).toBeNull();
  });
  it("shows a break as two lines", () => {
    const td = html(tbl("a<br>b")).querySelector("td") as HTMLElement;
    expect(td.querySelectorAll("br")).toHaveLength(1);
    expect(td.textContent).toBe("ab");
  });
  it("reads <BR/> and <br /> as breaks too", () => {
    expect(html(tbl("a<BR/>b<br />c")).querySelectorAll("td br")).toHaveLength(2);
  });
  it("turns marker lines into a list once a break is present", () => {
    const td = html(tbl("- x<br>- y")).querySelector("td") as HTMLElement;
    expect(td.querySelectorAll("ul.md-cell-list > li")).toHaveLength(2);
    expect(td.querySelector("br")).toBeNull();
  });
  it("shows text, list and text for a cell that mixes them", () => {
    const td = html(tbl("Intro<br>- x<br>- y<br>after")).querySelector("td") as HTMLElement;
    expect(td.firstChild?.textContent).toBe("Intro");
    expect(td.querySelectorAll("li")).toHaveLength(2);
    expect(td.lastChild?.textContent).toBe("after");
    expect(td.querySelector("br")).toBeNull();
  });
  it("numbers a list from its first number", () => {
    const ol = html(tbl("3) a<br>4) b")).querySelector("td ol") as HTMLOListElement;
    expect(ol.getAttribute("start")).toBe("3");
    expect(ol.querySelectorAll("li")).toHaveLength(2);
  });
  it("keeps a break written inside backticks as code", () => {
    const td = html(tbl("`a<br>b`")).querySelector("td") as HTMLElement;
    expect(td.querySelector("code")?.textContent).toBe("a<br>b");
    expect(td.querySelector("br")).toBeNull();
  });
  it("never parses other HTML", () => {
    const td = html(tbl("<script>x</script><b>y</b><br class=x>")).querySelector("td") as HTMLElement;
    expect(td.querySelector("script, b")).toBeNull();
    expect(td.textContent).toContain("<b>y</b>");
  });
  it("lets a header cell hold a break", () => {
    expect(html("| a<br>b |\n|---|\n| 1 |").querySelectorAll("th br")).toHaveLength(1);
  });
});

describe("Copy table button", () => {
  it("sits beside each table, outside the scrolling part, labelled Copy table", () => {
    const el = document.createElement("div");
    document.body.append(el);
    act(() => render(<Markdown text={"| a |\n|---|\n| 1 |\n\n| b |\n|---|\n| 2 |"} />, el));
    const boxes = el.querySelectorAll(".md-table-box");
    expect(boxes).toHaveLength(2);
    const btn = boxes[0].querySelector("button.md-table-copy") as HTMLButtonElement;
    expect(btn.getAttribute("aria-label")).toBe("Copy table");
    expect(boxes[0].querySelector(".md-table-wrap")?.contains(btn)).toBe(false);
  });
  it("copies the table as tab-separated text", async () => {
    const writes: string[] = [];
    Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText: async (t: string) => void writes.push(t) } });
    const el = document.createElement("div");
    document.body.append(el);
    act(() => render(<Markdown text={"| Item | Qty |\n|---|---|\n| Apple | 3 |\n| =x | a<br>b |"} />, el));
    await act(async () => { (el.querySelector("button.md-table-copy") as HTMLButtonElement).click(); });
    expect(writes).toEqual(["Item\tQty\nApple\t3\n'=x\t\"a\nb\""]);
  });
});
