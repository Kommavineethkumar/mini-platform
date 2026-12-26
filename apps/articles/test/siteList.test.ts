// The file other readers write the followed sites in: samples as different readers write it (invented sites), and ours out and back in.
import { describe, expect, it } from "vitest";
import { BROUGHT } from "../lab/lists";
import { LIST, listedName, NOT_A_LIST, readSiteList, type SiteList, textOfFile, TOO_BIG, writeSiteList } from "../src/core/siteList";
import { parseXml } from "../src/core/xml";

const opml = (body: string, head = "<head><title>My sites</title></head>") => `<?xml version="1.0" encoding="UTF-8"?>\n<opml version="1.0">${head}<body>${body}</body></opml>`;
const read = (text: string): SiteList => { const r = readSiteList(text); if ("problem" in r) throw new Error(r.problem); return r; };
const problem = (text: string) => { const r = readSiteList(text); return "problem" in r ? r.problem : null; };
const utf16 = (s: string, mark = true) => { const b = Buffer.from(s, "utf16le"); return new Uint8Array(mark ? Buffer.concat([Buffer.from([0xff, 0xfe]), b]) : b); };

describe("reading a list", () => {
  it("a plain one, in the file's order", () => {
    expect(read(opml(`<outline type="rss" text="River Notes" title="River Notes" xmlUrl="https://river.example/feed" htmlUrl="https://river.example/"/><outline type="rss" text="Hill" xmlUrl="http://hill.example/rss.xml"/>`)))
      .toEqual({ unusable: 0, sites: [{ feed: "https://river.example/feed", title: "River Notes", home: "https://river.example/" }, { feed: "http://hill.example/rss.xml", title: "Hill" }] });
  });
  it("writes folders, and reads a site that is in two of them once", () => {
    const at = { feed: "https://a.example/f", home: "https://a.example/" }, out = writeSiteList([{ title: "A", ...at, folders: ["Water & ice", "Art"] }, { title: "B", feed: "https://b.example/f", home: "" }]);
    const r = readSiteList(out);
    if ("problem" in r) throw new Error(r.problem);
    expect(r.sites).toEqual([{ title: "A", ...at, folder: "Art", also: ["Water & ice"] }, { title: "B", feed: "https://b.example/f" }]);
  });
  it("folders in folders: a site has the innermost, and one after a folder has none", () => {
    const r = read(opml(`<outline text="Outdoors"><outline text="Water" title="Water"><outline xmlUrl="https://a.example/f" text="A"/></outline><outline xmlUrl="https://b.example/f" text="B"/></outline><outline xmlUrl="https://c.example/f" text="C"/>`));
    expect(r.sites.map((s) => [s.title, s.folder])).toEqual([["A", "Water"], ["B", "Outdoors"], ["C", undefined]]);
  });
  it("names that are missing or blank: the site's host stands in, and no name is made up", () => {
    const r = read(opml(`<outline type="rss" xmlUrl="https://www.quiet.example/feed"/><outline type="rss" text="  " title="" xmlUrl="https://b.example/f"/><outline title="" text="From text" xmlUrl="https://c.example/f"/>`));
    expect(r.sites.map((s) => s.title)).toEqual([undefined, undefined, "From text"]);
    expect(r.sites.map(listedName)).toEqual(["quiet.example", "b.example", "From text"]);
  });
  it("attribute names in any case, single quotes, line breaks inside a tag", () => {
    expect(read(`<OPML><BODY><OUTLINE TYPE='rss'\n  TEXT='Loud'\n  XMLURL='https://loud.example/f'\n  HTMLURL='https://loud.example/'></OUTLINE></BODY></OPML>`).sites).toEqual([{ feed: "https://loud.example/f", title: "Loud", home: "https://loud.example/" }]);
  });
  it("entities, once or twice escaped, and addresses with an ampersand", () => {
    const r = read(opml(`<outline text="Fern &amp;amp; Ink" xmlUrl="https://a.example/feed?x=1&amp;y=2"/><outline text="Caf&#233; &#x2014; &quot;daily&quot;" xmlUrl="https://b.example/f?a=1&b=2"/><outline text="&lt;b&gt;Bold&lt;/b&gt; claims" xmlUrl="https://c.example/f"/>`));
    expect(r.sites.map((s) => [s.title, s.feed])).toEqual([["Fern & Ink", "https://a.example/feed?x=1&y=2"], ["Café — \"daily\"", "https://b.example/f?a=1&b=2"], ["Bold claims", "https://c.example/f"]]);
  });
  it("each address once, by any spelling, with the first name there is", () => {
    const r = read(opml(`<outline xmlUrl="https://a.example/feed"/><outline text="A" xmlUrl="http://www.a.example/feed/"/><outline text="Again" xmlUrl="feed:https://a.example/feed#top"/>`));
    expect(r.sites).toEqual([{ feed: "https://a.example/feed", title: "A" }]);
  });
  it("leaves out what is not on the web, and says how many", () => {
    const r = read(opml(["file:///etc/passwd", "javascript:alert(1)", "data:text/xml,x", "mailto:me@a.example", "https://me:secret@a.example/f", "ftp://a.example/f", "", "not an address", "https://ok.example/f"].map((u) => `<outline text="x" xmlUrl="${u}"/>`).join("")));
    expect(r.sites.map((s) => s.feed)).toEqual(["https://ok.example/f"]);
    expect(r.unusable).toBe(8);
    expect(read(opml(`<outline text="x" xmlUrl="https://a.example/f" htmlUrl="javascript:alert(1)"/>`)).sites[0]).not.toHaveProperty("home");
  });
  it("a reader that writes the address in url, and links that are not sites", () => {
    const r = read(opml(`<outline type="rss" text="A" url="https://a.example/f"/><outline type="link" text="Just a link" url="https://b.example/page"/><outline text="A note to myself"/>`));
    expect(r).toMatchObject({ unusable: 0, sites: [{ title: "A" }] });
  });
  it("a broken file: tags never closed, no body, comments and a DOCTYPE", () => {
    expect(read(`<!DOCTYPE opml [<!ENTITY x "boom">]><opml><!-- <outline xmlUrl="https://no.example/"/> --><outline text="A &x;" xmlUrl="https://a.example/f"><outline text="B" xmlUrl="https://b.example/f"><outline text="C" xmlUrl="https://c.exam`).sites.map((s) => s.title)).toEqual(["A &x;", "B"]);
  });
  it("names in every script, on one line and without tricks", () => {
    const r = read(opml(`<outline text="மழைக் குறிப்புகள்" xmlUrl="https://மழை.example/f"/><outline text="مدونة\u202e\u200b البحر&#10;x" xmlUrl="https://b.example/f"/><outline text="${"long ".repeat(90)}" xmlUrl="https://c.example/f"/>`));
    expect(r.sites[0]).toEqual({ feed: "https://xn--1lcm4d.example/f", title: "மழைக் குறிப்புகள்" });
    expect(r.sites[1]?.title).toBe("مدونة البحر x");
    expect(r.sites[2]?.title?.length).toBeLessThanOrEqual(120);
  });
  it("the sample the preview uses", () => {
    const r = read(BROUGHT);
    expect([r.sites.length, r.unusable, new Set(r.sites.map((s) => s.folder))]).toEqual([10, 1, new Set(["Making things", "Outdoors", undefined])]);
  });
});

