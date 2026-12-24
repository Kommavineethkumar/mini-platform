// @vitest-environment happy-dom
import { beforeAll, describe, expect, it, vi } from "vitest";
import { blocksFromHtml, blocksText, clip, countWords, linkAddress } from "../src/core/blocks";
import type { Block } from "../src/core/types";
import { faults } from "./hostile";

const BASE = "https://oven.test/bread/rise";
const read = (html: string): Block[] => { const b = blocksFromHtml(html, BASE); expect(faults(b)).toEqual([]); return b; };
/** The blocks in short: their kind and their words. */
const brief = (html: string) => read(html).map((b) => {
  if (b.t === "img") return `img ${b.src.replace("https://oven.test/", "")}${b.alt ? ` [${b.alt}]` : ""}${b.caption ? ` (${b.caption})` : ""}`;
  if (b.t === "rule") return "rule";
  if (b.t === "table") return `table ${b.rows.map((r) => r.join("|")).join(" / ")}`;
  if (b.t === "code") return `code ${b.text}`;
  const text = b.spans.map((s) => s.text).join("");
  return b.t === "h" ? `h${b.level} ${text}` : b.t === "li" ? `${"-".repeat(b.depth + 1)}${b.ordered ? b.n : ""} ${text}` : `${b.t} ${text}`;
});
const spans = (html: string) => { const [b] = read(html); return b && "spans" in b ? b.spans : []; };

// happy-dom says at length that it does not load the frames of a DOMParser document; a browser never tries.
beforeAll(() => { vi.spyOn(console, "error").mockImplementation(() => {}); });

describe("text", () => {
  it("folds white space as a browser does", () => {
    expect(brief("<p>  one\n   two\t<b> three </b>  four </p>\n\n<p> </p><p>&nbsp;</p>five")).toEqual(["p one two three four", "p five"]);
    expect(brief("<p>a&nbsp;<b>b</b> 10&nbsp;km &nbsp;&nbsp; wide&nbsp;</p>")).toEqual(["p a\u00a0b 10\u00a0km wide"]);
    expect(brief("one<div>two</div>three<p>four<p>five")).toEqual(["p one", "p two", "p three", "p four", "p five"]);
    expect(brief("<p>港口的钟，\n  一直不准 and\nslow</p>")).toEqual(["p 港口的钟，一直不准 and slow"]);
  });

  it("gathers nested bold, italic, code and links into as few spans as say it", () => {
    expect(spans(`<p>Let it <strong>rise <em>twice</em></strong>, or <b>once</b><b> only</b>.</p>`)).toEqual([
      { text: "Let it " }, { text: "rise ", b: true }, { text: "twice", b: true, i: true }, { text: ", or " }, { text: "once only", b: true }, { text: "." },
    ]);
    expect(spans(`<p>See<a href="/flour"> the <b>flour</b> page </a>and run<code> knead </code>now</p>`)).toEqual([
      { text: "See " }, { text: "the", a: "https://oven.test/flour" }, { text: " flour", b: true, a: "https://oven.test/flour" }, { text: " page", a: "https://oven.test/flour" }, { text: " and run " }, { text: "knead", code: true }, { text: " now" },
    ]);
    expect(spans(`<p><span style="font-weight:700">Salt</span> and <span style="font-style: italic">time</span></p>`)).toEqual([{ text: "Salt ", b: true }, { text: "and " }, { text: "time", i: true }]);
    expect(spans(`<b><p>all of it</p></b>`)).toEqual([{ text: "all of it", b: true }]);
  });

  it("keeps a line break in a paragraph and splits at two", () => {
    expect(brief("<p>12 Mill Lane<br>\n Easton<br/><br>Open daily<br></p>")).toEqual(["p 12 Mill Lane\nEaston", "p Open daily"]);
    expect(brief("First line<br><br>\n<br>Second")).toEqual(["p First line", "p Second"]);
    expect(brief("<h2>Two<br>lines</h2><ul><li>a<br><br>b</ul>")).toEqual(["h2 Two lines", "- a\nb"]);
  });

  it("keeps small raised and lowered figures readable", () => {
    expect(brief("<p>40 m<sup>2</sup> of CO<sub>2</sub>, the 1<sup>st</sup> claim<sup><a href='#fn1'>3</a></sup></p>")).toEqual(["p 40 m² of CO₂, the 1st claim³"]);
    expect(brief("<p><ruby>麦<rp>(</rp><rt>むぎ</rt><rp>)</rp></ruby> <q>wheat</q></p>")).toEqual(["p 麦(むぎ) “wheat”"]);
  });

  it("passes by what the page does not show", () => {
    expect(brief(`<p hidden>a</p><p aria-hidden="true">b</p><p style="color:red; DISPLAY : none">c</p><span class="screen-reader-text">d</span><noscript><p>e</p></noscript><button>f</button><p>shown</p>`)).toEqual(["p shown"]);
  });

  it("splits text that has no markup where it has empty lines", () => {
    expect(brief("One line\nstill the same.\n\nAnother &amp; last.")).toEqual(["p One line still the same.", "p Another & last."]);
  });

  it("drops the line WordPress adds to every post in a feed", () => {
    expect(brief(`<p>Bread.</p><p>The post <a href="/x">Rise</a> appeared first on <a href="/">The Oven</a>.</p>`)).toEqual(["p Bread."]);
  });
});

