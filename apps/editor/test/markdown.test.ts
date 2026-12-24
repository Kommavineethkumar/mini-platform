import { describe, expect, it, vi } from "vitest";
import type { ComponentChildren, VNode } from "preact";
import { parseInline, parseMarkdown, renderMarkdown, safeHref } from "../src/markdown";
import { isMarkdownPath } from "../src/paths";

/** The vnode tree as markup, text escaped, with only the attributes the tests care about. */
function html(node: ComponentChildren): string {
  if (node === null || node === undefined || typeof node === "boolean") return "";
  if (typeof node === "string" || typeof node === "number") return String(node).replace(/&/g, "&amp;").replace(/</g, "&lt;");
  if (Array.isArray(node)) return node.map(html).join("");
  const v = node as VNode<{ children?: ComponentChildren; href?: string; checked?: boolean; start?: number }>;
  const attrs = (v.props.href ? ` href="${v.props.href}"` : "") + (v.props.checked ? " checked" : "") + (v.props.start ? ` start="${v.props.start}"` : "");
  const inner = html(v.props.children);
  return inner || v.type === "p" ? `<${String(v.type)}${attrs}>${inner}</${String(v.type)}>` : `<${String(v.type)}${attrs}>`;
}
const md = (src: string) => html(renderMarkdown(src));

