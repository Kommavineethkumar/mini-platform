import { afterEach, describe, expect, it, vi } from "vitest";
import { parseInput, parseUrl, securityOf } from "./url";

describe("parseUrl edge cases", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("only reuses short web addresses without credentials, queries or fragments", () => {
    let parses = 0;
    vi.stubGlobal("URL", class extends URL {
      constructor(raw: string) {
        parses++;
        super(raw);
      }
    });
    const web = "https://cache.example/page";
    for (const raw of [
      web, "https://[invalid", "data:text/plain,private", "https://User:Pass@cache.example/",
      `${web}?token=private`, `${web}#private`, web + "x".repeat(2048), web + "文".repeat(200),
    ]) {
      parses = 0;
      parseUrl(raw);
      parseUrl(raw);
      expect(parses, raw).toBe(raw === web ? 1 : 2);
    }
  });
  it("preserves case in credentials when the worker has no URL constructor", () => {
    vi.stubGlobal("URL", undefined);
    expect(parseUrl("https://Member:SeCrEt@EXAMPLE.test:8443/Path")).toMatchObject({
      host: "example.test:8443", href: "https://Member:SeCrEt@example.test:8443/Path",
    });
  });
  it("returns null for non-URLs", () => {
    expect(parseUrl("not a url")).toBeNull();
    expect(parseUrl("")).toBeNull();
  });
  it("lowercases the host and reads the pathname", () => {
    expect(parseUrl("https://EXAMPLE.com/a")).toMatchObject({ host: "example.com", pathname: "/a" });
  });
});

describe("parseInput edge cases", () => {
  it("never navigates to blocked schemes", () => {
    for (const t of ["javascript:alert(1)", "data:text/html,x", "vbscript:x"]) {
      expect(parseInput(t, "duckduckgo").kind).not.toBe("url");
    }
  });
  it("treats whitespace-only input as empty", () => {
    expect(parseInput("   ", "duckduckgo").kind).toBe("empty");
  });
  it("searches multi-word text and encodes the query", () => {
    const r = parseInput("a b&c", "duckduckgo");
    expect(r.kind).toBe("search");
    expect(JSON.stringify(r)).toContain(encodeURIComponent("a b&c").replace(/%20/g, "+"));
  });
});

describe("securityOf edge cases", () => {
  it("does not call plain http on a remote host secure", () => {
    expect(securityOf("http://example.com/")).not.toBe("secure");
    expect(securityOf("https://example.com/")).toBe("secure");
  });
});

it.each([
  ["https://docs.example/Quarterly plan", "https://docs.example/Quarterly%20plan"],
  ["http://localhost:3000/view?filter=Open items", "http://localhost:3000/view?filter=Open%20items"],
  ["https://example.test/handbook#Quick start", "https://example.test/handbook#Quick%20start"],
])("opens a pasted HTTP address containing spaces directly instead of searching: %s", (input, expected) => {
  expect(parseInput(input)).toEqual({ kind: "url", url: expected });
});

it("continues searching prose containing an address, not treating it as a destination", () => {
  expect(parseInput("read https://docs.example/Quarterly plan").kind).toBe("search");
  expect(parseInput("https://docs.example use the quarterly plan").kind).toBe("search");
});
