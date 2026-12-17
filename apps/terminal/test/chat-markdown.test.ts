// The chat view's Markdown reader: text in, plain blocks out. Pure, so no DOM here.
import { expect, it } from "vitest";
import { isSafeUrl, MD_MAX_CHARS, type MdBlock, type MdInline, parseInline, parseMarkdown } from "../src/chatMarkdown";

const text = (t: string): MdInline => ({ type: "text", text: t });
/** The plain words of inline nodes, marks dropped. */
const plain = (nodes: MdInline[]): string => nodes.map((n) => (n.type === "text" || n.type === "code" ? n.text : n.type === "br" ? "\n" : plain(n.children))).join("");
const only = <T extends MdBlock["type"]>(src: string, type: T): Extract<MdBlock, { type: T }> => {
  const out = parseMarkdown(src);
  expect(out).toHaveLength(1);
  expect(out[0]?.type).toBe(type);
  return out[0] as Extract<MdBlock, { type: T }>;
};

it("splits paragraphs on blank lines and keeps single newlines as line breaks", () => {
  expect(parseMarkdown("one\ntwo\n\nthree")).toEqual([
    { type: "paragraph", children: [text("one"), { type: "br" }, text("two")] },
    { type: "paragraph", children: [text("three")] },
  ]);
  expect(parseMarkdown("")).toEqual([]);
  expect(parseMarkdown("\n\n  \n")).toEqual([]);
});

it("reads heading levels one to four and leaves deeper ones as text", () => {
  const out = parseMarkdown("# A\n## B\n### C\n#### D ##\n##### E\n#nospace");
  expect(out.slice(0, 4)).toEqual([
    { type: "heading", level: 1, children: [text("A")] },
    { type: "heading", level: 2, children: [text("B")] },
    { type: "heading", level: 3, children: [text("C")] },
    { type: "heading", level: 4, children: [text("D")] },
  ]);
  expect(out[4]).toEqual({ type: "paragraph", children: [text("##### E"), { type: "br" }, text("#nospace")] });
});

it("reads a fenced code block with its language and does not parse inside it", () => {
  expect(parseMarkdown("before\n```ts\nconst a = **1**;\n\n# not a heading\n```\nafter")).toEqual([
    { type: "paragraph", children: [text("before")] },
    { type: "code", lang: "ts", text: "const a = **1**;\n\n# not a heading" },
    { type: "paragraph", children: [text("after")] },
  ]);
  expect(only("```\nplain\n```", "code")).toEqual({ type: "code", lang: "", text: "plain" });
});

it("runs an unclosed fence to the end", () => {
  expect(only("```sh\nnpm test\n- still code", "code")).toEqual({ type: "code", lang: "sh", text: "npm test\n- still code" });
});

it("reads unordered lists with any of the three marks and one nested level", () => {
  const list = only("- one\n  - inner a\n  - inner b\n      - deeper joins\n- two\n* three", "list");
  expect(list.ordered).toBe(false);
  expect(list.items.map((it) => plain(it.children))).toEqual(["one", "two", "three"]);
  const sub = list.items[0]?.blocks[0];
  expect(sub?.type).toBe("list");
  expect(sub?.type === "list" && sub.items.map((it) => plain(it.children))).toEqual(["inner a", "inner b", "deeper joins"]);
  expect(only("+ a\n+ b", "list").items).toHaveLength(2);
});

it("keeps an ordered list's start number and both mark styles", () => {
  const list = only("3. three\n4. four\n\n5. five", "list");
  expect(list).toMatchObject({ ordered: true, start: 3 });
  expect(list.items.map((it) => plain(it.children))).toEqual(["three", "four", "five"]);
  expect(only("7) seven", "list")).toMatchObject({ ordered: true, start: 7 });
  const mixed = only("1. step\n   - detail", "list");
  expect(mixed.items[0]?.blocks[0]).toMatchObject({ type: "list", ordered: false });
});

it("keeps a fenced block and a wrapped line inside their list item", () => {
  const list = only("1. Run this:\n   ```sh\n   npm i\n   ```\n2. Then\n   carry on", "list");
  expect(list.items[0]?.blocks).toEqual([{ type: "code", lang: "sh", text: "npm i" }]);
  expect(plain(list.items[1]?.children ?? [])).toBe("Then\ncarry on");
});

it("reads blockquotes and rules", () => {
  expect(parseMarkdown("> quoted **text**\n> more\n\n---\n***\nend")).toEqual([
    { type: "quote", blocks: [{ type: "paragraph", children: [text("quoted "), { type: "bold", children: [text("text")] }, { type: "br" }, text("more")] }] },
    { type: "rule" },
    { type: "rule" },
    { type: "paragraph", children: [text("end")] },
  ]);
});