describe("links", () => {
  const to = (href: string) => linkAddress(href, BASE);
  it("keeps web addresses, read against the page, without tracking", () => {
    expect(to("../flour?x=1")).toBe("https://oven.test/flour?x=1");
    expect(to("//mill.test/a b")).toBe("https://mill.test/a%20b");
    expect(to("https://mill.test/?utm_source=feed&id=7&fbclid=abc&gclid=1&sig=a%2Fb+c#top")).toBe("https://mill.test/?id=7&sig=a%2Fb+c#top");
    expect(to("https://mill.test/?utm_medium=rss")).toBe("https://mill.test/");
  });
  it("drops the rest to words", () => {
    for (const h of ["mailto:a@b.test", "javascript:alert(1)", "data:text/html,x", "#notes", "https://oven.test/bread/rise#notes", "", "http://", "ftp://mill.test/"]) expect(to(h)).toBeNull();
    expect(linkAddress("/flour", "")).toBeNull();
    expect(linkAddress("/flour", "about:blank")).toBeNull();
    expect(spans(`<p>Write to <a href="mailto:a@b.test">the baker</a></p>`)).toEqual([{ text: "Write to the baker" }]);
  });
});

describe("headings", () => {
  it("run from 2 to 4 without a step missed", () => {
    expect(brief("<h1>A</h1><h4>B</h4><h6>C</h6><h5>D</h5><h1>E</h1><h2>F</h2><h3>G</h3><h4>H</h4>")).toEqual(["h2 A", "h3 B", "h4 C", "h4 D", "h2 E", "h3 F", "h4 G", "h4 H"]);
    expect(brief("<h3>A</h3><h2>B</h2><h3>C</h3>")).toEqual(["h2 A", "h2 B", "h3 C"]);
  });
  it("lose the handle beside them, and are not bold twice", () => {
    expect(spans(`<h2><b>Proving</b> <i>slowly</i> <a class="anchor" href="#proving">#</a></h2>`)).toEqual([{ text: "Proving " }, { text: "slowly", i: true }]);
    expect(brief(`<h2></h2><h2>${"long ".repeat(80)}</h2>`)[0]).toMatch(/^p long/);
  });
});

describe("lists, quotes and code", () => {
  it("numbers and nests", () => {
    expect(read("<ol start=3><li>c<ul><li>i<li>ii</ul>after<li value=9>i<li>j</ol>")).toEqual([
      { t: "li", spans: [{ text: "c" }], ordered: true, n: 3, depth: 0 },
      { t: "li", spans: [{ text: "i" }], ordered: false, depth: 1 }, { t: "li", spans: [{ text: "ii" }], ordered: false, depth: 1 },
      { t: "p", spans: [{ text: "after" }] },
      { t: "li", spans: [{ text: "i" }], ordered: true, n: 9, depth: 0 }, { t: "li", spans: [{ text: "j" }], ordered: true, n: 10, depth: 0 },
    ]);
  });
  it("keeps the paragraphs of one item in it", () => {
    expect(brief("<ol><li><p>Mix.</p><p>Wait an hour.</p></li><li><p>Fold</p><pre>x</pre><p>Rest</p></li></ol>")).toEqual(["-1 Mix.\nWait an hour.", "-2 Fold", "code x", "p Rest"]);
  });
  it("reads quotes, definitions and what can be unfolded", () => {
    expect(brief("<blockquote><p>One.</p><p>Two.</p><ul><li>three</ul></blockquote><p>End</p>")).toEqual(["quote One.", "quote Two.", "- three", "p End"]);
    expect(read("<dl><dt>Crumb</dt><dd>The inside.</dd></dl>")).toEqual([{ t: "p", spans: [{ text: "Crumb", b: true }] }, { t: "p", spans: [{ text: "The inside." }] }]);
    expect(brief("<details><summary>More</summary>Inside</details>")).toEqual(["p More", "p Inside"]);
  });
  it("keeps the lines and spaces of code, however the site draws them", () => {
    expect(brief("<pre>\n\n  if x:\n\n    <span>rise</span>()\n\n</pre>")).toEqual(["code   if x:\n\n    rise()"]);
    expect(brief("<pre><code><div class=line>a</div><div class=line>b</div></code></pre><pre>a<br>b</pre>")).toEqual(["code a\nb", "code a\nb"]);
    expect(brief("<table class=highlight><tr><td class=gutter><pre>1\n2</pre></td><td><pre>one\ntwo</pre></td></tr></table>")).toEqual(["code one\ntwo"]);
  });
  it("draws a line only between two things", () => { expect(brief("<hr>a<hr><hr>b<hr>")).toEqual(["p a", "rule", "p b"]); });
  it("shows a formula as its author wrote it", () => {
    expect(spans(`<p>So <math><semantics><mi>x</mi><annotation encoding="application/x-tex">x^2</annotation></semantics></math> it is</p>`)).toEqual([{ text: "So " }, { text: "x^2", code: true }, { text: " it is" }]);
  });
});

