import { describe, expect, it } from "vitest";
import { addBookmark, emptyBookmarks } from "./bookmarks";
import { cursorAt, keptAboutPage, offsetOf, openAt, parseAddress, plain, samePage, sameSite } from "./kept";
import type { Bookmark, BookmarksState } from "./types";

function must<T>(value: T | null | undefined, what = "value"): T {
  if (value == null) throw new Error(`expected ${what}`);
  return value;
}

const addr = (u: string) => {
  const a = parseAddress(u);
  if (!a) throw new Error(`not an address: ${u}`);
  return a;
};
const same = (a: string, b: string) => samePage(addr(a), addr(b));

describe("parseAddress (Notes' rules)", () => {
  it("normalises scheme and host case, default ports, trailing slashes and the fragment", () => {
    expect(addr("HTTPS://GitHub.COM:443/mini/x/#top")).toMatchObject({ origin: "https://github.com", path: "/mini/x", key: "https://github.com/mini/x", query: "" });
    expect(addr("http://example.com:80")).toMatchObject({ origin: "http://example.com", path: "/" });
    expect(addr("http://example.com:8080/a")).toMatchObject({ origin: "http://example.com:8080", authority: "example.com:8080" });
    expect(addr("https://example.com./a%2fb")).toMatchObject({ origin: "https://example.com", path: "/a%2Fb" });
  });
  it("drops tracking parameters and sorts the rest of the query", () => {
    expect(addr("https://a.example/p?b=2&utm_source=x&a=1&fbclid=z").query).toBe("a=1&b=2");
  });
  it("refuses anything that is not a plain http(s) address", () => {
    for (const bad of [
      "javascript:alert(1)", "data:text/html,<b>x</b>", "file:///etc/passwd", "mini://bookmarks", "about:blank", "ftp://a.example/",
      "https://github.com@evil.example/", "https://user:pw@github.com/", "https:// a.example/", "https://a.example/\u0000", "https://a.example\\@b.example/",
      "https://a.example:port/", "https:///path", "", `https://a.example/${"x".repeat(2100)}`, 42, null,
    ]) expect(parseAddress(bad), String(bad).slice(0, 40)).toBeNull();
  });
});

describe("the same page", () => {
  it("matches on origin and path, ignoring the fragment, case of scheme and host, default ports and a trailing slash", () => {
    expect(same("https://github.com/mini/x", "HTTPS://GITHUB.com:443/mini/x/#readme")).toBe(true);
    expect(same("https://github.com/mini/x", "https://github.com/mini/X")).toBe(false); // the path's case is kept
    expect(same("https://github.com/mini/x", "http://github.com/mini/x")).toBe(false); // http is another origin
    expect(same("https://github.com/mini/x", "https://www.github.com/mini/x")).toBe(false); // www. is another host
    expect(same("https://github.com/mini/x", "https://github.com:8443/mini/x")).toBe(false);
  });
  it("treats the query: equal, or absent on either side, is the same page", () => {
    expect(same("https://y.example/watch?v=a", "https://y.example/watch?v=a")).toBe(true);
    expect(same("https://y.example/watch?v=a", "https://y.example/watch?v=b")).toBe(false);
    expect(same("https://y.example/watch?v=a", "https://y.example/watch")).toBe(true);
    expect(same("https://y.example/watch", "https://y.example/watch?v=b")).toBe(true);
    expect(same("https://y.example/watch?v=a&t=1", "https://y.example/watch?t=1&v=a&utm_medium=mail")).toBe(true);
  });
  it("never matches a look-alike host or an address inside a query", () => {
    expect(same("https://github.com/x", "https://github.com.evil.example/x")).toBe(false);
    expect(sameSite(addr("https://github.com/x"), addr("https://github.com.evil.example/x"))).toBe(false);
    expect(sameSite(addr("https://github.com/x"), addr("https://evilgithub.com/x"))).toBe(false);
    expect(same("https://github.com/x", "https://evil.example/?u=https://github.com/x")).toBe(false);
    expect(sameSite(addr("https://github.com/x"), addr("https://evil.example/?u=https://github.com/x"))).toBe(false);
    expect(same("https://evil.example/x", "https://evil.example/x?u=https://github.com/x")).toBe(true); // that page, with a query
  });
});

