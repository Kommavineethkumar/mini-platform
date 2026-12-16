import { describe, expect, it } from "vitest";
import { PASTE_MAX, pasteAndGo } from "./omnibox";
import { parseInput } from "./url";

const go = (clip: string, engine: "duckduckgo" | "google" = "duckduckgo") => {
  const p = pasteAndGo(clip, engine);
  if (p.kind !== "go") throw new Error(`expected an address to open, got ${p.kind}`);
  return p.url;
};
const search = (q: string, engine: "duckduckgo" | "google" = "duckduckgo") => {
  const p = parseInput(q, engine);
  if (p.kind !== "search") throw new Error("the sample is not a search");
  return p.url;
};

describe("pasteAndGo", () => {
  it("opens a pasted address the way the same text typed would", () => {
    expect(pasteAndGo("  https://example.com/a \n", "duckduckgo")).toEqual({ kind: "go", url: "https://example.com/a" });
  });

  it("gives a bare host https and localhost http", () => {
    expect(go("example.com")).toBe("https://example.com/");
    expect(go("localhost:3000")).toBe("http://localhost:3000/");
  });

  it("turns words into a search on the chosen engine", () => {
    expect(go("what is rust", "duckduckgo")).toBe(search("what is rust", "duckduckgo"));
    expect(go("what is rust", "google")).toBe(search("what is rust", "google"));
    expect(go("what is rust", "google")).not.toBe(go("what is rust", "duckduckgo"));
  });

  it("never returns a blocked or unbrowsable scheme as the address to open", () => {
    for (const s of ["javascript:alert(1)", "data:text/html,<b>x</b>", "file:///etc/passwd", "mailto:a@b.co"]) {
      expect(go(s)).toBe(search(s));
    }
  });

  it("does not join line breaks or tabs: they make a search, as when typed", () => {
    for (const s of ["https://a.com/x\nhttps://b.com/y", "https://a.com/x\nsome words", "https://a.com/x\tmore", "https://a.com/x\r\nhttps://b.com/y"]) {
      expect(go(s)).toBe(search(s.trim()));
      expect(parseInput(s.trim()).kind).toBe("search");
    }
  });

  it("keeps plain spaces after an explicit address as %20, like typing", () => {
    expect(go("https://example.com/a b")).toBe("https://example.com/a%20b");
  });

  it("says empty for empty and whitespace-only text", () => {
    expect(pasteAndGo("", "duckduckgo")).toEqual({ kind: "empty" });
    expect(pasteAndGo(" \n\t  ", "duckduckgo")).toEqual({ kind: "empty" });
  });

  it("opens a very long address, up to the limit, and refuses beyond it", () => {
    const long = `https://example.com/signin?next=${"a".repeat(5000)}`;
    expect(go(long)).toBe(long);
    const edge = `https://example.com/${"a".repeat(PASTE_MAX - "https://example.com/".length)}`;
    expect(edge.length).toBe(PASTE_MAX);
    expect(pasteAndGo(edge, "duckduckgo").kind).toBe("go");
    expect(pasteAndGo(`${edge}a`, "duckduckgo")).toEqual({ kind: "long" });
    expect(pasteAndGo("x".repeat(10 * 1024 * 1024), "duckduckgo")).toEqual({ kind: "long" });
  });

  it("reads @tabs as plain words and mini:// as the internal page, like typing", () => {
    expect(go("@tabs foo")).toBe(search("@tabs foo"));
    const page = parseInput("mini://history");
    expect(page.kind).toBe("internal");
    expect(go("mini://history")).toBe(page.kind === "internal" ? page.url : "");
  });

  it("has one parser: the result equals parseInput on the trimmed text", () => {
    const samples = [
      "example.com", "  example.com  ", "https://example.com/a?b=1#c", "http://localhost:8080/x", "what is the weather", "a\nb", "https://a.com\nhttps://b.com",
      "line one\n\nline two", "x\ty", "javascript:void(0)", "DATA:text/plain,hi", "mailto:a@b.co", "192.168.0.1:8080/x", "mini://settings", "https://example.com/a b c", "ftp://files.example.com",
    ];
    for (const s of samples) {
      const p = parseInput(s.trim(), "duckduckgo");
      expect(pasteAndGo(s, "duckduckgo")).toEqual(p.kind === "empty" ? { kind: "empty" } : { kind: "go", url: p.url });
    }
  });
});
