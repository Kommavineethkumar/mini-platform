import { describe, expect, it } from "vitest";
import { describePost, feedLinks, parseDate, parseFeed } from "../src/core/feed";
import { LIMITS } from "../src/core/types";

const NOW = Date.UTC(2026, 11, 20, 12);
const AT = "https://river.example/feed.xml";
const read = (text: string, url = AT) => { const f = parseFeed(text, url, NOW); if (!f) throw new Error("not read as a feed"); return f; };

const RSS = `<?xml version="1.0" encoding="UTF-8"?>
<?xml-stylesheet href="/style.xsl"?>
<!-- made by hand -->
<rss version="2.0" xmlns:content="http://purl.org/rss/1.0/modules/content/" xmlns:atom="http://www.w3.org/2005/Atom" xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:media="http://search.yahoo.com/mrss/">
<channel>
  <title>River &amp;amp; Stone</title>
  <atom:link href="https://river.example/feed.xml" rel="self" type="application/rss+xml"/>
  <link>https://river.example</link>
  <item>
    <title><![CDATA[The harbour&#8217;s <em>last</em> winter]]></title>
    <link>/2026/harbour?utm_source=rss&amp;id=7</link>
    <guid isPermaLink="false">https://river.example/?p=7</guid>
    <dc:creator><![CDATA[ Mara Lind ]]></dc:creator>
    <pubDate>Fri, 18 Dec 2026 09:30:00 +0100</pubDate>
    <description><![CDATA[<p>They drained it in a week, and found forty boats at the bottom of it. [&#8230;]</p><p>The post <a href="x">The harbour</a> appeared first on <a href="y">River</a>.</p>]]></description>
    <content:encoded><![CDATA[<p>They drained it in a week.</p><p>Then the boats came up.</p>]]></content:encoded>
  </item>
  <item>
    <title>Only a taste</title>
    <guid>https://river.example/taste</guid>
    <author>editor@river.example (The Editor)</author>
    <pubDate>Thu, 17 Dec 26 08:00 EST</pubDate>
    <description>The first lines of it... &lt;a href="https://river.example/taste"&gt;Continue reading&lt;/a&gt;</description>
    <media:thumbnail url="https://river.example/t.jpg"/>
  </item>
  <item><title/><link>https://river.example/note</link><description>A short note with no name, all of it here.</description></item>
</channel></rss>`;

describe("RSS 2.0", () => {
  const feed = read(RSS);
  it("reads the site and its posts", () => {
    expect([feed.title, feed.home, feed.posts.length]).toEqual(["River & Stone", "https://river.example/", 3]);
    // The one without a date stands with the newest: nothing says that it is old.
    const [note, harbour, taste] = feed.posts;
    expect(harbour).toMatchObject({ title: "The harbour\u2019s last winter", url: "https://river.example/2026/harbour?id=7", author: "Mara Lind", at: Date.UTC(2026, 11, 18, 8, 30), whole: true });
    expect(taste).toMatchObject({ title: "Only a taste", url: "https://river.example/taste", author: "The Editor", at: Date.UTC(2026, 11, 17, 13), whole: false });
    expect(note?.at).toBeUndefined();
    expect(new Set(feed.posts.map((p) => p.id)).size).toBe(3);
  });
  it("takes the full text over the description, and says when there is only a start", () => {
    const [note, harbour, taste] = feed.posts.map(describePost);
    expect(harbour).toMatchObject({ partial: false, words: 11, html: "<p>They drained it in a week.</p><p>Then the boats came up.</p>" });
    expect(harbour?.summary).toBe("They drained it in a week, and found forty boats at the bottom of it.\u2026".replace(".\u2026", ". \u2026"));
    expect(taste).toMatchObject({ partial: true, summary: "The first lines of it..." });
    expect(taste?.html).toMatch(/^<p><img src="https:\/\/river\.example\/t\.jpg" alt=""><\/p>The first/);
    expect(note).toMatchObject({ partial: false, title: "A short note with no name, all of it here." });
  });
});

