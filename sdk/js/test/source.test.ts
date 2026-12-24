import { describe, expect, it } from "vitest";
import { parseSource, SOURCE_LIMITS, sourceKey, sourceLabel, sourceOpenLabel, sourceUrl, sourceView } from "../src/source";

describe("sourceUrl", () => {
  it("keeps the page and the query it needs, and drops what can carry a session or a campaign", () => {
    expect(sourceUrl("https://www.youtube.com/watch?v=abc&utm_source=x&access_token=t#comments")).toBe("https://www.youtube.com/watch?v=abc");
    expect(sourceUrl("https://ada:pw@example.org/a?sid=1")).toBe("https://example.org/a");
    expect(sourceUrl("https://s3.example.com/f.pdf?X-Amz-Signature=abc&X-Amz-Credential=c")).toBe("https://s3.example.com/f.pdf");
  });
  it("refuses anything that is not a web page", () => {
    for (const bad of ["javascript:alert(1)", "file:///etc/passwd", "mini://history", "", "nope", 4, null, `https://a.b/${"x".repeat(3000)}`]) expect(sourceUrl(bad)).toBeNull();
  });
});

describe("parseSource", () => {
  it("keeps only the known fields, cut to size", () => {
    expect(parseSource({ kind: "page", url: "https://example.org/a", title: " A\npage ", quote: "one\u200b  two", tabId: "t1", private: false }))
      .toEqual({ kind: "page", url: "https://example.org/a", title: "A page", quote: "one two" });
    const long = parseSource({ kind: "page", url: "https://example.org/a", quote: "word ".repeat(400) });
    expect(long?.quote?.length).toBeLessThanOrEqual(SOURCE_LIMITS.quote);
    expect(long?.quote?.endsWith("word")).toBe(true);
  });
  it("reads a PDF by a path inside the workspace, and drops a page that is not one", () => {
    expect(parseSource({ kind: "document", path: "papers/a.pdf", page: 12 })).toEqual({ kind: "document", path: "papers/a.pdf", page: 12 });
    for (const page of [0, -1, 1.5, "3", Number.NaN, 1e9]) expect(parseSource({ kind: "document", path: "a.pdf", page })).toEqual({ kind: "document", path: "a.pdf" });
    for (const path of ["../a.pdf", "x/../../a.pdf", "a\nb.pdf", "", 3]) expect(parseSource({ kind: "document", path })).toBeNull();
    expect(parseSource({ kind: "document", path: "notes..final.pdf" })?.kind).toBe("document");
  });
  it("is null for a place it cannot name", () => {
    for (const bad of [null, "x", {}, { kind: "tab", id: "t" }, { kind: "note" }, { kind: "chat", id: "a\nb" }, { kind: "page", url: "mini://x" }]) expect(parseSource(bad)).toBeNull();
  });
});

describe("the way back", () => {
  it("opens each kind in its own app, at the passage when the words are known", () => {
    expect(sourceView({ kind: "page", url: "https://e.org/a", quote: "q" })).toEqual({ app: "dev.mini.browser", view: "main", slot: "pane", params: { url: "https://e.org/a", quote: "q" } });
    expect(sourceView({ kind: "document", path: "a.pdf", page: 3, title: "A", quote: "q" }).params).toEqual({ path: "a.pdf", page: 3, quote: "q" });
    expect(sourceView({ kind: "note", id: "n1", title: "N" }).params).toEqual({ noteId: "n1" });
    expect(sourceView({ kind: "chat", id: "c1" }).params).toEqual({ conversationId: "c1" });
  });
  it("names a source without an id or a whole address", () => {
    expect(sourceLabel({ kind: "page", url: "https://www.example.org/a/b?c=1", title: "Tides" })).toBe("Tides · example.org");
    expect(sourceLabel({ kind: "document", path: "papers/tides.pdf", page: 3 })).toBe("tides.pdf, p. 3");
    expect(sourceLabel({ kind: "note", id: "n_1" })).toBe("A note");
    expect(sourceOpenLabel({ kind: "document", path: "a.pdf", page: 3 })).toBe("Open in Reader · p. 3");
  });
  it("lists one page, or one PDF, once", () => {
    expect(sourceKey({ kind: "page", url: "http://www.example.org/a/" })).toBe(sourceKey({ kind: "page", url: "https://example.org/a", quote: "x" }));
    expect(sourceKey({ kind: "document", path: "a.pdf", page: 1 })).toBe(sourceKey({ kind: "document", path: "a.pdf", page: 9 }));
  });
});
