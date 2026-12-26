// Where a list of posts goes on: only what the site itself names, on its own site, and nothing that is a post.
import { describe, expect, it } from "vitest";
import { nextOfFeed, nextOfPage } from "./next";

const AT = "https://notes.example/blog", posts = ["https://notes.example/blog/letter-2", "https://notes.example/2"];
const page = (html: string, o: { at?: string; first?: string; n?: number } = {}) => nextOfPage(`<html><head></head><body>${html}</body></html>`, o.at ?? AT, { first: o.first ?? o.at ?? AT, n: o.n ?? 2, posts });
const feed = (text: string, o: { at?: string; first?: string; n?: number } = {}) => nextOfFeed(text, o.at ?? `${AT}/feed`, { first: o.first ?? o.at ?? `${AT}/feed`, n: o.n ?? 2, posts });

describe("the page behind a page", () => {
  it("is the one that is called the next, in the head or by a link", () => {
    expect(page(`<link rel="next" href="/blog?page=2">`)).toBe(`${AT}?page=2`);
    expect(page(`<a class="older" rel="nofollow next" href="/blog/from/2026-12-01">Earlier</a>`)).toBe(`${AT}/from/2026-12-01`);
  });
  it("is the one with the next number, however the site writes it", () => {
    for (const to of ["/blog/page/2/", "/blog/2", "/blog?page=2", "/blog/?sort=new&paged=2", "/blog/page-2", "?page=1"]) expect([to, page(`<nav><a href="/blog">1</a><a href="${to}">2</a><a href="/blog/page/9">9</a></nav>`)]).toEqual([to, new URL(to, AT).href]);
    expect(page(`<a href="/blog/page/2" aria-label="Next page"><svg></svg></a>`)).toBe(`${AT}/page/2`);
    expect(page(`<a href="/blog/page/1">1</a><a href="/blog/page/3">3</a>`, { at: `${AT}/page/2`, first: AT, n: 3 })).toBe(`${AT}/page/3`);
    expect(page(`<a href="/page/2/">2</a>`, { at: "https://notes.example/index.html" })).toBe("https://notes.example/page/2/");
  });
  it("is what is behind “Older posts”", () => {
    expect(page(`<a class="blog-pager-older-link" href="/search?updated-max=2026-12-01&amp;max-results=7">Older Posts</a>`)).toBe("https://notes.example/search?updated-max=2026-12-01&max-results=7");
  });
  it("is none that is another site, a post, another list, or only a button", () => {
    for (const html of [
      `<link rel="next" href="https://other.example/blog/page/2">`, `<link rel="next" href="http://192.168.1.4/blog/page/2">`, `<a rel="next" href="/blog/letter-2">Next</a>`, `<a href="/2">2</a>`,
      `<a href="/shop/page/2">2</a>`, `<a href="/blog/page/3">3</a>`, `<a href="/blog/2026">2026</a>`, `<a href="/blog/letter-2">2</a>`, `<a href="#">2</a>`, `<a href="javascript:more()">Next</a>`, `<a href="/tour">Next</a>`, `<button>Load more</button>`,
    ]) expect([html, page(html)]).toEqual([html, undefined]);
  });
});

describe("the part behind a feed", () => {
  const rss = (head: string, tail = "") => `<?xml version="1.0"?><rss xmlns:atom="http://www.w3.org/2005/Atom"><channel><title>N</title>${head}<item><title>a</title><atom:link rel="next" href="/a/2"/></item><item><title>b</title></item>${tail}</channel></rss>`;
  it("is what the feed names", () => {
    expect(feed(rss(`<atom:link rel="self" href="/blog/feed"/><atom:link href="/blog/feed?after=9&amp;n=20" rel="next"/>`))).toBe(`${AT}/feed?after=9&n=20`);
    expect(feed(rss("", `<atom:link rel='next' href='${AT}/feed/2'/>`))).toBe(`${AT}/feed/2`);
    expect(feed(`<feed xmlns="http://www.w3.org/2005/Atom"><link rel="prev-archive" href="/2026/11.atom"/><entry><title>a</title></entry></feed>`)).toBe("https://notes.example/2026/11.atom");
    expect(feed(`{"version":"https://jsonfeed.org/version/1.1","next_url":"${AT}/feed.json?page=2","items":[]}`)).toBe(`${AT}/feed.json?page=2`);
  });
  it("is the next page of a feed that says WordPress made it", () => {
    const made = rss("<generator>https://wordpress.org/?v=6.8.1</generator>");
    expect(feed(made, { at: `${AT}/feed/` })).toBe(`${AT}/feed/?paged=2`);
    expect(feed(made, { at: `${AT}/feed/?paged=2`, first: `${AT}/feed/`, n: 3 })).toBe(`${AT}/feed/?paged=3`);
    expect(feed(made, { at: "https://notes.example/?feed=rss2" })).toBe("https://notes.example/?feed=rss2&paged=2");
  });
  it("is none when the feed names none, another site, or only a post does", () => {
    for (const text of [rss(""), rss(`<generator>https://other.example/</generator>`), rss(`<atom:link rel="next" href="https://other.example/feed?page=2"/>`), `{"next_url":"https://other.example/2","items":[]}`, `{"items":`]) expect([text, feed(text)]).toEqual([text, undefined]);
  });
});