it("reads a pipe table with alignment and evens out ragged rows", () => {
  const t = only("| Name | Size | Note |\n|:--|--:|:-:|\n| a | 1 | `x|y` |\n| b |\nc | 3 | z | extra", "table");
  expect(t.align).toEqual(["left", "right", "center"]);
  expect(t.head.map(plain)).toEqual(["Name", "Size", "Note"]);
  expect(t.rows.map((r) => r.map(plain))).toEqual([["a", "1", "`x"], ["b", "", ""], ["c", "3", "z"]]);
  // A pipe with no separator line under it is only a paragraph.
  expect(parseMarkdown("a | b\nc | d")[0]?.type).toBe("paragraph");
});

it("never parses inside inline code", () => {
  expect(parseInline("run `a **b** [c](http://x) <i>` now")).toEqual([text("run "), { type: "code", text: "a **b** [c](http://x) <i>" }, text(" now")]);
  expect(parseInline("``a ` b``")).toEqual([{ type: "code", text: "a ` b" }]);
  expect(parseInline("lone ` tick")).toEqual([text("lone ` tick")]);
});

it("reads bold, italic and strike, nested too", () => {
  expect(parseInline("**b** *i* _u_ ~~s~~")).toEqual([
    { type: "bold", children: [text("b")] }, text(" "),
    { type: "italic", children: [text("i")] }, text(" "),
    { type: "italic", children: [text("u")] }, text(" "),
    { type: "strike", children: [text("s")] },
  ]);
  expect(parseInline("**bold with *italic* inside**")).toEqual([{ type: "bold", children: [text("bold with "), { type: "italic", children: [text("italic")] }, text(" inside")] }]);
  expect(parseInline("***both***")).toEqual([{ type: "bold", children: [{ type: "italic", children: [text("both")] }] }]);
});

it("leaves marks that are not emphasis alone", () => {
  expect(parseInline("snake_case_name and 2 * 3 * 4")).toEqual([text("snake_case_name and 2 * 3 * 4")]);
  expect(parseInline("**open only and ~one~ tilde")).toEqual([text("**open only and ~one~ tilde")]);
  expect(parseInline("\\*not italic\\*")).toEqual([text("*not italic*")]);
});

it("links only http, https and mailto; anything else is plain text", () => {
  expect(parseInline("see [the **docs**](https://example.com/a_(b)) ok")).toEqual([
    text("see "),
    { type: "link", href: "https://example.com/a_(b)", children: [text("the "), { type: "bold", children: [text("docs")] }] },
    text(" ok"),
  ]);
  expect(parseInline("[mail](mailto:a@b.co)")[0]).toMatchObject({ type: "link", href: "mailto:a@b.co" });
  expect(parseInline('[t](http://x.co "title")')[0]).toMatchObject({ type: "link", href: "http://x.co" });
  expect(parseInline("[click](javascript:alert(1))")).toEqual([text("click (javascript:alert(1))")]);
  expect(parseInline("[x](data:text/html,hi) [y](/local) [z](JaVaScRiPt:1)")).toEqual([text("x (data:text/html,hi) y (/local) z (JaVaScRiPt:1)")]);
  expect(parseInline("bare https://example.com and [not a link] (x)")).toEqual([text("bare https://example.com and [not a link] (x)")]);
  expect(isSafeUrl("https://ok.example")).toBe(true);
  expect(isSafeUrl("https://a\u0000b")).toBe(false);
  expect(isSafeUrl(" javascript:1")).toBe(false);
});

it("keeps raw HTML as the text it is", () => {
  expect(parseMarkdown("<script>alert(1)</script>")).toEqual([{ type: "paragraph", children: [text("<script>alert(1)</script>")] }]);
});

it("never throws on odd input", () => {
  const odd = ["*", "**", "***", "_", "`", "```", "[", "[](", "[]()", "[a](", "](", "|", "|-|", "|\n|-|", "- ", "-", "1.", ">", ">>>>>>>> deep", "#", "\\", "~~", "\r\n\r", "\u0000", "\ud83d", "- a\n\n\n", "  - x\n- y", "| a |\n|---|---|"];
  for (const s of odd) expect(() => parseMarkdown(s), JSON.stringify(s)).not.toThrow();
  for (const v of [undefined, null, 42, {}]) expect(parseMarkdown(v as unknown as string)).toEqual([]);
  expect(parseMarkdown(`${"> ".repeat(50)}deep`)).toHaveLength(1);
});

it("stays quick on long and hostile input, and reads no more than the cap", () => {
  const n = 100_000;
  const hostile = ["*".repeat(n), "*a ".repeat(n / 2), "[".repeat(n), "[a](".repeat(n / 4), "`".repeat(n), "` `` ".repeat(n / 5), "_a".repeat(n / 2), "~~a".repeat(n / 3), "**a*b".repeat(n / 6), "|".repeat(n), "- a\n".repeat(n / 4), "> ".repeat(n / 2), `${"a|".repeat(1000)}\n${"-|".repeat(1000)}\n`.repeat(20)];
  const t0 = performance.now();
  for (const s of hostile) parseMarkdown(s);
  expect(performance.now() - t0).toBeLessThan(5000);
  const long = parseMarkdown("x".repeat(MD_MAX_CHARS + 500));
  expect(plain((long[0] as { children: MdInline[] }).children)).toHaveLength(MD_MAX_CHARS);
});
