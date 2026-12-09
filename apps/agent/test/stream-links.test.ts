// Stream's link cards: every http(s) address outside code, and the cited page, with the host and a known title. No fetching.
import { describe, expect, it } from "vitest";
import { hostOf, linkCards, MAX_CARDS, safeHttpUrl } from "../src/core/stream/links";

describe("stream link cards", () => {
  it("accepts http and https only", () => {
    expect(safeHttpUrl("https://example.com/a?b=1")).toBe("https://example.com/a?b=1");
    expect(safeHttpUrl("http://example.com")).toBe("http://example.com");
    for (const bad of ["javascript:alert(1)", "data:text/html,x", "file:///etc/passwd", "/relative", "mailto:a@b.c", "https://", "https://ex ample.com", 42, null]) {
      expect(safeHttpUrl(bad)).toBeNull();
    }
  });

  it("names the host without www or a port", () => {
    expect(hostOf("https://www.Example.com:8080/x")).toBe("example.com");
    expect(hostOf("https://news.ycombinator.com/item?id=1")).toBe("news.ycombinator.com");
  });

  it("finds bare addresses and trims the punctuation that ends a sentence", () => {
    expect(linkCards("Read https://example.com/a. Then (see https://b.org/x).")).toEqual([
      { url: "https://example.com/a", host: "example.com" },
      { url: "https://b.org/x", host: "b.org" },
    ]);
    expect(linkCards("wiki https://en.wikipedia.org/wiki/Foo_(bar) yes")[0]?.url).toBe("https://en.wikipedia.org/wiki/Foo_(bar)");
  });

  it("takes a markdown link's text as the title, and shows each address once", () => {
    expect(linkCards("[A good read](https://blog.example.com/post) and https://blog.example.com/post again")).toEqual([
      { url: "https://blog.example.com/post", host: "blog.example.com", title: "A good read" },
    ]);
  });

  it("puts the cited page first with its title", () => {
    const cards = linkCards("see https://other.net", { url: "https://www.site.com/page", title: "The page" });
    expect(cards).toEqual([
      { url: "https://www.site.com/page", host: "site.com", title: "The page" },
      { url: "https://other.net", host: "other.net" },
    ]);
  });

  it("skips code and unsafe links", () => {
    expect(linkCards("```\nhttps://in.code\n```\n`https://span.code` [x](javascript:alert(1))")).toEqual([]);
  });

  it("shows at most a few cards", () => {
    const text = Array.from({ length: MAX_CARDS + 3 }, (_, i) => `https://s${i}.example.com`).join(" ");
    expect(linkCards(text)).toHaveLength(MAX_CARDS);
  });
});
