import { describe, expect, it } from "vitest";
import { expandQuicklink, matchQuicklinks, parseQuicklinks, QUICKLINK_TITLE_MAX, QUICKLINK_URL_MAX, safeUrl } from "./quicklinks";

const LINKS = parseQuicklinks([
  { title: "GitHub", url: "https://github.com/search?q={query}", icon: "code" },
  { title: "gh", url: "https://github.com/{query}" },
  { title: "Docs", url: "https://docs.example.com/?q={query}&lang=en" },
  { title: "Status page", url: "https://status.example.com" },
]);

describe("parseQuicklinks", () => {
  it("keeps well-formed web links and drops the rest", () => {
    const got = parseQuicklinks([
      { title: " Mail ", url: "mailto:me@example.com" },
      { title: "Bad", url: "javascript:alert(1)" },
      { title: "", url: "https://x.test" },
      { title: "Data", url: "data:text/html,hi" },
      "nope", null, { title: "File", url: "file:///etc/passwd" },
      { title: "Ok", url: "https://ok.test", icon: 4 },
    ]);
    expect(got).toEqual([{ title: "Mail", url: "mailto:me@example.com" }, { title: "Ok", url: "https://ok.test" }]);
    expect(parseQuicklinks({})).toEqual([]);
    expect(parseQuicklinks(undefined)).toEqual([]);
  });
  it("keeps to the host's limits: a short name, an address of at most 2048 characters, a short icon name", () => {
    const base = "https://x.test/";
    const fits = `${base}${"a".repeat(QUICKLINK_URL_MAX - base.length)}`;
    const got = parseQuicklinks([
      { title: "n".repeat(QUICKLINK_TITLE_MAX + 5), url: fits, icon: "i".repeat(65) },
      { title: "Long", url: `${fits}a` },
    ]);
    expect(got).toEqual([{ title: "n".repeat(QUICKLINK_TITLE_MAX), url: fits }]);
    expect(parseQuicklinks(Array.from({ length: 60 }, (_, i) => ({ title: `L${i}`, url: base })))).toHaveLength(50);
  });
  it("safeUrl allows only http, https and mailto", () => {
    expect(safeUrl("HTTPS://a.b")).toBe(true);
    expect(safeUrl("ftp://a.b")).toBe(false);
  });
});

describe("expandQuicklink", () => {
  it("URL-encodes the query into every placeholder", () => {
    expect(expandQuicklink("https://x.test/?q={query}&again={query}", " a b&c ")).toBe("https://x.test/?q=a%20b%26c&again=a%20b%26c");
  });
});

describe("matchQuicklinks", () => {
  it("uses the words after a link's name as its query", () => {
    const m = matchQuicklinks(LINKS, "gh preactjs/signals");
    expect(m[0]).toMatchObject({ link: { title: "gh" }, query: "preactjs/signals", url: "https://github.com/preactjs%2Fsignals" });
    expect(matchQuicklinks(LINKS, "git signals")[0]).toMatchObject({ link: { title: "GitHub" }, query: "signals" });
  });
  it("matches a name prefix and multi-word names", () => {
    expect(matchQuicklinks(LINKS, "doc sdk")[0]).toMatchObject({ link: { title: "Docs" }, query: "sdk", url: "https://docs.example.com/?q=sdk&lang=en" });
    expect(matchQuicklinks(LINKS, "status page")[0]).toMatchObject({ link: { title: "Status page" }, query: "", needsQuery: false });
  });
  it("marks a search link with no query yet", () => {
    expect(matchQuicklinks(LINKS, "docs")[0]).toMatchObject({ needsQuery: true, query: "" });
  });
  it("never adds words to a link without {query}", () => {
    expect(matchQuicklinks(LINKS, "status other words").some((m) => m.link.title === "Status page")).toBe(false);
  });
  it("returns nothing for an empty or unrelated query", () => {
    expect(matchQuicklinks(LINKS, "")).toEqual([]);
    expect(matchQuicklinks(LINKS, "zzz")).toEqual([]);
  });
});
