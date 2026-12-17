import { describe, expect, it } from "vitest";
import { classifyFailure, parseResults, registrableHost, unwrapRedirect, type RawSearchPage } from "./searchResults";

const page = (host: string, candidates: { title: string; href: string; snippet?: string }[], text = ""): RawSearchPage => ({
  host,
  candidates: candidates.map((c) => ({ snippet: "", ...c })),
  text,
});

describe("parseResults", () => {
  it("keeps page order, de-duplicates by address and applies the limit", () => {
    const raw = page("duckduckgo.com", [
      { title: "One", href: "https://one.example/a", snippet: "first" },
      { title: "Two", href: "https://two.example/", snippet: "second" },
      { title: "One again", href: "https://one.example/a#top", snippet: "same address" },
      { title: "Three", href: "https://three.example/", snippet: "third" },
    ]);
    expect(parseResults(raw, 10).map((r) => r.title)).toEqual(["One", "Two", "Three"]);
    expect(parseResults(raw, 2).map((r) => r.url)).toEqual(["https://one.example/a", "https://two.example/"]);
    expect(parseResults(raw, 10)[0]).toEqual({ title: "One", url: "https://one.example/a", snippet: "first" });
  });

  it("unwraps google /url?q= and duckduckgo /l/?uddg= redirects", () => {
    const g = page("www.google.com", [{ title: "G", href: "https://www.google.com/url?q=https%3A%2F%2Fa.example%2Fx%3Fy%3D1&sa=U" }]);
    expect(parseResults(g, 10)[0]!.url).toBe("https://a.example/x?y=1");
    const d = page("duckduckgo.com", [{ title: "D", href: "https://duckduckgo.com/l/?uddg=https%3A%2F%2Fb.example%2Fp&rut=abc" }]);
    expect(parseResults(d, 10)[0]!.url).toBe("https://b.example/p");
    expect(unwrapRedirect("https://www.google.com/url?q=javascript%3Aalert(1)")).toBe("https://www.google.com/url?q=javascript%3Aalert(1)");
  });

  it("decodes a bing ck/a address and keeps the engine address when it cannot decode", () => {
    const target = "https://c.example/page?q=1";
    const b64 = btoa(target).replace(/=+$/, "").replace(/\+/g, "-").replace(/\//g, "_");
    const ok = page("www.bing.com", [{ title: "B", href: `https://www.bing.com/ck/a?!&&p=zz&u=a1${b64}&ntb=1` }]);
    expect(parseResults(ok, 10)[0]!.url).toBe(target);
    const bad = page("www.bing.com", [{ title: "B", href: "https://www.bing.com/ck/a?!&&p=zz&u=a1%%%&ntb=1" }]);
    expect(parseResults(bad, 10)[0]!.url).toBe("https://www.bing.com/ck/a?!&&p=zz&u=a1%%%&ntb=1");
    const notWeb = page("www.bing.com", [{ title: "B", href: `https://www.bing.com/ck/a?u=a1${btoa("javascript:alert(1)")}` }]);
    expect(parseResults(notWeb, 10)[0]!.url).toContain("https://www.bing.com/ck/a");
  });

  it("drops the engine's own links and non-http(s) addresses", () => {
    const raw = page("www.google.com", [
      { title: "Own", href: "https://www.google.com/search?q=more" },
      { title: "Maps", href: "https://maps.google.com/" },
      { title: "Script", href: "javascript:alert(1)" },
      { title: "Data", href: "data:text/html,hi" },
      { title: "Cred", href: "https://user:pw@evil.example/" },
      { title: "Long", href: `https://long.example/${"a".repeat(2100)}` },
      { title: "Bad", href: "not a url" },
      { title: "Good", href: "https://good.example/" },
    ]);
    expect(parseResults(raw, 10).map((r) => r.title)).toEqual(["Good"]);
  });

  it("cuts title to 200 and snippet to 300 and strips bidi and zero-width characters", () => {
    const raw = page("duckduckgo.com", [
      { title: `a\u202Eb\u200Bc ${"t".repeat(400)}`, href: "https://a.example/", snippet: `x\u2066y\uFEFFz ${"s".repeat(500)}` },
    ]);
    const [r] = parseResults(raw, 10);
    expect(r!.title.startsWith("abc ")).toBe(true);
    expect(r!.title).toHaveLength(200);
    expect(r!.title.endsWith("…")).toBe(true);
    expect(r!.snippet.startsWith("xyz ")).toBe(true);
    expect(r!.snippet).toHaveLength(300);
    expect(r!.snippet.endsWith("…")).toBe(true);
    expect(r!.title).not.toMatch(/[\u202E\u200B]/);
  });

  it("keeps a snippet that repeats the title short and drops results without a title", () => {
    const raw = page("duckduckgo.com", [
      { title: "   ", href: "https://blank.example/" },
      { title: "Fine", href: "https://fine.example/", snippet: "  many   spaces\n here " },
    ]);
    expect(parseResults(raw, 10)).toEqual([{ title: "Fine", url: "https://fine.example/", snippet: "many spaces here" }]);
  });

  it("returns nothing for a malformed page", () => {
    expect(parseResults(null, 10)).toEqual([]);
    expect(parseResults({ host: "x", candidates: "no", text: "" } as never, 10)).toEqual([]);
  });
});

describe("registrableHost", () => {
  it("keeps the last two labels, three under a short country suffix", () => {
    expect(registrableHost("www.google.com")).toBe("google.com");
    expect(registrableHost("duckduckgo.com")).toBe("duckduckgo.com");
    expect(registrableHost("search.example.co.uk")).toBe("example.co.uk");
    expect(registrableHost("localhost")).toBe("localhost");
  });
});

describe("classifyFailure", () => {
  it("tells blocked, no_results and unreadable apart", () => {
    expect(classifyFailure(page("www.google.com", [], "Our systems have detected unusual traffic from your computer network."))).toBe("blocked");
    expect(classifyFailure(page("duckduckgo.com", [], "Please verify you are a human to continue"))).toBe("blocked");
    expect(classifyFailure(page("www.bing.com", [], "Before you continue to Google"))).toBe("blocked");
    expect(classifyFailure(page("duckduckgo.com", [], "No results found for qzxv."))).toBe("no_results");
    expect(classifyFailure(null)).toBe("unreadable");
    expect(classifyFailure(undefined)).toBe("unreadable");
    expect(classifyFailure({} as never)).toBe("unreadable");
    expect(classifyFailure(page("", [], "text"))).toBe("unreadable");
  });
});
