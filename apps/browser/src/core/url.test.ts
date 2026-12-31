import { describe, expect, it, vi } from "vitest";
import { authHost, displayHost, displayUrl, fieldText, hostOf, normalizeWebUrl, parseCustomSearch, parseInput, searchName, searchUrl, securityOf, unicodeHost, urlKey } from "./url";
import type { CustomSearch } from "./types";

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

  it("keeps the spaces of a file's name in an address on your own server, and searches for words with a slash in them", () => {
    expect(url("localhost:8000/My notes.html")).toBe("http://localhost:8000/My%20notes.html");
    expect(url("localhost/a b/c d?q=e f")).toBe("http://localhost/a%20b/c%20d?q=e%20f");
    expect(url("nas.local/Holiday photos/")).toBe("http://nas.local/Holiday%20photos/");
    expect(url("example.com:8443/a b")).toBe("https://example.com:8443/a%20b");
    for (const s of ["and/or in contracts", "10.0.0.1/24 subnet", "example.com/a b", "localhost not working", "localhost:3000/a\nb", "c:/My files", "note:/ a b"]) expect(parseInput(s).kind, s).toBe("search");
  });

  it("opens names written in other scripts, typed or pasted, also as the xn-- text a page shows", () => {
    expect(url("bücher.de")).toBe("https://xn--bcher-kva.de/");
    expect(url("例え.jp/道")).toBe("https://xn--r8jz45g.jp/%E9%81%93");
    expect(url("пример.рф")).toBe("https://xn--e1afmkfd.xn--p1ai/");
    expect(url("https://пример.рф/новости")).toMatch(/^https:\/\/xn--e1afmkfd\.xn--p1ai\//);
    expect(url("https://xn--e1afmkfd.xn--p1ai/")).toBe("https://xn--e1afmkfd.xn--p1ai/");
    expect(url("例え.中国")).toBe("https://xn--r8jz45g.xn--fiqs8s/");
    expect(normalizeWebUrl("https://пример.рф/")).toBe("https://xn--e1afmkfd.xn--p1ai/");
  });

  it("still searches for words of other scripts that only have the shape of a name", () => {
    for (const s of ["т.е", "см.рис", "привет", "привет.", "“example.com", "hello…world.com", "再见。你好"]) expect(parseInput(s).kind, s).toBe("search");
  });

  it("opens what is written after https:// as an address: a name on your own network, or one with an underscore", () => {
    expect(url("http://intranet/")).toBe("http://intranet/");
    expect(url("https://my_files.example.com/a")).toBe("https://my_files.example.com/a");
    for (const s of ["intranet", "my_file.txt", "https://", "http://123/", "https://?q", "https://a..b/", "https://-/"]) expect(parseInput(s).kind, s).toBe("search");
  });

  it("searches for words, sentences and unknown single labels", () => {
    expect(parseInput("tauri webview memory").kind).toBe("search");
    expect(parseInput("hello").kind).toBe("search");
    expect(parseInput("what is 2.5 times 3").kind).toBe("search");
    expect(parseInput("999.999.999.999").kind).toBe("search");
  });

  it("searches for an email address or a file's name, which no site is behind", () => {
    for (const s of ["ada@example.com", "package.json", "report.PDF", "node.js"]) expect(parseInput(s).kind, s).toBe("search");
    // Said as an address, it is one; and endings that sites do have stay sites.
    expect(url("https://node.js/")).toBe("https://node.js/");
    expect(url("ada@example.com/inbox")).toBe("https://ada@example.com/inbox");
    expect(url("readme.md")).toBe("https://readme.md/");
    expect(url("example.com/package.json")).toBe("https://example.com/package.json");
  });

  it("opens an address copied with a full stop after it or with marks nobody can see", () => {
    expect(url("example.com.")).toBe("https://example.com./");
    expect(url("https://example.com.")).toBe("https://example.com./");
    expect(url("\u200bexample.com\u200b")).toBe("https://example.com/");
    expect(url("\u202ahttps://example.com/a\u202c")).toBe("https://example.com/a");
    for (const s of ["etc.", "example..", "\u200b"]) expect(parseInput(s).kind, s).not.toBe("url");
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

describe("securityOf", () => {
  it("calls only an address of your own network local: an IP address out on the internet over http is not secure", () => {
    for (const h of ["localhost:3000", "127.0.0.1", "10.0.0.1", "172.16.3.4", "192.168.1.20:8080", "[::1]:3000", "[fe80::1]", "[fd12::1]", "nas.local", "devbox"]) expect(securityOf(`http://${h}/`), h).toBe("local");
    for (const h of ["8.8.8.8", "172.32.0.1", "203.0.113.5:8080", "[2606:4700::1111]", "[2606:4700::1111]:8080", "example.com"]) expect(securityOf(`http://${h}/`), h).toBe("insecure");
    expect(url("203.0.113.5:8080")).toBe("http://203.0.113.5:8080/");
    expect(url("[2606:4700::1111]")).toBe("http://[2606:4700::1111]/");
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

/**
 * Runs a check with the native URL, then again in a module loaded with no global URL, as the worker loads it
 * (a fresh module each time, so the second run does not read the first run's parse cache).
 */
async function inBothRuntimes(check: (parse: typeof parseCustomSearch) => void): Promise<void> {
  try {
    vi.resetModules();
    check((await import("./url")).parseCustomSearch);
    vi.resetModules();
    vi.stubGlobal("URL", undefined);
    expect((globalThis as { URL?: unknown }).URL).toBeUndefined();
    check((await import("./url")).parseCustomSearch);
  } finally {
    vi.unstubAllGlobals();
    vi.resetModules();
  }
}

describe("parseCustomSearch", () => {
  const KAGI = "https://kagi.com/search?q=%s";
  it("accepts a valid https template and keeps it as typed", () =>
    inBothRuntimes((parse) => {
      expect(parse("Kagi", KAGI)).toEqual({ name: "Kagi", template: KAGI });
      expect(parse("Kagi", `  ${KAGI}  `)).toEqual({ name: "Kagi", template: KAGI });
    }));
  it("accepts %s in the path, up to three of them, and a numeric port", () =>
    inBothRuntimes((parse) => {
      expect(parse("Find", "https://example.com/find/%s/")?.template).toBe("https://example.com/find/%s/");
      expect(parse("Three", "https://example.com/%s/?a=%s&b=%s")).not.toBeNull();
      expect(parse("Port", "https://example.com:8443/?q=%s")?.template).toBe("https://example.com:8443/?q=%s");
    }));
  it("needs between one and three %s", () => {
    expect(parseCustomSearch("None", "https://example.com/?q=")).toBeNull();
    expect(parseCustomSearch("Four", "https://example.com/%s/%s/%s/%s")).toBeNull();
  });
  it("is https only", () =>
    inBothRuntimes((parse) => {
      for (const a of ["http://kagi.com/?q=%s", "javascript:alert(1)//%s", "data:text/html,%s", "file:///etc/%s", "kagi.com/?q=%s", "//kagi.com/?q=%s"]) {
        expect(parse("X", a)).toBeNull();
      }
    }));
  it("refuses credentials and %s in the host", () =>
    inBothRuntimes((parse) => {
      expect(parse("X", "https://user:pw@kagi.com/?q=%s")).toBeNull();
      expect(parse("X", "https://user@kagi.com/?q=%s")).toBeNull();
      expect(parse("X", "https://%s.example.com/")).toBeNull();
      expect(parse("X", "https://example.com%s/")).toBeNull();
    }));
  it("refuses credentials hidden behind extra slashes", () =>
    inBothRuntimes((parse) => {
      for (const a of ["https:///user:pw@example.com/?q=%s", "https:////example.com/?q=%s", "https:///example.com/?q=%s"]) {
        expect(parse("X", a), a).toBeNull();
      }
    }));
  it("refuses IP, local and one-word hosts", () =>
    inBothRuntimes((parse) => {
      for (const h of ["192.168.1.20", "127.0.0.1:7410", "[::1]", "localhost", "localhost:3000", "box.local", "intranet", "wiki.internal"]) {
        expect(parse("X", `https://${h}/?q=%s`), h).toBeNull();
      }
    }));
  it("refuses a trailing-dot local host", () =>
    inBothRuntimes((parse) => {
      expect(parse("X", "https://localhost./?q=%s")).toBeNull();
      expect(parse("X", "https://foo.localhost./?q=%s")).toBeNull();
    }));
  it("refuses short and hex IP forms", () =>
    inBothRuntimes((parse) => {
      expect(parse("X", "https://127.1/?q=%s")).toBeNull();
      expect(parse("X", "https://0x7f.1/?q=%s")).toBeNull();
      expect(parse("X", "https://2130706433/?q=%s")).toBeNull();
    }));
  it("refuses a port that is not a number", () =>
    inBothRuntimes((parse) => {
      expect(parse("X", "https://example.com:abc/?q=%s")).toBeNull();
      expect(parse("X", "https://example.com:1:2/?q=%s")).toBeNull();
    }));
  it("refuses a port that is empty, zero or past 65535", () =>
    inBothRuntimes((parse) => {
      for (const port of ["99999", "65536", "0", "000000", ""]) {
        expect(parse("X", `https://example.com:${port}/?q=%s`), port).toBeNull();
        expect(parse("X", `https://example.com:${port}/%s`), port).toBeNull();
      }
      expect(parse("X", "https://example.com:65535/%s")).not.toBeNull();
      expect(parse("X", "https://example.com:1/%s")).not.toBeNull();
    }));
  it("refuses a host with characters a name cannot have, or a percent-encoded one", () =>
    inBothRuntimes((parse) => {
      for (const h of ["ex<ample.com", "a|b.com", "[a.b]", "ex%61mple.com", "ex!ample.com", "ex'ample.com", "a^b.com", "a..b.com", ".example.com", "exa mple.com"]) {
        expect(parse("X", `https://${h}/?q=%s`), h).toBeNull();
        expect(parse("X", `https://${h}/%s`), h).toBeNull();
      }
    }));
  it("refuses full-width and other non-ASCII hosts that fold to an IP or local name", () =>
    inBothRuntimes((parse) => {
      for (const h of ["１２７.０.０.１", "ｌｏｃａｌｈｏｓｔ", "ｌｏｃａｌｈｏｓｔ.local", "127。0。0。1", "bücher.de"]) {
        expect(parse("X", `https://${h}/?q=%s`), h).toBeNull();
        expect(parse("X", `https://${h}/%s`), h).toBeNull();
      }
    }));
  it("still accepts a trailing-dot public host and a punycode TLD", () =>
    inBothRuntimes((parse) => {
      expect(parse("Dot", "https://example.com./?q=%s")).not.toBeNull();
      expect(parse("Ru", "https://yandex.xn--p1ai/?q=%s")).not.toBeNull();
    }));
  it("refuses a fragment, spaces, a backslash and an address over 500 characters", () => {
    expect(parseCustomSearch("X", "https://example.com/?q=%s#top")).toBeNull();
    expect(parseCustomSearch("X", "https://example.com/?q=%s&x=a b")).toBeNull();
    expect(parseCustomSearch("X", "https://example.com\\evil.com/?q=%s")).toBeNull();
    expect(parseCustomSearch("X", `https://example.com/?q=%s&pad=${"a".repeat(600)}`)).toBeNull();
  });
  it("gives null for a name or address that is not text", () => {
    expect(parseCustomSearch("X", undefined)).toBeNull();
    expect(parseCustomSearch("X", 5)).toBeNull();
    expect(parseCustomSearch("X", { template: "https://kagi.com/?q=%s" })).toBeNull();
    expect(parseCustomSearch(undefined, "https://kagi.com/?q=%s")).toBeNull();
    expect(parseCustomSearch(7, "https://kagi.com/?q=%s")).toBeNull();
  });
  it("names the engine after its host (no www, no port) when the name is empty", () =>
    inBothRuntimes((parse) => {
      expect(parse("", "https://www.ecosia.org/search?q=%s")?.name).toBe("ecosia.org");
      expect(parse("   ", "https://search.example.com:8443/?q=%s")?.name).toBe("search.example.com");
    }));
  it("trims a padded name and turns control characters into spaces", () => {
    expect(parseCustomSearch("  Brave  ", "https://search.brave.com/search?q=%s")?.name).toBe("Brave");
    expect(parseCustomSearch("A\u0000B\n", "https://example.com/?q=%s")?.name).toBe("A B");
  });
  it("cuts a long name to 40 characters without splitting an emoji", () => {
    expect(parseCustomSearch("n".repeat(60), KAGI)?.name).toBe("n".repeat(40));
    const cut = parseCustomSearch("😀".repeat(60), KAGI)?.name ?? "";
    expect(Array.from(cut)).toHaveLength(40);
    expect(cut).toBe("😀".repeat(40));
  });
});

describe("custom engines in searchUrl, searchName and parseInput", () => {
  const custom = parseCustomSearch("Kagi", "https://kagi.com/search?q=%s") as CustomSearch;
  it("encodes with plain encodeURIComponent (spaces are %20)", () => {
    expect(searchUrl("tauri vs electron & c++", custom)).toBe("https://kagi.com/search?q=tauri%20vs%20electron%20%26%20c%2B%2B");
    expect(searchUrl("a#b 100%", custom)).toBe("https://kagi.com/search?q=a%23b%20100%25");
    expect(searchUrl("日本語", custom)).toBe(`https://kagi.com/search?q=${encodeURIComponent("日本語")}`);
  });
  it("replaces every %s and reads $ and %s in the query as text", () => {
    const twice = parseCustomSearch("Twice", "https://example.com/%s/?q=%s") as CustomSearch;
    expect(searchUrl("a b", twice)).toBe("https://example.com/a%20b/?q=a%20b");
    expect(searchUrl("$& %s $1", custom)).toBe("https://kagi.com/search?q=%24%26%20%25s%20%241");
  });
  it("keeps + for spaces on the built-in engines", () => {
    expect(searchUrl("a b", "google")).toBe("https://www.google.com/search?q=a+b");
    expect(searchUrl("a b", "bing")).toBe("https://www.bing.com/search?q=a+b");
    expect(searchUrl("a b")).toBe("https://duckduckgo.com/?q=a+b");
  });
  it("names the engine", () => {
    expect(searchName(custom)).toBe("Kagi");
    expect(searchName("google")).toBe("Google");
    expect(searchName("bing")).toBe("Bing");
    expect(searchName("duckduckgo")).toBe("DuckDuckGo");
    expect(searchName("web" as never)).toBe("the web");
  });
  it("searches through the custom engine", () => {
    expect(parseInput("cats", custom)).toEqual({ kind: "search", url: "https://kagi.com/search?q=cats", query: "cats" });
    expect(parseInput("javascript:alert(1)", custom).kind).toBe("search");
  });
  it("lets a typed address and an internal page win over search", () => {
    expect(parseInput("example.com", custom)).toEqual({ kind: "url", url: "https://example.com/" });
    expect(parseInput("localhost:3000", custom)).toEqual({ kind: "url", url: "http://localhost:3000/" });
    expect(parseInput("https://x.dev", custom)).toEqual({ kind: "url", url: "https://x.dev/" });
    expect(parseInput("mini://history", custom).kind).toBe("internal");
  });
});