describe("plain text and open", () => {
  it("folds a title to one line of plain text within the limit", () => {
    expect(plain("  Two\nlines\tand\u0007bell‮ ", 200)).toBe("Two lines and bell");
    const long = plain("a".repeat(500), 200);
    expect(long).toHaveLength(200);
    expect(long.endsWith("…")).toBe(true);
    expect(plain(`${"a".repeat(198)}😀😀`, 200)).not.toMatch(/[\ud800-\udbff]…$/);
    expect(plain(undefined, 10)).toBe("");
  });
  it("opens only a plain http(s) address that fits in 1 KB of params", () => {
    expect(openAt("https://a.example/p?q=1")).toEqual({ view: "main", params: { url: "https://a.example/p?q=1" } });
    expect(openAt("javascript:alert(1)")).toBeNull();
    expect(openAt("https://github.com@evil.example/")).toBeNull();
    expect(openAt(`https://a.example/${"x".repeat(1010)}`)).toBeNull();
  });
});

describe("cursors", () => {
  it("round-trip, and anything else is not one", () => {
    expect(offsetOf(cursorAt(50))).toBe(50);
    for (const bad of ["", "50", "k1.", "k1.-1", "k1.0", "k2.1a", "k1.zzzzzzzzz"]) expect(offsetOf(bad), bad).toBeNull();
  });
});

describe("a bookmark saved from a private tab", () => {
  it("is marked when new, and the mark stays when the address is saved again", () => {
    let s = addBookmark(emptyBookmarks(), { id: "b1", url: "https://p.example/", title: "P", at: 1, private: true });
    expect(s.items[0]).toMatchObject({ id: "b1", private: true });
    s = addBookmark(s, { id: "b2", url: "https://p.example/", title: "P again", at: 2 });
    expect(s.items).toHaveLength(1);
    expect(s.items[0]).toMatchObject({ title: "P again", private: true });
    const open = addBookmark(emptyBookmarks(), { id: "b3", url: "https://o.example/", title: "O", at: 1 });
    expect("private" in must(open.items[0], "a row")).toBe(false);
  });
  it("is never a kept row, even about its own page", () => {
    const items: Bookmark[] = [
      { id: "p", url: "https://p.example/a", title: "PRIVATE-MARKER", folder: null, addedAt: 5, private: true },
      { id: "o", url: "https://p.example/b", title: "Open", folder: null, addedAt: 4 },
    ];
    const out = keptAboutPage({ bookmarks: { folders: [], items } as BookmarksState }, "https://p.example/a", 10);
    expect(JSON.stringify(out)).not.toContain("PRIVATE-MARKER");
    expect(out.sections.map((s) => s.id)).toEqual(["site-bookmarks"]);
  });
});

describe("a highlight's row opens at the passage", () => {
  it("carries the words, cut at a word with nothing added, so the page can be searched for them", () => {
    expect(openAt("https://a.example/p", "  the\nwords  ")).toEqual({ view: "main", params: { url: "https://a.example/p", quote: "the words" } });
    const quote = String(openAt("https://a.example/p", "word ".repeat(200))?.params?.quote);
    expect(quote.length).toBeLessThanOrEqual(300);
    expect(quote.endsWith("word")).toBe(true);
  });
  it("gives up words before the address when both do not fit in 1 KB, and never opens what is not a web page", () => {
    const long = `https://a.example/${"x".repeat(850)}`;
    const some = openAt(long, "\u6f22".repeat(300));
    expect(String(some?.params?.quote).length).toBeGreaterThan(10);
    expect(new TextEncoder().encode(JSON.stringify(some?.params)).length).toBeLessThanOrEqual(1024);
    expect(openAt(`https://a.example/${"x".repeat(990)}`, "some words here")).toEqual({ view: "main", params: { url: `https://a.example/${"x".repeat(990)}` } });
    expect(openAt("file:///etc/passwd", "root")).toBeNull();
  });
});