describe("a file that is no list", () => {
  it("says what it is instead", () => {
    expect(problem("  \n")).toBe("There is nothing in this file.");
    expect(problem("Dear diary, 5 < 6")).toBe(NOT_A_LIST);
    expect(problem(`{"sites":["https://a.example"]}`)).toBe(NOT_A_LIST);
    expect(problem(`<bookmarks><a href="https://a.example"/></bookmarks>`)).toBe(NOT_A_LIST);
    expect(problem("<!doctype html><html><body>Hello</body></html>")).toMatch(/^This is a web page/);
    expect(problem(`<rss version="2.0"><channel><title>River</title></channel></rss>`)).toMatch(/^This file holds the posts of one site/);
    expect(problem(`<feed xmlns="http://www.w3.org/2005/Atom"><title>River</title></feed>`)).toMatch(/^This file holds the posts of one site/);
    expect(problem(textOfFile(new Uint8Array([0x50, 0x4b, 3, 4, 0, 0, 200, 9])))).toMatch(/^This is a packed file/);
  });
  it("tells an empty list from one with nothing that can be followed", () => {
    expect(problem(opml(""))).toBe("There are no sites in this file.");
    expect(problem(opml(`<outline text="Folder"/>`))).toBe("There are no sites in this file.");
    expect(problem(opml(`<outline text="x" xmlUrl="file:///x"/>`))).toMatch(/^None of the sites/);
  });
  it("uses no word of the trade", () => {
    for (const p of ["", "x", "<html>", "<rss>", opml(""), opml(`<outline xmlUrl="x:y"/>`), "PK\u0003\u0004"]) expect(problem(p)).not.toMatch(/\b(?:OPML|RSS|feeds?|import|XML)\b/i);
  });
});

describe("letters", () => {
  const text = opml(`<outline text="Café für Дождь" xmlUrl="https://a.example/f"/>`);
  it("reads UTF-8 with and without its mark, and UTF-16", () => {
    for (const bytes of [new TextEncoder().encode(text), new TextEncoder().encode(`\ufeff${text}`), utf16(text), utf16(text, false)]) expect(read(textOfFile(bytes)).sites[0]?.title).toBe("Café für Дождь");
  });
  it("reads an old alphabet by the name the file gives, and by guess without one", () => {
    const latin = (s: string) => new Uint8Array(Buffer.from(s, "latin1"));
    expect(read(textOfFile(latin(opml(`<outline text="Caf\u00e9" xmlUrl="https://a.example/f"/>`).replace("UTF-8", "ISO-8859-1")))).sites[0]?.title).toBe("Café");
    expect(read(textOfFile(latin(`<opml><outline text="Caf\u00e9" xmlUrl="https://a.example/f"/></opml>`))).sites[0]?.title).toBe("Café");
    const sjis = Buffer.concat([Buffer.from(`<?xml version="1.0" encoding="Shift_JIS"?><opml><outline text="`), Buffer.from([0x89, 0x4a]), Buffer.from(`" xmlUrl="https://a.example/f"/></opml>`)]);
    expect(read(textOfFile(new Uint8Array(sjis))).sites[0]?.title).toBe("雨");
  });
  it("never throws on noise", () => {
    let seed = 7;
    const noise = Uint8Array.from({ length: 4000 }, () => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return seed >> 16; });
    for (let i = 0; i < 40; i++) expect(readSiteList(textOfFile(noise.subarray(i * 50)))).toBeTruthy();
  });
});

