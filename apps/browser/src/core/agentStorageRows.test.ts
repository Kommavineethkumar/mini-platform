import { describe, expect, it } from "vitest";
import { agentSiteOf, agentStorageLine, entryCount, PREVIEW_MAX, previewOf, rowsOf, savedWords, usageWords } from "./agentStorageRows";

describe("previewOf", () => {
  it("shows text as it is and anything else as one line of JSON", () => {
    expect(previewOf("hello\n  world")).toBe("hello world");
    expect(previewOf({ items: [1, 2] })).toBe('{"items":[1,2]}');
    expect(previewOf(null)).toBe("null");
    expect(previewOf("   ")).toBe("(empty text)");
  });
  it("cuts a long value with an ellipsis and keeps it to one length", () => {
    const out = previewOf("x".repeat(1000));
    expect(out).toHaveLength(PREVIEW_MAX);
    expect(out.endsWith("…")).toBe(true);
  });
});

describe("rowsOf", () => {
  const store = {
    site: { b: { value: 1, at: 20 }, a: { value: "text", at: 10 } },
    pages: { "/z": { k: { value: [1], at: 30 } }, "/cart": { k: { value: { n: 1 }, at: 40 } } },
  };
  it("lists whole-site entries first, then each page by path, each by key, with scope words, size, time and preview", () => {
    const rows = rowsOf(store);
    expect(rows.map((r) => [r.scope, r.path, r.key])).toEqual([["site", "", "a"], ["site", "", "b"], ["page", "/cart", "k"], ["page", "/z", "k"]]);
    expect(rows[0]).toMatchObject({ scopeWords: "Whole site", bytes: 6, at: 10, preview: "text" });
    expect(rows[2]).toMatchObject({ scopeWords: "This page", preview: '{"n":1}' });
  });
  it("gives every row its own steady id, even when a site key and a page key match", () => {
    const ids = rowsOf(store).map((r) => r.id);
    expect(new Set(ids).size).toBe(ids.length);
    expect(rowsOf(store).map((r) => r.id)).toEqual(ids);
  });
  it("counts entries, pages included, and is empty for an empty store", () => {
    expect(entryCount(store)).toBe(4);
    expect(rowsOf({ site: {}, pages: {} })).toEqual([]);
    expect(entryCount({ site: {}, pages: {} })).toBe(0);
  });
});

describe("words", () => {
  it("names the figure and its room in plain sizes", () => {
    expect(usageWords(3 * 1024, 512 * 1024)).toBe("3 kB of 512 kB used");
    expect(agentStorageLine(2048, 2)).toBe("Agent storage: 2 kB (2 entries)");
    expect(agentStorageLine(40, 1)).toBe("Agent storage: 40 bytes (1 entry)");
  });
  it("says when something was saved", () => {
    const now = Date.UTC(2026, 11, 14, 12, 0, 0);
    expect(savedWords(now - 5_000, now)).toBe("just now");
    expect(savedWords(now - 60_000, now)).toBe("1 minute ago");
    expect(savedWords(now - 5 * 3_600_000, now)).toBe("5 hours ago");
    expect(savedWords(now - 3 * 86_400_000, now)).toBe("3 days ago");
    expect(savedWords(Date.UTC(2026, 9, 1), now)).toMatch(/2026/);
    expect(savedWords(now + 10_000, now)).toBe("just now");
  });
});

describe("agentSiteOf", () => {
  it("names the site of a web page, with its port and path", () => {
    expect(agentSiteOf({ url: "https://shop.example:8443/cart?x=1#f" })).toEqual({ kind: "site", origin: "https://shop.example:8443", host: "shop.example:8443", path: "/cart" });
  });
  it("has no site for a private tab, a built-in page, a file or nothing", () => {
    expect(agentSiteOf({ url: "https://shop.example/", private: true })).toEqual({ kind: "private" });
    for (const url of ["mini://newtab", "file:///a.html", "about:blank", "not a url", ""]) expect(agentSiteOf({ url }), url).toEqual({ kind: "not-web" });
    expect(agentSiteOf(null)).toEqual({ kind: "not-web" });
  });
});
