import { describe, expect, it } from "vitest";
import { extractFromHtml, isReadable } from "./reader";

const ARTICLE = `<!doctype html><html lang="en"><head>
<title>Designing calm software | Lena Ortiz</title>
<meta property="og:site_name" content="lenaortiz.net"><meta name="author" content="Lena Ortiz">
<style>.x{color:red}</style><script>window.evil = 1;</script></head>
<body>
<header class="site-header"><a href="/">Home</a><a href="/about">About</a><a href="/posts">Posts</a></header>
<nav><ul><li><a href="/a">Essays</a></li><li><a href="/b">Notes</a></li></ul></nav>
<div class="layout">
<article class="post-content">
  <h1>Designing calm software</h1>
  <p class="meta">9 min read</p>
  <p>Calm software asks for attention only when it matters, and gives it back quickly. It keeps state honest, shows what is happening and lets people step away.</p>
  <h2>Three habits</h2>
  <p>The best interfaces we studied share three habits: one quiet surface, one accent reserved for the thing that acts on your behalf, and motion that explains space rather than decorating it.</p>
  <blockquote><p>Numbers are set large and plain. Status is a word, not a colour alone.</p></blockquote>
  <ul><li>Ask first when data can change</li><li>Say what happened in plain words</li></ul>
  <pre>const calm = true;
if (calm) ship();</pre>
  <p>And anything that can change your data asks first, in words you would use, and remembers what you decided.</p>
</article>
<aside class="sidebar"><h3>Related</h3><ul><li><a href="/x">Other post one</a></li><li><a href="/y">Other post two</a></li></ul></aside>
<div class="comments"><p>Great post! I really enjoyed reading all about how calm software works in practice.</p></div>
</div>
<footer><p>Copyright 2026 Lena Ortiz. All rights reserved. Terms and privacy apply to all content here.</p></footer>
<div class="cookie-banner"><p>We use cookies to improve your experience on our website and for analytics.</p><button>OK</button></div>
</body></html>`;

describe("extractFromHtml", () => {
  const a = extractFromHtml(ARTICLE);

  it("finds title, byline and site", () => {
    expect(a.title).toBe("Designing calm software");
    expect(a.byline).toBe("Lena Ortiz");
    expect(a.siteName).toBe("lenaortiz.net");
  });

  it("keeps headings, paragraphs, quote, list and code in order", () => {
    expect(a.blocks.map((b) => b.t)).toEqual(["p", "h", "p", "quote", "li", "li", "code", "p"]);
    expect(a.blocks[1]).toMatchObject({ t: "h", level: 2, text: "Three habits" });
    expect(a.blocks.find((b) => b.t === "code")).toMatchObject({ text: "const calm = true;\nif (calm) ship();" });
  });

  it("drops the page title heading, chrome, comments, sidebar, cookie banner and scripts", () => {
    const text = a.text;
    for (const bad of ["Home", "Essays", "Other post", "Great post", "Copyright", "cookies", "evil", "9 min read"]) {
      expect(text, bad).not.toContain(bad);
    }
    expect(a.blocks.some((b) => b.t === "h" && b.text === a.title)).toBe(false);
  });

  it("counts words and estimates reading time", () => {
    expect(a.words).toBeGreaterThan(80);
    expect(a.minutes).toBe(1);
  });

  it("is readable", () => expect(isReadable(a)).toBe(true));
});

describe("fallbacks", () => {
  it("picks the densest container when there is no <article>", () => {
    const p = "This paragraph has enough words, commas, and punctuation to count as real content for scoring purposes.";
    const html = `<html><head><title>Plain</title></head><body>
      <div id="top"><a href="/1">one</a> <a href="/2">two</a> <a href="/3">three</a></div>
      <div id="story"><p>${p}</p><p>${p} Second.</p><p>${p} Third.</p></div>
      <div id="links"><p><a href="/a">A long link text that is mostly a link and should not count much at all, really</a></p></div>
    </body></html>`;
    const a = extractFromHtml(html);
    expect(a.title).toBe("Plain");
    expect(a.blocks).toHaveLength(3);
    expect(a.text).toContain("Third.");
    expect(a.text).not.toContain("long link text");
  });

  it("strips a site suffix from <title> when there is no og:title or h1", () => {
    const a = extractFromHtml("<html><head><title>Process model - Electron</title></head><body><p>x</p></body></html>");
    expect(a.title).toBe("Process model");
  });

  it("reports pages with no real text as not readable", () => {
    const a = extractFromHtml("<html><head><title>App</title></head><body><div id=root><button>Go</button></div></body></html>");
    expect(a.blocks).toEqual([]);
    expect(isReadable(a)).toBe(false);
  });

  it("ignores hidden elements", () => {
    const html = `<body><article><p>Visible paragraph with enough characters to be kept by the filter.</p>
      <p style="display:none">Secret hidden paragraph with enough characters to be kept by the filter.</p>
      <p hidden>Another hidden paragraph with enough characters to be kept by the filter.</p></article></body>`;
    const a = extractFromHtml(html);
    expect(a.text).toContain("Visible");
    expect(a.text).not.toContain("hidden paragraph");
  });
});

describe("tables", () => {
  const page = (table: string) => `<html><head><title>Towers</title></head><body><article><p>${"A light on a rock was the only warning a ship had at night, for three hundred years. ".repeat(3)}</p>${table}</article></body></html>`;
  const facts = "<table><thead><tr><th>Tower</th><th>Height</th></tr></thead><tbody><tr><td><p>North Head, the oldest tower.</p></td><td>32 m</td></tr></tbody></table>";
  it("keeps a table of facts as one block, with its rows in the text", () => {
    const table = extractFromHtml(page(facts), { tables: true }).blocks.filter((b) => b.t !== "p");
    expect(table).toEqual([{ t: "table", head: true, rows: [["Tower", "Height"], ["North Head, the oldest tower.", "32 m"]], text: "Tower\tHeight\nNorth Head, the oldest tower.\t32 m" }]);
  });
  it("reads a layout table as before, and any table when not asked", () => {
    const layout = "<table role=\"presentation\"><tr><td>One side</td><td>Other</td></tr><tr><td>Below left</td><td>Right</td></tr></table>";
    expect(extractFromHtml(page(layout), { tables: true }).blocks.some((b) => b.t === "table")).toBe(false);
    expect(extractFromHtml(page(facts)).blocks.some((b) => b.t === "table")).toBe(false);
  });
});
