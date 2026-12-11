// Kin, a page saved to Notes: the capture names the tab it came from, by id only (core/kinCited.ts).
import { describe, expect, it } from "vitest";
import { citedPageOf, citedTabOf } from "./kinCited";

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