describe("pictures", () => {
  it("joins a figure and its caption", () => {
    expect(brief(`<figure><a href="/big.jpg"><img src="a.jpg" alt="A loaf"></a><figcaption>Fresh <b>out</b>.</figcaption></figure>`)).toEqual(["img bread/a.jpg [A loaf] (Fresh out.)"]);
    expect(brief(`<figure><figcaption>First.</figcaption><img src="a.jpg"></figure><figure><blockquote>Q</blockquote><figcaption>Who</figcaption></figure>`)).toEqual(["img bread/a.jpg (First.)", "quote Q", "p Who"]);
    expect(brief(`<div class="wp-caption alignleft"><img src="a.jpg"><p class="wp-caption-text">Old style</p></div>`)).toEqual(["img bread/a.jpg (Old style)"]);
    expect(brief(`<table class="tr-caption-container"><tr><td><img src="a.jpg"></td></tr><tr><td class="tr-caption">Blogger</td></tr></table>`)).toEqual(["img bread/a.jpg (Blogger)"]);
  });
  it("finds the real address of a picture that loads late", () => {
    expect(brief(`<img src="data:image/gif;base64,R0" data-src="/late.jpg">`)).toEqual(["img late.jpg"]);
    expect(brief(`<img src="/placeholder.png" data-lazy-src="/late.jpg">`)).toEqual(["img late.jpg"]);
    expect(brief(`<img class="lazy" src="data:image/gif;base64,R0"><noscript><img src="/plain.jpg" alt="n"></noscript>`)).toEqual(["img plain.jpg [n]"]);
    expect(brief(`<img data-src="/late.jpg?w=300"><noscript><img src="/late.jpg?w=1200"></noscript>`)).toEqual(["img late.jpg?w=300"]);
    expect(brief(`<noscript><img src="/late.jpg"></noscript><img data-src="/late.jpg?w=300" alt="x">`)).toEqual(["img late.jpg [x]"]);
  });
  it("takes the size nearest 1200", () => {
    expect(brief(`<img src="s.jpg" srcset="/a.jpg 400w, /b.jpg 1000w, /c.jpg 2400w">`)).toEqual(["img b.jpg"]);
    expect(brief(`<img src="s.jpg" srcset="/w_300,h_200/a.jpg 300w,/w_1300,h_9/a.jpg 1300w">`)).toEqual(["img w_1300,h_9/a.jpg"]);
    expect(brief(`<img src="/s.jpg" width="600" srcset="/s.jpg, /s2.jpg 2x, /s4.jpg 4x">`)).toEqual(["img s2.jpg"]);
    expect(brief(`<picture><source type="image/svg+xml" srcset="/v.svg 1200w"><source type="image/webp" srcset="/p.webp 1100w, /q.webp 2000w"><img src="/blank.gif" alt="p"></picture>`)).toEqual(["img p.webp [p]"]);
    expect(brief(`<img src="/real.jpg" srcset="/blur.jpg 20w">`)).toEqual(["img real.jpg"]);
  });
  it("leaves out counters, icons and spacers, and turns a drawn emoji into its character", () => {
    expect(brief(`<p>Hi <img class="emoji" alt="🍞" src="https://s.w.org/e.svg"> all</p><img src="/c.gif" width="1" height="1"><img src="/c.gif" style="width:1px"><img src="https://pixel.wp.com/b.gif?x=1"><img src="/i.png" width="16" height="16" alt="Print this page">`)).toEqual(["p Hi 🍞 all"]);
  });
  it("follow the heading or list item they stand in, and split a paragraph", () => {
    expect(brief(`<h2>He<img src="/a.jpg">ad</h2><ul><li>one <img src="/b.jpg"> two</ul><p>three <img src="/c.jpg" width="640" height="480"> four</p>`)).toEqual(["h2 Head", "img a.jpg", "- one two", "img b.jpg", "p three", "img c.jpg", "p four"]);
  });
});