describe("a hostile file of 5 MB", () => {
  const fill = (s: string) => s.repeat(Math.floor(LIST.bytes / s.length));
  const quick = (text: string) => { const at = performance.now(); const r = readSiteList(text); expect(performance.now() - at).toBeLessThan(3000); return r; };
  it.each(["<outline>", `<outline xmlUrl="https://a.example/f">`, "<!a>", `<a b=">`, "<", "</b>", "&amp", `<a xmlns:x="">`, "<!-- ", "<?x ", "<![CDATA[", `<a ${"b='".repeat(9)}>`])("%s over and over", (s) => { quick(fill(s)); }, 20_000);
  it("many names declared for elements deep inside", () => {
    const deep = Array.from({ length: 90 }, (_, d) => `<a ${Array.from({ length: 99 }, (_, i) => `xmlns:p${d}x${i}="u"`).join(" ")}>`).join("");
    quick(`<opml>${deep}${`<a xmlns:x="">`.repeat(300_000)}`);
  }, 20_000);
  it("shows a thousand sites at most, says so, and refuses what is longer", () => {
    const all = Array.from({ length: 20_000 }, (_, i) => `<outline text="Site ${i}" xmlUrl="https://s${i}.example/f"/>`).join("\n");
    expect(quick(opml(all))).toMatchObject({ cut: true, sites: { length: LIST.sites } });
    expect(problem("x".repeat(LIST.bytes + 1))).toBe(TOO_BIG);
  }, 20_000);
  it("an attribute name of its own makes no difference to an object", () => {
    read(opml(`<outline __proto__="x" constructor="y" xmlns:__proto__="z" text="A" xmlUrl="https://a.example/f"/>`));
    expect(({} as Record<string, unknown>).x).toBeUndefined();
    expect(parseXml(`<a xmlns:toString="u"><b/></a>`).kids).toHaveLength(1);
  });
});

describe("taking the sites along", () => {
  const mine = [
    { title: `Fern & Ink <"quoted">`, feed: "https://fern.example/feed?a=1&b=2", home: "https://fern.example/" },
    { title: "மழைக் குறிப்புகள் 😀", feed: "https://xn--1lcm4d.example/f", home: "https://xn--1lcm4d.example/" },
    { title: "Bad\u0000\ud800\ufffe letters\n\tand lines", feed: "http://b.example/f", home: "" },
  ];
  it("comes back in as it went out", () => {
    const text = writeSiteList(mine, 0), back = read(text);
    expect(back.unusable).toBe(0);
    expect(new Set(back.sites.map((s) => `${s.title}|${s.feed}|${s.home ?? ""}`))).toEqual(new Set([`Fern & Ink <"quoted">|https://fern.example/feed?a=1&b=2|https://fern.example/`, "மழைக் குறிப்புகள் 😀|https://xn--1lcm4d.example/f|https://xn--1lcm4d.example/", "Bad letters and lines|http://b.example/f|"]));
    // Written, read and written again, it is the same file.
    expect(writeSiteList(back.sites.map((s) => ({ title: s.title ?? "", feed: s.feed, home: s.home ?? "" })), 0)).toBe(text);
  });
  it("writes a site that Mini follows by its page as a link other readers pass over, and takes it back", () => {
    const text = writeSiteList([{ title: "Harbour Bakery", feed: "https://harbour.example/news", home: "https://harbour.example/", via: "page" }], 0);
    expect(text).not.toContain("xmlUrl");
    expect(text).toContain('type="link"');
    expect(read(text).sites).toEqual([{ feed: "https://harbour.example/news", title: "Harbour Bakery", home: "https://harbour.example/" }]);
  });
  it("is a file others can read: declared, dated, escaped, and holds nothing but names and addresses", () => {
    const text = writeSiteList(mine, 0);
    expect(text).toMatch(/^<\?xml version="1\.0" encoding="UTF-8"\?>\n<opml version="2\.0">\n {2}<head>/);
    expect(text).toContain("<dateCreated>Thu, 01 Jan 1970 00:00:00 GMT</dateCreated>");
    expect(text).toContain(`xmlUrl="https://fern.example/feed?a=1&amp;b=2"`);
    expect(new Set([...text.matchAll(/ ([a-zA-Z]+)="/g)].map((m) => m[1]))).toEqual(new Set(["version", "encoding", "type", "text", "title", "xmlUrl", "htmlUrl"]));
  });
});
