import { describe, expect, it, vi } from "vitest";
import { pageBookmarked, pageSavedForLater, plainAddress } from "./happened";


describe("what Recipes is told", () => {
  it("a page is its address, title and folder, and nothing else", () => {
    expect(pageBookmarked({ url: "https://example.com/a", title: "  A\n page ", folder: "Travel" })).toEqual({ event: "browser.bookmarked", payload: { url: "https://example.com/a", title: "A page", folder: "Travel" } });
    expect(pageSavedForLater({ url: "https://example.com/a", title: "" })).toEqual({ event: "browser.readlater.saved", payload: { url: "https://example.com/a" } });
  });
  it("never one from a private tab, and never one that is no web page", () => {
    expect(pageBookmarked({ url: "https://example.com/", title: "x", private: true })).toBeNull();
    expect(pageSavedForLater({ url: "https://example.com/", title: "x", private: true })).toBeNull();
    for (const url of ["mini://newtab", "file:///etc/passwd", "about:blank", "", `https://example.com/${"x".repeat(2000)}`]) expect(pageBookmarked({ url, title: "x" }), url.slice(0, 20)).toBeNull();
  });
  it("an address goes without the name and password in it", () => {
    expect(plainAddress("https://me:secret@example.com/a?b#c")).toBe("https://example.com/a?b#c");
    expect(plainAddress("https://example.com/a?b#c")).toBe("https://example.com/a?b#c");
  });
  it("works in the worker too, which has no URL", () => {
    vi.stubGlobal("URL", undefined);
    try { expect(pageBookmarked({ url: "https://me:secret@example.com/a?b", title: "A" })?.payload.url).toBe("https://example.com/a?b"); } finally { vi.unstubAllGlobals(); }
  });
});
