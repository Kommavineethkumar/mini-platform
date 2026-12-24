// @vitest-environment happy-dom
import { describe, expect, it } from "vitest";
import { markdownFromHtml as md } from "../src/insert/fromHtml";
import { pasteRich } from "../src/insert/pasteRich";

describe("copied pages as a note writes them", () => {
  it("keeps headings, paragraphs, links, bold and slanted words", () => {
    expect(md('<h2>Trip to <b>Lisbon</b></h2><p>Book the <a href="https://example.com/h">hotel by the river</a>, <strong>early </strong>and <em>calmly</em>.</p><p>Then\n  rest.</p>'))
      .toBe("## Trip to Lisbon\n\nBook the [hotel by the river](https://example.com/h), **early** and *calmly*.\n\nThen rest.");
  });

  it("keeps lists in lists, numbers from where they start, and ticked boxes", () => {
    expect(md('<ul><li>Fruit<ul><li>Apples</li><li><p>Pears</p></li></ul></li><li>Bread</li></ul><ol start="3"><li>Pack</li><li>Go</li></ol>'))
      .toBe("- Fruit\n  - Apples\n  - Pears\n- Bread\n\n3. Pack\n4. Go");
    expect(md('<ul><li><input type="checkbox" checked> Milk</li><li role="checkbox" aria-checked="false">Eggs</li></ul>')).toBe("- [x] Milk\n- [ ] Eggs");
    // Google Docs: the inner list beside its item, all inside a bold that is not one.
    expect(md('<b style="font-weight:normal"><ul><li><span style="font-weight:700">One</span> thing</li><ul><li>Two</li></ul></ul></b>')).toBe("- **One** thing\n  - Two");
  });

  it("keeps a mail's lines as lines, its empty lines and its quotes", () => {
    expect(md('<div>Hi,</div><div><br></div><div>see <a href="https://example.com/a">the plan</a></div><div>Asha</div><blockquote><div>When?</div><div>Where?</div></blockquote>'))
      .toBe("Hi,\n\nsee [the plan](https://example.com/a)\nAsha\n\n> When?\n> Where?");
  });

  it("keeps code as it is and a table of words, but not a table that only lays a page out", () => {
    expect(md("<p>Run <code>npm  test</code></p><pre><code>a  b\n  c\n</code></pre>")).toBe("Run `npm test`\n\n```\na  b\n  c\n```");
    expect(md("<h3>Prices</h3><table><tr><th>Item</th><th>Cost</th></tr><tr><td>Tea | green</td><td>3</td></tr></table>")).toBe("### Prices\n\n| Item | Cost |\n| --- | --- |\n| Tea \\| green | 3 |");
    expect(md("<table><tr><td><h1>News</h1></td></tr><tr><td><table><tr><td><p>Hello</p></td></tr></table></td></tr></table>")).toBe("# News\n\nHello");
  });

  it("takes no picture, script, hidden words or address that is not a web page or a mail", () => {
    expect(md('<h2>Hi</h2><img src="https://x.example/t.gif" alt="t"><script>1</script><p style="display:none">secret</p><p><a href="javascript:alert(1)">press</a> <a href="/in">in</a> <a href="mailto:a@b.co">write [me]</a></p>'))
      .toBe("## Hi\n\npress in [write (me)](mailto:a@b.co)");
  });

  it("leaves to an ordinary paste what plain text says as well", () => {
    for (const html of [
      "", "<p>One</p><p>Two</p>", "<span style='font-weight:400'>words</span>", "<h1>Only a title</h1>", "<b>all bold</b>",
      '<a href="https://example.com/">https://example.com/</a>',
      "<table><tr><td><b>a</b></td><td>b</td></tr><tr><td>c</td><td>d</td></tr></table>",
      '<div style="font-family: Menlo, monospace; white-space: pre;"><div><span style="font-weight:bold">if</span> x</div></div>',
    ]) expect(md(html), html).toBeNull();
    expect(md('<a href="https://example.com/a_(b)">The page</a>')).toBe("[The page](https://example.com/a_%28b%29)");
  });
});

describe("where it goes", () => {
  const put = (text: string, rich: string, raw = "raw") => {
    const at = text.indexOf("^"), t = text.replace("^", "");
    const e = pasteRich(t, at, at, raw, rich);
    if (!e) return null;
    const once = t.slice(0, e.plain.from) + e.plain.insert + t.slice(e.plain.to);
    const out = once.slice(0, e.rich.from) + e.rich.insert + once.slice(e.rich.to);
    return `${out.slice(0, e.rich.selFrom)}^${out.slice(e.rich.selFrom)}`;
  };
  it("stays in the line for a few words, and clear of it for a list or a heading", () => {
    expect(put("See ^ now", "[it](https://e.co)")).toBe("See [it](https://e.co)^ now");
    expect(put("Buy:^\nEnd", "- a\n- b")).toBe("Buy:\n\n- a\n- b^\n\nEnd");
    expect(put("^", "# T\n\nx")).toBe("# T\n\nx^");
  });
  it("fills an empty item instead of nesting marks in it", () => {
    expect(put("- one\n- ^\n- four", "- two\n- three")).toBe("- one\n- two\n- three^\n- four");
  });
  it("leaves code, a table's row and a link's words alone", () => {
    for (const t of ["`a ^`", "```\n^\n```", "| a | ^ |", "[wo^rd](https://e.co)"]) expect(put(t, "**x** y"), t).toBeNull();
  });
});
