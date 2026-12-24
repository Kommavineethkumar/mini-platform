// @vitest-environment happy-dom
// A streaming reply is parsed block by block: the text is cut at blank lines outside code fences and lists, and a finished block is
// memoised on its source, so a token only re-parses the block still growing (ui/markdown.tsx `splitBlocks`, `Block`).
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, describe, expect, it } from "vitest";
import { answerIcons } from "../src/ui/answerIcons";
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

describe("Markdown lists", () => {
  const show = (text: string) => { const el = document.createElement("div"); document.body.append(el); act(() => render(<Markdown text={text} />, el)); return el; };

  it("shows code and text under a numbered item inside that item, and keeps one list", () => {
    const el = show("1. Install:\n\n   ```bash\n   npm i\n     deep\n   ```\n\n2. Start:\n   ```\n   run\n   ```\n   It is ready.\n3. Done");
    expect(el.querySelectorAll("ol")).toHaveLength(1);
    const items = [...el.querySelectorAll("ol > li")];
    expect(items).toHaveLength(3);
    expect(items.map((li) => li.querySelector("pre")?.textContent)).toEqual(["npm i\n  deep", "run", undefined]);
    expect(items[1]?.querySelector("p")?.textContent).toBe("It is ready.");
    expect(el.textContent).not.toContain("```");
  });
  it("starts a new list when numbers follow bullets, and carries on the numbers after bullets", () => {
    const el = show("- a\n- b\n\n1. one\n- x\n2. two");
    expect([...el.querySelectorAll("ul, ol")].map((l) => `${l.localName}${l.getAttribute("start") ?? ""}:${l.children.length}`)).toEqual(["ul:2", "ol:1", "ul:1", "ol2:1"]);
  });
  it("nests by indent and joins a wrapped line to its item", () => {
    const el = show("- a\n  more\n  - b\n    - c\n- [x] d\n  - e");
    expect(el.querySelectorAll("ul ul ul")).toHaveLength(1);
    expect(el.querySelector("li")?.firstChild?.textContent).toBe("a more");
    expect(el.querySelector(".md-task .md-task-body ul li")?.textContent).toBe("e");
  });
  it("reads a tilde fence, and a longer fence that holds a shorter one", () => {
    expect(show("~~~py\nx\n~~~").querySelector("pre")?.textContent).toBe("x");
    expect(show("````md\n```\ny\n```\n````\n\nafter").querySelector("pre")?.textContent).toBe("```\ny\n```");
  });
});