describe("the other forms", () => {
  it("reads RSS 1.0, whose posts stand beside the channel", () => {
    const f = read(`<rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#" xmlns="http://purl.org/rss/1.0/" xmlns:dc="http://purl.org/dc/elements/1.1/"><channel rdf:about="https://old.example/"><title>Old</title><link>https://old.example/</link></channel><item rdf:about="https://old.example/1"><title>One</title><link>https://old.example/1</link><dc:date>2026-12-01T10:00:00+09:00</dc:date><description>x</description></item></rdf:RDF>`);
    expect(f).toMatchObject({ title: "Old", home: "https://old.example/", posts: [{ title: "One", url: "https://old.example/1", at: Date.UTC(2026, 11, 1, 1) }] });
  });

  it("reads Atom: xml:base, text, html and xhtml", () => {
    const f = read(`<feed xmlns="http://www.w3.org/2005/Atom" xml:base="https://base.example/blog/"><title type="html">A &amp;amp; B</title><link rel="self" href="feed.atom"/><link href="."/><updated>2026-12-10T00:00:00Z</updated>
      <entry><title>Is 1 &lt; 2?</title><id>tag:base.example,2026:1</id><link rel="edit" href="e/1"/><link rel="alternate" type="text/html" href="one"/><published>2026-12-09T10:00:00.123Z</published><updated>2026-12-10T10:00:00Z</updated><author><name>Ana</name><email>a@b.example</email></author><content type="xhtml"><div xmlns="http://www.w3.org/1999/xhtml"><p>Hi <b>there</b><br/></p></div></content></entry>
      <entry xml:base="deeper/"><title type="html">Two &amp;lt;b&amp;gt;</title><id>2</id><link href="two"/><updated>2026-12-08T10:00:00Z</updated><summary>Short</summary><content type="html">&lt;p&gt;Long&lt;/p&gt;</content></entry>
      <entry><title>Three</title><id>3</id><link href="three"/><updated>2026-12-07T10:00:00Z</updated><summary type="text">First line
second &lt;line&gt;</summary><content type="application/pdf" src="three.pdf"/></entry></feed>`);
    expect([f.title, f.home]).toEqual(["A & B", "https://base.example/blog/"]);
    expect(f.posts.map((p) => [p.title, p.url, p.html, p.whole])).toEqual([
      ["Is 1 < 2?", "https://base.example/blog/one", "<p>Hi <b>there</b><br></p>", true],
      ["Two <b>", "https://base.example/blog/deeper/two", "<p>Long</p>", true],
      ["Three", "https://base.example/blog/three", "<p>First line<br>second &lt;line&gt;</p>", false],
    ]);
    expect(f.posts[0]).toMatchObject({ author: "Ana", at: Date.UTC(2026, 11, 9, 10) });
  });

  it("reads Atom with a prefix, and with no namespace at all", () => {
    expect(read(`<a:feed xmlns:a="http://www.w3.org/2005/Atom"><a:title>P</a:title><a:entry><a:id>1</a:id><a:title>x</a:title></a:entry></a:feed>`)).toMatchObject({ title: "P", posts: [{ title: "x" }] });
    expect(read(`<feed><title>N</title><entry><id>1</id><title>x</title></entry></feed>`)).toMatchObject({ title: "N", posts: [{ title: "x" }] });
  });

  it("reads JSON Feed", () => {
    const f = read(JSON.stringify({ version: "https://jsonfeed.org/version/1.1", title: "J", home_page_url: "https://j.example/", items: [{ id: 5, url: "/five", title: "Five", content_text: "One\n\nTwo & three", date_published: "2026-12-01T00:00:00Z", authors: [{ name: "Jo" }] }, { id: "https://j.example/4", content_html: "<p>Four</p>", image: "https://j.example/4.png" }, null, 7] }));
    expect(f.posts.map((p) => [p.title, p.url, p.html, p.author])).toEqual([["", "https://j.example/4", `<p><img src="https://j.example/4.png" alt=""></p><p>Four</p>`, undefined], ["Five", "https://j.example/five", "<p>One</p><p>Two &amp; three</p>", "Jo"]]);
  });

  it("is not fooled by a page, or by nothing", () => {
    for (const t of ["", "hello", "{}", "{broken", "[1]", `{"items":[]}`, "<!doctype html><html><head><title>rss</title></head><body><feed>x</feed></body></html>", "<opml><body/></opml>", "null"]) expect(parseFeed(t, AT, NOW), t).toBeNull();
    expect(read("<rss><channel><title></title></channel></rss>")).toEqual({ title: "river.example", home: "https://river.example/", posts: [] });
  });
});

