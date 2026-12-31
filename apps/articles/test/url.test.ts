import { describe, expect, it } from "vitest";
import { asAddress } from "../src/ui/address";
import { absolute, addressKey, siteOf, typedAddress, withoutTracking } from "../src/core/url";

describe("addresses without the URL class", () => {
  it("agrees with the URL class on ordinary links", () => {
    const base = "https://example.com/blog/2025/post.html?x=1#top";
    for (const ref of ["https://a.example/b?c=d#e", "HTTP://A.example", "//cdn.example/x.png", "/feed", "feed.xml", "../up", "../../../../far", "./here/", "?page=2", "#part", "a/../b", "/a/./b/..", "/with space", "/caf\u00e9?q=\u00fc", "https://b\u00fccher.example/", "https://\u4f8b\u3048.\u30c6\u30b9\u30c8/", "https://a.example:443/", "https://a.example:8443/x", "/50%", "/%7Eme", "  /trim  ", "/a|b"]) {
      const real = new URL(ref, base).href.replace("/50%", "/50%25").replace("a|b", "a%7Cb");
      expect(absolute(ref, base), ref).toBe(real);
    }
    expect(absolute("", base)).toBe(base.replace("#top", ""));
  });

  it("keeps out everything that is not the web, or pretends to be another site", () => {
    for (const ref of ["javascript:alert(1)", " java\nscript:alert(1)", "data:text/html,x", "mailto:a@b.example", "file:///etc/passwd", "ftp://a.example/", "https://good.example@evil.example/", "https://good.example\\@evil.example/", "https://", "https:///x", "https://a b.example/", "https://-.example/", "https://a.example:99x/", "http:a.example", `https://a.example/${"x".repeat(5000)}`]) expect(absolute(ref, undefined), ref).toBeUndefined();
    expect(absolute("/x")).toBeUndefined();
    expect(absolute(undefined, "https://a.example/")).toBeUndefined();
  });

  it("reads what a person types", () => {
    expect(typedAddress("example.com")).toEqual({ url: "https://example.com/", assumed: true });
    expect(typedAddress("  www.Example.com/Blog ")?.url).toBe("https://www.example.com/Blog");
    expect(typedAddress("example.com:8080/x")?.url).toBe("https://example.com:8080/x");
    expect(typedAddress("<https://a.example/x>")).toEqual({ url: "https://a.example/x", assumed: false });
    expect(typedAddress("feed://a.example/rss")?.url).toBe("https://a.example/rss");
    expect(typedAddress("feed:https://a.example/rss")?.url).toBe("https://a.example/rss");
    for (const bad of ["", "  ", "hello", "two words.com", "mailto:me@a.example", "javascript:alert(1)", "/path", ".com", "a.", "file:///x.y"]) expect(typedAddress(bad), bad).toBeUndefined();
  });

  it("keeps a bracket that belongs to the address, and finds the one address in what was pasted", () => {
    const wiki = "https://en.wikipedia.org/wiki/Mercury_(planet)";
    for (const t of [wiki, `(${wiki})`, `<${wiki}>`, `“${wiki}”`, `Mercury ${wiki}`, `[Mercury](${wiki})`, `See ${wiki}.`, `${wiki},`, `(see ${wiki})`]) { expect(typedAddress(t)?.url, t).toBe(wiki); expect(asAddress(t), t).toBe(wiki); }
    for (const t of ["https://a.example/1 https://a.example/2", "a title with no address", "[Title](page.html)"]) { expect(typedAddress(t), t).toBeUndefined(); expect(asAddress(t), t).toBeNull(); }
  });

  it("knows the same page by one key", () => {
    const key = addressKey("https://www.example.com/a/?utm_source=x");
    for (const u of ["http://example.com/a", "https://example.com/a/#c", "https://www.example.com/a?utm_medium=y&fbclid=1"]) expect(addressKey(u), u).toBe(key);
    expect(addressKey("https://example.com/a?id=2")).not.toBe(key);
    expect(withoutTracking("https://a.example/x?utm_source=1&id=2&gclid=3#y")).toBe("https://a.example/x?id=2#y");
    expect(siteOf("https://www.a.example/x")).toBe("a.example");
  });
});
