import { describe, expect, it } from "vitest";
import { extractFromHtml, type Block } from "./reader";
import { linkTarget, underLinks } from "./readerLinks";

const BASE = "https://example.com/news/story";
const filler = `<p>${"The harbour kept its lights burning through the winter, and the boats came home. ".repeat(4)}</p>`;
const page = (body: string) => `<html><head><title>Story</title></head><body><article>${filler}${body}${filler.replace("harbour", "village")}</article></body></html>`;
const blocks = (body: string, opts = {}) => extractFromHtml(page(body), { links: BASE, ...opts }).blocks;
/** Each link of a block as the words it covers and where it goes. */
const said = (b: Block | undefined) => (b && b.t !== "code" ? (b.links ?? []).map((l) => [b.text.slice(l.start, l.end), l.url]) : []);

describe("links kept in Reader", () => {
  it("keeps each link over exactly its own words, with relative addresses read against the page", () => {
    const b = blocks(`<p>\n  Read   the <a href="/report"> full\n  report </a>, or <a href="https://other.org/a?b=1#c"><em>ask</em> the <b>author</b></a> about it today.</p>`)[1];
    expect(b?.t === "p" && b.text).toBe("Read the full report , or ask the author about it today.");
    expect(said(b)).toEqual([["full report", "https://example.com/report"], ["ask the author", "https://other.org/a?b=1#c"]]);
  });
  it("keeps links in headings, quotes, lists and table cells", () => {
    const got = blocks(`<h2>About <a href="/tides">the tides</a></h2><blockquote>As <a href="/keeper">the keeper</a> once said to them.</blockquote>
      <ul><li>A long enough item about <a href="/lamp">the lamp</a> and its oil.</li></ul>
      <table><tr><th>Name</th><th>Built</th></tr><tr><td><a href="/north">North light</a></td><td>1871</td></tr></table>`, { tables: true });
    expect(got.filter((b) => ["h", "quote", "li"].includes(b.t)).flatMap(said).map(([w]) => w)).toEqual(["the tides", "the keeper", "the lamp"]);
    const table = got.find((b) => b.t === "table");
    expect(table?.t === "table" && table.cellLinks?.[1]?.[0]).toEqual([{ start: 0, end: 11, url: "https://example.com/north" }]);
  });
  it("follows only web addresses, and nothing on the page itself", () => {
    for (const bad of ["javascript:alert(1)", "java\nscript:alert(1)", " JavaScript:alert(1)", "data:text/html,x", "file:///etc/passwd", "mini://settings", "blob:https://example.com/1", "mailto:a@b.co", "#top", `${BASE}#top`, "", null, "https://"])
      expect(linkTarget(bad, BASE), String(bad)).toBeNull();
    expect(linkTarget("//cdn.example.com/x", BASE)).toBe("https://cdn.example.com/x");
    expect(said(blocks(`<p>This sentence hides <a href="javascript:alert(1)">a script</a> among its words.</p>`)[1])).toEqual([]);
  });
  it("leaves the words as they are, and keeps no links for a reader that did not ask", () => {
    const html = page(`<p>Some words about <a href="/x">a thing</a> worth reading twice.</p>`);
    const plain = extractFromHtml(html), linked = extractFromHtml(html, { links: BASE });
    expect(plain.text).toBe(linked.text);
    expect(plain.blocks.some((b) => b.t !== "code" && b.links)).toBe(false);
  });
  it("still covers the same words once Typeset has moved a footnote out before it", () => {
    const b = extractFromHtml(page(`<p>The first claim<sup><a href="#fn1" id="fnref1">1</a></sup> came before <a href="/second">the second claim</a> in the book.</p><section class="footnotes"><ol><li id="fn1">A note about it.</li></ol></section>`), { typeset: true, links: BASE }).blocks[1];
    expect(b?.t === "p" && b.refs?.length).toBe(1);
    expect(said(b)).toEqual([["the second claim", "https://example.com/second"]]);
  });
});

describe("underLinks", () => {
  const cut = (p: { text: string; id?: string }, text: string) => ({ ...p, text });
  it("cuts highlight runs at a link's ends and gives the text back exactly", () => {
    const runs = [{ text: "one tw" }, { text: "o thr", id: "h" }, { text: "ee four" }];
    const got = underLinks(runs, [{ start: 4, end: 7, url: "https://a.b/" }], (r) => r.text, cut);
    expect(got.map((g) => [g.url ?? "", g.pieces.map((p) => p.text).join("")])).toEqual([["", "one "], ["https://a.b/", "two"], ["", " three four"]]);
    expect(got[1]?.pieces.map((p) => p.id)).toEqual([undefined, "h"]);
  });
});