describe("Markdown words", () => {
  const show = (text: string) => { const el = document.createElement("div"); document.body.append(el); act(() => render(<Markdown text={text} />, el)); return el.querySelector("p") as HTMLElement; };

  it("leaves sums and escaped marks alone", () => {
    for (const [text, seen] of [["2 * 3 * 4", "2 * 3 * 4"], ["2*3*4", "2*3*4"], ["5 \\* 3 and a\\_b", "5 * 3 and a_b"], ["snake_case_name", "snake_case_name"]]) {
      const p = show(text!);
      expect(p.querySelector("em")).toBeNull();
      expect(p.textContent).toBe(seen);
    }
  });
  it("reads bold with italic or code inside it, and both at once", () => {
    expect(show("**Use `a` for *local* times.**").innerHTML).toBe('<strong>Use <code class="md-code">a</code> for <em>local</em> times.</strong>');
    expect(show("***both***").innerHTML).toBe("<strong><em>both</em></strong>");
    expect(show("__bold__ and _it_").innerHTML).toBe("<strong>bold</strong> and <em>it</em>");
  });
  it("keeps brackets in an address, reads a title, and names a picture without loading it", () => {
    const at = (text: string) => { const p = show(text); return [p.textContent, p.querySelector("a")?.getAttribute("href"), p.querySelectorAll("img").length]; };
    expect(at("[Tide](https://e.org/Tide_(water)).")).toEqual(["Tide.", "https://e.org/Tide_(water)", 0]);
    expect(at('[t](https://e.org "A title")')).toEqual(["t", "https://e.org", 0]);
    expect(at("![Map](https://e.org/m.png)")).toEqual(["Map", "https://e.org/m.png", 0]);
    expect(at("(see https://e.org/Tide_(water))")[1]).toBe("https://e.org/Tide_(water)");
    expect(at("[https://e.org/a](https://e.org/a)")).toEqual(["e.org/a", "https://e.org/a", 0]);
    expect(show("[`x`](https://e.org)").querySelector("a > code")?.textContent).toBe("x");
  });
  it("breaks a line at <br>", () => { expect(show("a<br>b").innerHTML).toBe("a<br>b"); });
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

describe("Markdown links", () => {
  const PNG = "data:image/png;base64,AAAA";
  const host = () => { const el = document.createElement("div"); document.body.append(el); return el; };
  const show = (text: string) => { const el = host(); act(() => render(<Markdown text={text} />, el)); return el; };
  /** Teach the store an icon the way a reply would: through its own call, with no timers involved. */
  const know = async (urls: string[]) => {
    answerIcons.setSource({ invoke: async (_a, input) => ({ status: "ok", output: { icons: Object.fromEntries((input as { urls: string[] }).urls.map((u) => [u, PNG])) } }) }, "browser.icons.v1");
    for (const u of urls) answerIcons.want(u);
    await new Promise((r) => setTimeout(r, 400));
  };
  afterEach(() => { answerIcons.setSource(undefined, undefined); document.body.innerHTML = ""; });

  it("a labelled link keeps its text, href, target and rel, and its tooltip holds the address", () => {
    const a = show("See [the docs](https://example.com/docs?x=1).").querySelector("a.answer-link") as HTMLAnchorElement;
    expect(a.textContent).toBe("the docs");
    expect(a.getAttribute("href")).toBe("https://example.com/docs?x=1");
    expect(a.getAttribute("target")).toBe("_blank");
    expect(a.getAttribute("rel")).toBe("noopener noreferrer");
    expect(a.getAttribute("title")).toBe("the docs\nhttps://example.com/docs?x=1");
    expect(a.querySelector("img")).toBeNull();
  });

  it("shows the cached icon before the link text and no icon when none is cached", async () => {
    await know(["https://example.com/a"]);
    const el = show("[known](https://example.com/a) and [unknown](https://nowhere.test/b)");
    const [known, unknown] = [...el.querySelectorAll("a.answer-link")];
    const img = known?.querySelector("img.answer-link-icon") as HTMLImageElement;
    expect(img.getAttribute("src")).toBe(PNG);
    expect(known?.firstElementChild).toBe(img);
    expect(known?.textContent).toBe("known");
    expect(unknown?.querySelector("img")).toBeNull();
    expect(unknown?.innerHTML).toBe("unknown");
  });

  it("shortens a bare address to its host and path and keeps the full address in the tooltip", () => {
    const a = show("Go to https://www.example.com/a/b?x=1 now").querySelector("a.answer-link") as HTMLAnchorElement;
    expect(a.textContent).toBe("example.com/a/b");
    expect(a.getAttribute("href")).toBe("https://www.example.com/a/b?x=1");
    expect(a.getAttribute("title")).toBe("https://www.example.com/a/b?x=1");
  });

  it("a mailto link and an unsafe link are unchanged", () => {
    const el = show("[mail me](mailto:a@example.com) [bad](javascript:alert(1))");
    const mail = el.querySelector("a") as HTMLAnchorElement;
    expect(mail.classList.contains("answer-link")).toBe(false);
    expect(mail.getAttribute("href")).toBe("mailto:a@example.com");
    expect(mail.getAttribute("title")).toBeNull();
    expect(mail.querySelector("img")).toBeNull();
    expect(el.querySelectorAll("a")).toHaveLength(1);
    expect(el.textContent).toContain("bad");
  });

  it("the icon is decorative (empty alt) so the link's accessible name is unchanged", async () => {
    await know(["https://example.com/a"]);
    const a = show("[known](https://example.com/a)").querySelector("a.answer-link") as HTMLAnchorElement;
    const img = a.querySelector("img") as HTMLImageElement;
    expect(img.getAttribute("alt")).toBe("");
    expect(img.getAttribute("width")).toBe("14");
    expect(img.getAttribute("height")).toBe("14");
    expect(a.textContent).toBe("known");
  });
});
