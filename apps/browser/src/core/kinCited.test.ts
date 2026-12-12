// Kin, a page saved to Notes: the capture names the tab it came from, by id only (core/kinCited.ts).
import { describe, expect, it } from "vitest";
import { citedHighlightsOf, citedPageOf, citedTabOf } from "./kinCited";

describe("which tab a capture to Notes names", () => {
  it("names an ordinary tab by its own id", () => {
    expect(citedTabOf({ id: "t7", private: false, agent: false })).toBe("t7");
  });

  it("never a private tab, a tab an agent drives or an empty id", () => {
    expect(citedTabOf({ id: "t7", private: true, agent: false })).toBeUndefined();
    expect(citedTabOf({ id: "t7", private: false, agent: true })).toBeUndefined();
    expect(citedTabOf({ id: "  ", private: false, agent: false })).toBeUndefined();
  });
});

describe("which page a capture to Notes names beside the tab", () => {
  const tab = (url: string, o: { private?: boolean; agent?: boolean } = {}) => ({ id: "t7", url, private: false, agent: false, ...o });
  it("names an ordinary web page by origin and path, never its query, fragment or user info", () => {
    expect(citedPageOf(tab("https://example.com/a/b?q=secret#top"))).toBe("https://example.com/a/b");
    expect(citedPageOf(tab("http://Example.com"))).toBe("http://example.com/");
    expect(citedPageOf(tab("https://user:pw@example.com/a"))).toBeUndefined();
  });
  it("never for a private tab, a tab an agent drives, or a page that is not on the web", () => {
    expect(citedPageOf(tab("https://example.com/a", { private: true }))).toBeUndefined();
    expect(citedPageOf(tab("https://example.com/a", { agent: true }))).toBeUndefined();
    expect(citedPageOf(tab("file:///Users/me/a.html"))).toBeUndefined();
    expect(citedPageOf(tab("about:blank"))).toBeUndefined();
    expect(citedPageOf(tab("not a url"))).toBeUndefined();
    expect(citedPageOf(tab(`https://example.com/${"a".repeat(3000)}`))).toBeUndefined();
  });
});

describe("citedHighlightsOf", () => {
  const page = "https://news.example/a?x=1";
  const tab = (url: string, o: { id?: string; private?: boolean; agent?: boolean } = {}) => ({ id: "t1", url, private: false, agent: false, ...o });
  it("names the tab in front and its page while the tab still shows the page the highlights were kept on", () => {
    const t = tab("https://news.example/a?x=1#p");
    expect(citedPageOf(t)).toBe("https://news.example/a");
    expect(citedHighlightsOf(t, page)).toEqual({ kinFrom: "t1", kinPage: "https://news.example/a" });
  });
  it("names neither without a tab, for a private or agent-driven tab or a private page", () => {
    expect(citedHighlightsOf(undefined, page)).toEqual({});
    expect(citedHighlightsOf(tab(page, { private: true }), page)).toEqual({});
    expect(citedHighlightsOf(tab(page, { agent: true }), page)).toEqual({});
    expect(citedHighlightsOf(tab(page), page, true)).toEqual({});
    expect(citedHighlightsOf(tab(page, { id: "  " }), page)).toEqual({});
    expect(citedHighlightsOf(tab(page, { id: "" }), page)).toEqual({});
  });
  it("names neither once the tab is on another page", () => {
    expect(citedHighlightsOf(tab("https://news.example/b?x=1"), page)).toEqual({});
    expect(citedHighlightsOf(tab("https://news.example/a?x=2"), page)).toEqual({});
  });
  it("names neither for a page not on the web, with user info, or over the cap", () => {
    for (const u of ["file:///x", "about:blank", "https://u:p@h/x", `https://example.com/${"a".repeat(3000)}`]) {
      expect(citedHighlightsOf(tab(u), u)).toEqual({});
    }
  });
});
