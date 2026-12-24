import { afterEach, describe, expect, it } from "vitest";
import { FEED_LINKS_SCRIPT, likelyHasFeed, siteFeed } from "./articleFeed";

afterEach(() => { document.head.innerHTML = ""; });
const inPage = (head: string) => { document.head.innerHTML = head; return siteFeed(new Function(`return ${FEED_LINKS_SCRIPT}`)()); };

describe("the feed a page names", () => {
  it.each(["application/rss+xml", "application/atom+xml; charset=utf-8", "application/feed+json"])("reads %s", (type) => {
    expect(inPage(`<link rel="alternate" type="${type}" href="https://a.example/feed">`)).toBe("https://a.example/feed");
  });
  it("passes over a comments feed, other alternates and other addresses", () => {
    expect(inPage(`<link rel="alternate" type="application/rss+xml" title="Comments Feed" href="https://a.example/comments/feed/">
      <link rel="alternate" type="application/json" href="https://a.example/wp-json/posts/1">
      <link rel="alternate" hreflang="fr" href="https://a.example/fr">
      <link rel="self" type="application/rss+xml" href="https://a.example/no">
      <link rel="alternate" type="application/rss+xml" href="javascript:alert(1)">
      <link rel="home alternate" type="application/atom+xml" href="https://a.example/atom.xml">`)).toBe("https://a.example/atom.xml");
    expect(inPage("")).toBeNull();
  });
  it("takes nothing from a malformed answer", () => {
    for (const raw of [null, "x", {}, { feeds: "x" }, { feeds: [null, 3, { url: 4 }, { url: `https://a.example/${"x".repeat(5000)}` }] }]) expect(siteFeed(raw)).toBeNull();
  });
});

describe("likelyHasFeed", () => {
  it.each(["https://someone.substack.com/p/hello", "https://blog.a.example/", "https://a.example/blog/hello", "https://a.example/en/news", "https://a.example/2026/12/hello", "https://a.example/feed.xml"])("yes: %s", (u) => { expect(likelyHasFeed(u)).toBe(true); });
  it.each(["https://a.example/", "https://mail.a.example/inbox", "https://a.example/newsletter-settings", "https://notsubstack.com/", "https://a.example/?q=/blog/", "mini://newtab", "file:///blog/x"])("no: %s", (u) => { expect(likelyHasFeed(u)).toBe(false); });
});
