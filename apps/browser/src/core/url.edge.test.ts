import { describe, expect, it } from "vitest";
import { parseInput, parseUrl, securityOf } from "./url";

describe("parseUrl edge cases", () => {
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