describe("videos and posts of other sites", () => {
  it("become one line with a link", () => {
    expect(read(`<figure><iframe title="How to shape a loaf" src="https://www.youtube-nocookie.com/embed/abcdefghijk?autoplay=1"></iframe><figcaption>Shaping</figcaption></figure>`)).toEqual([
      { t: "p", spans: [{ text: "Video on YouTube: How to shape a loaf", a: "https://www.youtube.com/watch?v=abcdefghijk" }] }, { t: "p", spans: [{ text: "Shaping" }] },
    ]);
    expect(spans(`<iframe data-src="https://player.vimeo.com/video/123?h=9"></iframe>`)).toEqual([{ text: "Video on Vimeo", a: "https://vimeo.com/123" }]);
    expect(spans(`<iframe src="https://platform.twitter.com/embed/Tweet.html?id=42"></iframe>`)).toEqual([{ text: "Post on X", a: "https://twitter.com/i/status/42" }]);
    expect(spans(`<video controls><source src="/clip.mp4">Your browser is old.</video>`)).toEqual([{ text: "Video", a: "https://oven.test/clip.mp4" }]);
    expect(read(`<iframe src="https://ads.test/slot"></iframe>`)).toEqual([]);
  });
});

describe("tables", () => {
  it("of facts stay tables", () => {
    expect(read("<table><caption>Times</caption><thead><tr><th>Loaf<th>Minutes</thead><tr><td>Rye<td><b>50</b><tr><td>Spelt</td></tr></table>")).toEqual([
      { t: "p", spans: [{ text: "Times", b: true }] }, { t: "table", head: true, rows: [["Loaf", "Minutes"], ["Rye", "50"], ["Spelt", ""]] },
    ]);
    expect(brief("<table><tr><td rowspan=2>a<td colspan=2>b<td>x<tr><td>c<td>d<td>y</table>")).toEqual(["table a|b||x / |c|d|y"]);
  });
  it("that lay the page out are read as what they hold", () => {
    expect(brief(`<table><tr><td><h2>Left</h2><p>One</p></td><td>Two</td></tr></table>`)).toEqual(["h2 Left", "p One", "p Two"]);
    expect(brief(`<table role="presentation"><tr><td>a<td>b<tr><td>c<td>d</table>`)).toEqual(["p a", "p b", "p c", "p d"]);
    expect(brief(`<table><tr><td>${"word ".repeat(200)}<td>b<tr><td>c<td>d</table>`)).toHaveLength(4);
  });
  it("that are too long say where they were cut", () => {
    const [b] = read(`<table><tr><th>n<th>v${"<tr><td>1<td>2".repeat(500)}</table>`);
    expect(b?.t === "table" && [b.rows.length, b.rows.at(-1)]).toEqual([201, ["…", ""]]);
  });
});

describe("words", () => {
  it("counts what a reader reads", () => {
    expect(countWords("It’s a well-known rule: 3.5 hours, then bake.")).toBe(8);
    expect(countWords("")).toBe(0);
    expect(countWords(" — … ")).toBe(0);
    expect(countWords("今天的面包非常好吃")).toBe(5);
    expect(countWords("パンはゆっくり焼く")).toBe(5);
    expect(countWords("ขนมปังต้องใช้เวลานาน")).toBeGreaterThan(2);
    expect(countWords("빵은 천천히 굽는다")).toBe(3);
    expect(countWords("Mini 很好用 today")).toBe(4);
  });
  it("puts the text of the blocks together", () => {
    expect(blocksText(read("<h2>H</h2><ul><li>a<li>b</ul><figure><img src=/a.jpg alt=no><figcaption>cap</figcaption></figure><hr><p>end</p>"))).toBe("H\n\na\nb\n\ncap\n\nend");
  });
  it("cuts between characters", () => { expect(clip("ab\u{1F600}cd", 4)).toBe("ab…"); expect(clip("abc", 3)).toBe("abc"); });
});