describe("feeds that break the rules", () => {
  it("gets past a warning before the feed, bare tags in a description, and a missing end", () => {
    const f = read(`\n<br />\n<b>Warning</b>: something in x.php\n<rss><channel><title>T</title><item><title>A</title><link>https://river.example/a</link><description><p>Bare <b>tags</b><br>here</p></description></item><item><title>B</title><link>https://river.example/b`);
    expect(f.posts.map((p) => [p.title, p.html])).toEqual([["A", "<p>Bare <b>tags</b><br>here</p>"], ["B", ""]]);
  });

  it("keeps a post's id when the site moves to https, and tells posts with one shared id apart", () => {
    const one = (guid: string) => read(`<rss><channel><item><guid>${guid}</guid><title>x</title></item></channel></rss>`).posts[0]?.id;
    expect(one("http://www.river.example/1")).toBe(one("https://river.example/1/"));
    const same = read(`<rss><channel><item><guid>0</guid><title>x</title><link>https://a.example/1</link></item><item><guid>0</guid><title>y</title><link>https://a.example/2</link></item><item><guid>0</guid><title>x</title><link>https://a.example/1</link></item></channel></rss>`);
    expect(same.posts).toHaveLength(2);
    expect(new Set(same.posts.map((p) => p.id)).size).toBe(2);
  });

  it("lets only web addresses through", () => {
    const f = read(`<rss><channel><link>javascript:alert(1)</link><item><title>x</title><link>javascript:alert(1)</link><guid>data:text/html,x</guid><enclosure url="file:///etc/passwd" type="image/png"/></item></channel></rss>`);
    expect(JSON.stringify(f)).not.toMatch(/javascript|file:|data:/);
    expect(f.posts[0]?.url).toBe("https://river.example/");
  });

  it("keeps the newest posts of a long feed, also one that lists the oldest first", () => {
    const f = read(`<rss><channel>${Array.from({ length: 300 }, (_, i) => `<item><guid>g${i}</guid><title>${i}</title><pubDate>${new Date(Date.UTC(2020, 0, 1 + i)).toUTCString()}</pubDate></item>`).join("")}</channel></rss>`);
    expect([f.posts.length, f.posts[0]?.title]).toEqual([LIMITS.postsPerSite, "299"]);
  });

  it("cuts a very long post between tags, and its summary between words", () => {
    const t = describePost({ title: "x", html: `<p>word</p>`.repeat(30_000), short: "", whole: true });
    expect([t.cut, t.html.length <= LIMITS.body, t.html.endsWith("<") || /<[^>]*$/.test(t.html)]).toEqual([true, true, false]);
    expect(t.summary.length).toBeLessThanOrEqual(LIMITS.summary);
    expect(t.summary.endsWith("word\u2026")).toBe(true);
    expect(describePost({ title: "x", html: "漢字".repeat(300), short: "", whole: true })).toMatchObject({ words: 300 });
  });
});

