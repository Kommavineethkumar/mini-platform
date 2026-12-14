import { describe, expect, it } from "vitest";
import { authHost, displayHost, displayUrl, fieldText, hostOf, normalizeWebUrl, parseInput, searchUrl, unicodeHost, urlKey } from "./url";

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

describe("unicodeHost / displayHost (international names shown safely)", () => {
  // The address bar of a page the way the engine reports it: already punycoded.
  const wire = (name: string) => new URL(`https://${name}`).hostname;

  it("returns every ASCII host unchanged", () => {
    for (const h of ["example.com", "localhost:3000", "127.0.0.1", "[::1]:3000", "v2.tauri.app", "a-b.example.co.uk:8443", ""]) {
      expect(unicodeHost(h)).toBe(h);
    }
  });

  it("shows the Unicode form of an ordinary name", () => {
    expect(wire("bücher.de")).toBe("xn--bcher-kva.de");
    expect(unicodeHost("xn--bcher-kva.de")).toBe("bücher.de");
    expect(unicodeHost("xn--mnchen-3ya.de")).toBe("münchen.de");
    expect(unicodeHost("xn--strae-oqa.de")).toBe("straße.de");
    expect(unicodeHost("xn--pda.dk")).toBe("ø.dk");
    expect(unicodeHost(wire("пример.com"))).toBe("пример.com");
    expect(unicodeHost(wire("ελληνικά.gr"))).toBe("ελληνικά.gr");
    expect(unicodeHost(wire("日本語.jp"))).toBe("日本語.jp");
  });

  it("keeps the port", () => {
    expect(unicodeHost("xn--bcher-kva.de:8443")).toBe("bücher.de:8443");
  });

  it("keeps the xn-- form when scripts are mixed", () => {
    expect(wire("аpple.com")).toBe("xn--pple-43d.com");
    expect(unicodeHost("xn--pple-43d.com")).toBe("xn--pple-43d.com");
  });

  it("keeps the xn-- form for a label made only of Latin look-alikes", () => {
    expect(unicodeHost(wire("аррӏе.com"))).toBe("xn--80ak6aa92e.com");
    expect(unicodeHost(wire("ѕсоре.com"))).toBe("xn--e1argc3h.com");
    expect(unicodeHost(wire("οοο.gr"))).toBe("xn--0xaaa.gr");
  });

  it("shows Japanese and Korean names that mix Han with kana or Hangul", () => {
    expect(unicodeHost(wire("ひらがな漢字.jp"))).toBe("ひらがな漢字.jp");
    expect(unicodeHost(wire("漢字カタカナ.jp"))).toBe("漢字カタカナ.jp");
    expect(unicodeHost(wire("한국어漢字.kr"))).toBe("한국어漢字.kr");
    expect(unicodeHost(wire("日本語한.com"))).toBe("日本語한.com");
  });

  it("keeps the xn-- form when Han, kana, Hangul or Latin are mixed outside those pairs", () => {
    expect(wire("日本a.jp")).toBe("xn--a-jn6bt1b.jp");
    expect(unicodeHost("xn--a-jn6bt1b.jp")).toBe("xn--a-jn6bt1b.jp");
    expect(unicodeHost(wire("ひらがな한국어.com"))).toBe("xn--v8j0cwa6g5527epp4at5w.com");
  });

  it("shows a Cyrillic or Greek label that has a letter no Latin letter resembles", () => {
    expect(unicodeHost(wire("аб.com"))).toBe("аб.com");
    expect(unicodeHost(wire("аоб.com"))).toBe("аоб.com");
    expect(unicodeHost(wire("οοβ.gr"))).toBe("οοβ.gr");
  });

  it("keeps the xn-- form when Cyrillic and Greek are mixed", () => {
    expect(unicodeHost(wire("аα.com"))).toBe("xn--mxa7w.com");
  });

  it("keeps the xn-- form for Latin-script look-alikes", () => {
    for (const name of ["ɡoogle.com", "ıphone.com", "ɑpple.com", "ȷoin.com"]) {
      const host = wire(name);
      expect(host.startsWith("xn--"), name).toBe(true);
      expect(unicodeHost(host), name).toBe(host);
    }
  });

  it("decodes only the safe labels of a mixed host", () => {
    expect(unicodeHost("www.xn--bcher-kva.xn--pple-43d.com")).toBe("www.bücher.xn--pple-43d.com");
  });

  it("returns bad input unchanged and never throws", () => {
    const bad = [
      "xn--", "xn--a", "xn--zzzzzzzzzzzzzzzzzzzzzzzz", `xn--${"a".repeat(70)}`,
      "xn--a\u0001b-joa", // a control character
      "xn--ab-yka6192a", // a zero-width space
      "xn--ab-yka6503a", // a right-to-left override
      "xn--ab_c-3ra", // an underscore
      "xn--google-", "xn--abc-", // decode to plain ASCII
      "xn--bucher-xyd", // not in NFC
      "xn--Bcher-kva", // not lower case
      "xn--bü-kva", // a non-basic character before the last hyphen
    ];
    for (const h of bad) expect(unicodeHost(h), h).toBe(h);
  });

  it("displayHost is the host of an address, without www", () => {
    expect(displayHost("https://www.xn--bcher-kva.de/x")).toBe("bücher.de");
    expect(displayHost("not a url")).toBe("");
    for (const u of ["mini://history", "https://www.github.com/mini","http://localhost:3000/a", "https://127.0.0.1:7410/", "https://example.com"]) {
      expect(displayHost(u), u).toBe(hostOf(u));
    }
  });

  it("the address chip shows the Unicode host, or the xn-- host for a mixed one", () => {
    expect(fieldText("https://bücher.de/x")).toBe("bücher.de");
    expect(fieldText("https://аpple.com/")).toBe("xn--pple-43d.com");
    expect(fieldText("https://github.com/mini")).toBe("github.com");
  });
});
