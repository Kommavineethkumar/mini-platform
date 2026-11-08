import { describe, expect, it } from "vitest";
import { authHost, displayUrl, normalizeWebUrl, parseInput, searchUrl, urlKey } from "./url";

const url = (s: string) => { const p = parseInput(s); return p.kind === "url" ? p.url : p.kind; };

describe("parseInput", () => {
  it("empty input is empty", () => expect(parseInput("   ").kind).toBe("empty"));

  it("treats bare domains as https URLs", () => {
    expect(url("example.com")).toBe("https://example.com/");
    expect(url("docs.rs/serde/latest")).toBe("https://docs.rs/serde/latest");
    expect(url("EXAMPLE.org/Path?q=1")).toBe("https://example.org/Path?q=1");
  });

  it("keeps explicit http(s) schemes", () => {
    expect(url("http://example.com")).toBe("http://example.com/");
    expect(url("https://v2.tauri.app/start")).toBe("https://v2.tauri.app/start");
  });

  it("treats localhost and host:port as local http URLs", () => {
    expect(url("localhost:3000")).toBe("http://localhost:3000/");
    expect(url("localhost")).toBe("http://localhost/");
    expect(url("localhost:8080/app?x=1")).toBe("http://localhost:8080/app?x=1");
    expect(url("127.0.0.1:7410")).toBe("http://127.0.0.1:7410/");
    expect(url("192.168.1.20")).toBe("http://192.168.1.20/");
    expect(url("[::1]:3000")).toBe("http://[::1]:3000/");
    expect(url("devbox:8080")).toBe("http://devbox:8080/");
    expect(url("myapp.local")).toBe("http://myapp.local/");
  });

  it("searches for words, sentences and unknown single labels", () => {
    expect(parseInput("tauri webview memory").kind).toBe("search");
    expect(parseInput("hello").kind).toBe("search");
    expect(parseInput("what is 2.5 times 3").kind).toBe("search");
    expect(parseInput("999.999.999.999").kind).toBe("search");
  });

  it("does not navigate to dangerous or unsupported schemes", () => {
    for (const s of ["javascript:alert(1)", "data:text/html,<b>x</b>", "file:///etc/passwd", "vbscript:x", "mailto:a@b.co", "about:blank"]) {
      expect(parseInput(s).kind, s).toBe("search");
    }
  });

  it("recognises internal pages", () => {
    expect(parseInput("mini://history")).toEqual({ kind: "internal", url: "mini://history", page: "history" });
    expect(parseInput("MINI://bookmarks").kind).toBe("internal");
    expect(parseInput("mini://nope").kind).toBe("search");
  });

  it("builds search URLs per engine with encoding", () => {
    const p = parseInput("tauri vs electron & c++", "google");
    expect(p).toMatchObject({ kind: "search", url: "https://www.google.com/search?q=tauri+vs+electron+%26+c%2B%2B" });
    expect(searchUrl("a b", "bing")).toBe("https://www.bing.com/search?q=a+b");
    expect(searchUrl("a b")).toBe("https://duckduckgo.com/?q=a+b");
  });
});

describe("helpers", () => {
  it("displayUrl and urlKey drop scheme, www and trailing slash", () => {
    expect(displayUrl("https://www.github.com/mini/pull/18/")).toBe("github.com/mini/pull/18");
    expect(urlKey("HTTP://www.Example.com/a/#frag")).toBe(urlKey("https://example.com/a"));
  });
  it("normalizeWebUrl only accepts web URLs", () => {
    expect(normalizeWebUrl("example.com")).toBe("https://example.com/");
    expect(normalizeWebUrl("two words")).toBeNull();
    expect(normalizeWebUrl("javascript:1")).toBeNull();
  });
});

describe("without a global URL (worker runtime)", () => {
  it("parses and normalises the same way", async () => {
    const { vi } = await import("vitest");
    vi.stubGlobal("URL", undefined);
    try {
      expect(url("example.com")).toBe("https://example.com/");
      expect(url("EXAMPLE.org/Path?q=1")).toBe("https://example.org/Path?q=1");
      expect(url("localhost:3000")).toBe("http://localhost:3000/");
      expect(url("http://127.0.0.1:7410/a#frag")).toBe("http://127.0.0.1:7410/a#frag");
      expect(url("tauri vs electron")).toBe("search");
      expect(normalizeWebUrl("javascript:1")).toBeNull();
      expect(displayUrl("https://www.github.com/mini/pull/18/")).toBe("github.com/mini/pull/18");
      expect(urlKey("HTTP://www.Example.com/a/#frag")).toBe(urlKey("https://example.com/a"));
    } finally { vi.unstubAllGlobals(); }
  });
});

describe("authHost (the `host` of vault/fill for an HTTP-auth prompt, CONTRACT § 3)", () => {
  it("is the prompt's host without its port, in lower case", () => {
    expect(authHost("Staging.Example:8443")).toBe("staging.example");
    expect(authHost("staging.example")).toBe("staging.example");
    expect(authHost("[::1]:3000")).toBe("[::1]");
  });
});
