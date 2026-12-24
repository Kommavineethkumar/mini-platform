import { describe, expect, it } from "vitest";
import { backlinks, findPage, fromMarkdown, newPage, newSnippet, pageLinks, parseBlocks, searchPages, toMarkdown, untitled, type Page } from "../src/core/notebook";

const page = (title: string, ...texts: string[]): Page => ({ ...newPage(title, 1), snippets: texts.map((t) => newSnippet("text", t)) });

describe("pages and links", () => {
  it("names a new page so that no two read alike", () => {
    expect(untitled([])).toBe("Untitled");
    expect(untitled([page("Orders"), page("untitled ")])).toBe("Untitled 2");
    expect(untitled([page("Untitled"), page("Untitled 3"), page("Untitled 2")])).toBe("Untitled 4");
    expect(untitled([page("Untitled 2")])).toBe("Untitled");
  });
  it("creates a page with one empty text snippet", () => {
    const p = newPage("Hello", 42);
    expect(p).toMatchObject({ title: "Hello", updated: 42 });
    expect(p.id).toMatch(/^p_[a-z0-9]+$/);
    expect(p.snippets).toMatchObject([{ kind: "text", source: "" }]);
  });
  it("finds distinct links in text snippets only, keeping the first spelling", () => {
    const p = page("A", "see [[Orders]] and [[ orders ]] and [[Views]]", "again [[ORDERS]]");
    p.snippets.push(newSnippet("script", "// [[Hidden]]"));
    expect(pageLinks(p)).toEqual(["Orders", "Views"]);
  });
  it("finds backlinks case-insensitively and skips the page itself", () => {
    const a = page("Alpha", "to [[beta]]");
    const b = page("Beta", "to [[Alpha]] and [[Beta]]");
    const c = page("Gamma", "nothing");
    expect(backlinks([a, b, c], "Beta").map((p) => p.title)).toEqual(["Alpha"]);
    expect(backlinks([a, b, c], "alpha").map((p) => p.title)).toEqual(["Beta"]);
  });
  it("finds a page by id or by title", () => {
    const a = page("Alpha");
    expect(findPage([a], a.id)).toBe(a);
    expect(findPage([a], "  ALPHA ")).toBe(a);
    expect(findPage([a], "nope")).toBeUndefined();
  });
});

describe("parseBlocks", () => {
  it("parses headings, paragraphs, lists, quotes and fences", () => {
    const blocks = parseBlocks("# Title\nhello **world**\nsecond line\n\n- a\n- b\n\n1. x\n2. y\n\n> quoted\n\n```js run\nlet a = 1;\n\nlet b;\n```\n#### too deep");
    expect(blocks.map((b) => b.type)).toEqual(["heading", "paragraph", "list", "list", "quote", "codeFence", "paragraph"]);
    expect(blocks[0]).toMatchObject({ level: 1, inline: [{ type: "text", text: "Title" }] });
    expect(blocks[1]).toMatchObject({ inline: [{ type: "text", text: "hello " }, { type: "bold", text: "world" }, { type: "text", text: "\nsecond line" }] });
    expect(blocks[2]).toMatchObject({ ordered: false, items: [[{ text: "a" }], [{ text: "b" }]] });
    expect(blocks[3]).toMatchObject({ ordered: true });
    expect(blocks[5]).toEqual({ type: "codeFence", lang: "js", text: "let a = 1;\n\nlet b;" });
  });
  it("parses inline code, italics and wiki links", () => {
    const [p] = parseBlocks("use `x*y` and *this* with [[Orders]]");
    expect(p).toMatchObject({ inline: [
      { type: "text", text: "use " }, { type: "code", text: "x*y" }, { type: "text", text: " and " },
      { type: "italic", text: "this" }, { type: "text", text: " with " }, { type: "wiki", title: "Orders" },
    ] });
  });
  it("only links http(s) urls and never produces html", () => {
    const [p] = parseBlocks("[ok](https://a.dev/x) [bad](javascript:alert(1)) <script>alert(1)</script>");
    const inline = (p as { inline: { type: string }[] }).inline;
    expect(inline[0]).toEqual({ type: "link", href: "https://a.dev/x", label: "ok" });
    expect(inline.filter((n) => n.type === "link")).toHaveLength(1);
    expect(JSON.stringify(inline)).toContain("<script>"); // kept as plain text for the UI to escape
  });
  it("keeps an unclosed fence to the end and does not treat '# C#' closers as syntax", () => {
    const blocks = parseBlocks("# Learn C#\n```\nstill code");
    expect(blocks[0]).toMatchObject({ inline: [{ text: "Learn C#" }] });
    expect(blocks[1]).toEqual({ type: "codeFence", lang: "", text: "still code" });
  });
});

describe("markdown round trip", () => {
  it("exports scripts and examples as moldscript fences", () => {
    const p = page("Doc", "Intro");
    p.snippets.push(newSnippet("script", "1 + 1"), newSnippet("example", "example('a', () => 1)"));
    expect(toMarkdown(p)).toBe("# Doc\n\nIntro\n\n```moldscript\n1 + 1\n```\n\n```moldscript example\nexample('a', () => 1)\n```\n");
  });
  it("round-trips title, kinds and sources", () => {
    const p = page("Doc", "Intro with [[Link]]\n\n- a list", "```js\nnot moldscript\n```\n\nafter");
    p.snippets.splice(1, 0, newSnippet("script", "const a = 1;\n\na"), newSnippet("example", "example('x', () => 1)"));
    const back = fromMarkdown(toMarkdown(p), 7);
    expect(back.title).toBe("Doc");
    expect(back.updated).toBe(7);
    expect(back.snippets.map((s) => [s.kind, s.source])).toEqual(p.snippets.map((s) => [s.kind, s.kind === "text" ? s.source.trim() : s.source]));
  });
  it("copes with markdown that has no title or no snippets", () => {
    expect(fromMarkdown("just text").title).toBe("Untitled");
    expect(fromMarkdown("just text").snippets[0].source).toBe("just text");
    expect(fromMarkdown("# Only title").snippets).toMatchObject([{ kind: "text", source: "" }]);
  });
});

describe("searchPages", () => {
  const a = page("Orders", "Late orders hurt.\nCall the customer about the delayed shipment before noon, then update the board.");
  const b = page("Notes", "Remember the ORDERS page");
  it("returns title hits before snippet hits, case-insensitively", () => {
    const hits = searchPages([b, a], "orders");
    expect(hits.map((h) => [h.page.title, h.snippetId ? "snippet" : "title"])).toEqual([["Orders", "title"], ["Notes", "snippet"], ["Orders", "snippet"]]);
  });
  it("cuts a short one-line excerpt around the match", () => {
    const hit = searchPages([a], "shipment").find((h) => h.snippetId)!;
    expect(hit.excerpt.length).toBeLessThanOrEqual(100);
    expect(hit.excerpt).toContain("shipment");
    expect(hit.excerpt).not.toContain("\n");
    expect(hit.excerpt.startsWith("…")).toBe(true);
  });
  it("finds nothing for an empty or unmatched query", () => {
    expect(searchPages([a, b], "  ")).toEqual([]);
    expect(searchPages([a, b], "zzz")).toEqual([]);
  });
});