describe("dates", () => {
  it("reads the forms feeds use", () => {
    const want = Date.UTC(2025, 5, 3, 9, 39, 21);
    for (const s of ["Tue, 03 Jun 2025 09:39:21 GMT", "Tue, 3 Jun 2025 11:39:21 +0200", "03 June 2025 09:39:21 Z", "Tue, 03 Jun 25 05:39:21 EDT", "2025-06-03T09:39:21Z", "2025-06-03T09:39:21.500+00:00", "2025-06-03 15:09:21 +0530", "June 3, 2025 09:39:21"]) expect(parseDate(s, NOW), s).toBe(want);
    expect(parseDate("2025-06-03", NOW)).toBe(Date.UTC(2025, 5, 3));
  });
  it("does not believe a date that cannot be", () => {
    for (const s of ["", "yesterday", "0001-01-01T00:00:00Z", "32 Foo 2025", "Tue, 99 Jun 2025", undefined]) expect(parseDate(s, NOW), s).toBeUndefined();
    expect(parseDate("2031-01-01T00:00:00Z", NOW)).toBe(NOW);
    expect(parseDate("2026-12-20T20:00:00Z", NOW)).toBe(Date.UTC(2026, 11, 20, 20));
  });
});

describe("feeds a page names", () => {
  it("finds them in the head, comment feeds last", () => {
    const html = `<html><head><base href="https://river.example/blog/"><link rel="stylesheet" href="x.css"><LINK REL='alternate' TYPE="application/rss+xml" title="River &raquo; Comments Feed" href="/comments/feed/"><link rel="alternate" type="application/atom+xml" href="atom.xml"><link href="https://river.example/feed" title="River" type="application/rss+xml" rel="alternate"><link rel="alternate" type="application/json" href="/wp-json/1"><link rel="alternate" hreflang="de" href="/de"><link rel="alternate" type="application/rss+xml" href="javascript:x">`;
    expect(feedLinks(html, "https://river.example/")).toEqual([
      { url: "https://river.example/blog/atom.xml", title: "", comments: false }, { url: "https://river.example/feed", title: "River", comments: false }, { url: "https://river.example/comments/feed/", title: "River » Comments Feed", comments: true },
    ]);
  });
});

describe("a site's own labels", () => {
  const item = (inside: string) => read(`<rss xmlns:dc="http://purl.org/dc/elements/1.1/"><channel><title>x</title><item><title>A</title><link>https://river.example/a</link>${inside}</item></channel></rss>`).posts[0]?.topics;
  it("in RSS, Atom and JSON Feed, as plain words, each once", () => {
    expect(item("<category>Boats</category><category domain=\"tag\"><![CDATA[ Rope &amp; knots ]]></category><category>boats</category><dc:subject>Tides</dc:subject>")).toEqual(["Boats", "Rope & knots", "Tides"]);
    expect(read(`<feed xmlns="http://www.w3.org/2005/Atom"><title>x</title><entry><title>A</title><id>1</id><category term="boats-7" label="Boats"/><category term="tides"/><category term="https://x.example/tag"/></entry></feed>`).posts[0]?.topics).toEqual(["Boats", "tides"]);
    expect(read(JSON.stringify({ version: "https://jsonfeed.org/version/1.1", title: "x", items: [{ id: "1", title: "A", tags: ["Boats", { a: 1 }, null, 7, "Tides"] }] })).posts[0]?.topics).toEqual(["Boats", "7", "Tides"]);
    expect(item("")).toBeUndefined();
  });
  it("within limits, and never as anything but text", () => {
    const many = item(Array.from({ length: 200 }, (_, i) => `<category>${"long ".repeat(200)}${i}</category><category>Label ${i}</category>`).join(""));
    expect(many?.length).toBeLessThanOrEqual(LIMITS.topics);
    expect(Math.max(...(many ?? []).map((t) => t.length))).toBeLessThanOrEqual(LIMITS.topic);
    expect(item("<category><![CDATA[<b>Bold</b> \u202Etxt]]></category><category>  </category><category>***</category>")).toEqual(["Bold txt"]);
  });
});