describe("renderMarkdown", () => {
  it("renders headings and inline emphasis as vnodes", () => {
    expect(md("# Hi *there*")).toBe("<h1>Hi <em>there</em></h1>");
    expect(md("### Three ###")).toBe("<h3>Three</h3>");
    expect(md("Title\n=====\n\nSub\n---")).toBe("<h1>Title</h1><h2>Sub</h2>");
    expect(md("#not a heading")).toBe("<p>#not a heading</p>");
    expect(md("a **b** `c*d` ~~e~~ ***f***")).toBe("<p>a <strong>b</strong> <code>c*d</code> <del>e</del> <strong><em>f</em></strong></p>");
    expect(md("snake_case_name and 2 * 3 * 4")).toBe("<p>snake_case_name and 2 * 3 * 4</p>");
  });

  it("joins the lines of a paragraph and separates paragraphs", () => {
    expect(md("one\ntwo\n\nthree")).toBe("<p>one\ntwo</p><p>three</p>");
    expect(md("written in\n2019. Then more")).toBe("<p>written in\n2019. Then more</p>");
  });

  it("keeps fenced code exactly as written", () => {
    expect(md("```ts\nconst a = `<b>`; // *not* emphasis\n\n  indented\n```\nafter")).toBe("<pre><code>const a = `&lt;b>`; // *not* emphasis\n\n  indented</code></pre><p>after</p>");
    expect(parseMarkdown("~~~\nopen")).toEqual([{ t: "code", lang: "", text: "open" }]);
    expect(parseMarkdown("```js\nx\n```")[0]).toEqual({ t: "code", lang: "js", text: "x" });
  });

  it("renders lists, nested lists and task items", () => {
    expect(md("- [x] done\n- [ ] todo\n  1. sub")).toBe("<ul><li><input checked>done</li><li><input>todo<ol><li>sub</li></ol></li></ul>");
    expect(md("3. c\n4. d")).toBe('<ol start="3"><li>c</li><li>d</li></ol>');
    expect(md("* a\n\n* b\n\npara")).toBe("<ul><li>a</li><li>b</li></ul><p>para</p>");
    expect(md("- a\n1. b")).toBe("<ul><li>a</li></ul><ol><li>b</li></ol>");
  });

  it("renders quotes, rules and tables", () => {
    expect(md("> q\n> *r*\n\n---")).toBe("<blockquote><p>q\n<em>r</em></p></blockquote><hr>");
    expect(md("| a | b |\n|---|:-:|\n| 1 | `2` |\n| only |")).toBe("<table><thead><tr><th>a</th><th>b</th></tr></thead><tbody><tr><td>1</td><td><code>2</code></td></tr><tr><td>only</td><td></td></tr></tbody></table>".replace("<td></td>", "<td>"));
  });

  it("shows raw HTML as text, never as markup", () => {
    const [p] = renderMarkdown("<script>alert(1)</script> <img src=x onerror=alert(1)>");
    expect(p!.type).toBe("p");
    expect(p!.props.children).toEqual(["<script>alert(1)</script> <img src=x onerror=alert(1)>"]);
    expect(JSON.stringify(renderMarkdown("<b onclick=x>hi</b>\n\n[x](javascript:alert(1))"))).not.toContain("dangerouslySetInnerHTML");
  });

  it("names a picture by its words, or by its file when it has none", () => {
    expect(md("![](img/logo.png) ![Plan](https://e.com/p.png)")).toBe('<p><span>logo.png</span> <a href="https://e.com/p.png">Plan</a></p>');
  });

  it("keeps the side each table column is set to", () => {
    const [table] = parseMarkdown("| a | b | c | d |\n|---|:-:|--:|:--|\n| 1 | 2 | 3 | 4 |");
    expect(table).toMatchObject({ t: "table", align: [undefined, "center", "right", "left"] });
    expect(parseMarkdown("| a |\n|---|\n| 1 |")[0]).not.toHaveProperty("align");
  });

  it("links only http, https and mailto addresses", () => {
    expect(md("[x](https://e.com/a_(b)) [y](javascript:alert(1)) [z](../rel.md) ![alt](data:image/png;base64,AAAA)")).toBe('<p><a href="https://e.com/a_(b)">x</a> y z <span>alt</span></p>');
    expect(md("see https://example.com/a. Or <http://b.test>")).toBe('<p>see <a href="https://example.com/a">https://example.com/a</a>. Or <a href="http://b.test">http://b.test</a></p>');
    expect(safeHref(" mailto:a@b.co ")).toBe("mailto:a@b.co");
    expect(safeHref("JavaScript:alert(1)")).toBeNull();
    expect(safeHref("file:///etc/passwd")).toBeNull();
  });

  it.each([
    ["See (https://example.com/wiki/Function_(math)).", '<p>See (<a href="https://example.com/wiki/Function_(math)">https://example.com/wiki/Function_(math)</a>).</p>'],
    ["Try http://[::1].", '<p>Try <a href="http://[::1]">http://[::1]</a>.</p>'],
  ])("keeps paired URL delimiters while leaving prose punctuation outside: %s", (text, expected) => {
    expect(md(text)).toBe(expected);
  });

  it("hands a clicked link to onLink instead of following it", () => {
    const onLink = vi.fn(), preventDefault = vi.fn();
    const [p] = renderMarkdown("[x](https://e.com)", { onLink });
    const a = (p!.props.children as VNode<{ onClick(e: unknown): void; rel: string }>[])[0]!;
    a.props.onClick({ preventDefault });
    expect(preventDefault).toHaveBeenCalled();
    expect(onLink).toHaveBeenCalledWith("https://e.com");
    expect(a.props.rel).toBe("noopener noreferrer");
  });
});

describe("parseInline", () => {
  it("leaves unmatched markers and escaped characters as text", () => {
    expect(parseInline("a * b ` c ** d")).toEqual(["a * b ` c ** d"]);
    expect(parseInline("\\*not\\* \\`code\\`")).toEqual(["*not* `code`"]);
    expect(parseInline("``a ` b``")).toEqual([{ t: "code", text: "a ` b" }]);
  });
});

describe("isMarkdownPath", () => {
  it("recognises Markdown files by extension", () => {
    expect(isMarkdownPath("README.md")).toBe(true);
    expect(isMarkdownPath("docs/a.MARKDOWN")).toBe(true);
    expect(isMarkdownPath("src/md.ts")).toBe(false);
  });
});
