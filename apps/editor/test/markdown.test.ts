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
    expect(p.type).toBe("p");
    expect(p.props.children).toEqual(["<script>alert(1)</script> <img src=x onerror=alert(1)>"]);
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
    const a = (p.props.children as VNode<{ onClick(e: unknown): void; rel: string }>[])[0];
    a.props.onClick({ preventDefault });
    expect(preventDefault).toHaveBeenCalled();
    expect(onLink).toHaveBeenCalledWith("https://e.com");
    expect(a.props.rel).toBe("noopener noreferrer");
  });
});

describe("what READMEs are written with", () => {
  it("a badge is a link, and the words of a link can hold brackets and code", () => {
    expect(md("[![Build](https://x.io/b.svg)](https://x.io/ci) ok")).toBe('<p><a href="https://x.io/ci">Build</a> ok</p>');
    expect(md("[a [b] c](https://x.io) [`f[0]`](https://x.io/f)")).toBe('<p><a href="https://x.io">a [b] c</a> <a href="https://x.io/f"><code>f[0]</code></a></p>');
    expect(md("![](https://x.io/b.svg) [no] (https)")).toBe('<p><a href="https://x.io/b.svg">b.svg</a> [no] (https)</p>');
  });
  it("a file with spaces in its name, between < and >", () => {
    expect(parseInline("see [the plan](<notes/trip plan.md> \"T\")")).toEqual(["see ", { t: "file", href: "notes/trip plan.md", children: ["the plan"] }]);
    expect(parseInline("[a](<https://x.io/(b)>)")).toEqual([{ t: "link", href: "https://x.io/(b)", children: ["a"] }]);
  });
  it("addresses named at the foot of the page, which the page does not show", () => {
    expect(md("## [1.2.0] - May\n\nSee [the Docs][d], [d] and [Guide][].\n\n[1.2.0]: https://x.io/v1\n[D]: <https://x.io/d> \"T\"\n[guide]: https://x.io/g"))
      .toBe('<h2><a href="https://x.io/v1">1.2.0</a> - May</h2><p>See <a href="https://x.io/d">the Docs</a>, <a href="https://x.io/d">d</a> and <a href="https://x.io/g">Guide</a>.</p>');
    expect(md("[bad]\n\n[bad]: javascript:alert(1)")).toBe("<p>bad</p>");
    // Only what gives an address goes; words, code and footnotes stay.
    expect(md("[Anna]: yes\n\n[^1]: https://x.io")).toBe('<p>[Anna]: yes</p><p>[^1]: <a href="https://x.io">https://x.io</a></p>');
    expect(md("```\n[d]: https://x.io\n```\n[d]")).toBe("<pre><code>[d]: https://x.io</code></pre><p>[d]</p>");
  });
  it("line breaks that were asked for, and signs written by name", () => {
    expect(md("one  \ntwo\\\nthree\nfour  ")).toBe("<p>one<br>two<br>three\nfour</p>");
    expect(md("| a<br>b |\n|---|")).toBe("<table><thead><tr><th>a<br>b</th></tr></thead><tbody></table>".replace("<tbody>", "<tbody>"));
    expect(md("&copy; 5&nbsp;km &lt;b&gt; &#39; &nope; AT&T `&lt;`")).toBe("<p>© 5\u00a0km &lt;b> ' &amp;nope; AT&amp;T <code>&amp;lt;</code></p>");
  });
  it("lists set in by Tabs keep every level, and code keeps its own Tabs", () => {
    expect(md("- a\n\t- b\n\t\t- c\n- d")).toBe("<ul><li>a<ul><li>b<ul><li>c</li></ul></li></ul></li><li>d</li></ul>");
    expect(parseMarkdown("```go\nif x {\n\ty()\n}\n```")[0]).toEqual({ t: "code", lang: "go", text: "if x {\n\ty()\n}" });
    expect(md("1. a\n\n\t```\n\tx\n\t\ty\n\t```\n2. b")).toBe("<ol><li>a<pre><code>x\n\ty</code></pre></li><li>b</li></ol>");
  });
  it("code set in by four spaces, with the lines it came from", () => {
    expect(parseMarkdown("Run:\n\n    npm i\n\n      npm *t*\n\nend", true)).toEqual([
      { t: "para", children: ["Run:"], line: 1, end: 1 }, { t: "code", lang: "", text: "npm i\n\n  npm *t*", line: 3, end: 5 }, { t: "para", children: ["end"], line: 7, end: 7 },
    ]);
    expect(md("a\n    b")).toBe("<p>a\nb</p>");
  });
});

describe("parseInline", () => {
  it("leaves unmatched markers and escaped characters as text", () => {
    expect(parseInline("a * b ` c ** d")).toEqual(["a * b ` c ** d"]);
    expect(parseInline("\\*not\\* \\`code\\`")).toEqual(["*not* `code`"]);
    expect(parseInline("``a ` b``")).toEqual([{ t: "code", text: "a ` b" }]);
  });
});

it("reads a long text full of marks that nothing closes in no time, and still finds a pair after them", () => {
  const t = performance.now(), blocks = parseMarkdown("**a ".repeat(20_000) + "_b_");
  expect(performance.now() - t).toBeLessThan(1500);
  expect(blocks[0]).toMatchObject({ t: "para", children: ["**a ".repeat(20_000), { t: "em", children: ["b"] }] });
});

describe("isMarkdownPath", () => {
  it("recognises Markdown files by extension", () => {
    expect(isMarkdownPath("README.md")).toBe(true);
    expect(isMarkdownPath("docs/a.MARKDOWN")).toBe(true);
    expect(isMarkdownPath("src/md.ts")).toBe(false);
  });
});
