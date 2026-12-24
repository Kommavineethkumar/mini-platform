import { describe, expect, it } from "vitest";
import { markdownWithSource, passageLink, quoteWithSource, sourceMarkdown, textDirective } from "./copySource";

const page = { url: "https://docs.example/bulk?page=2&utm_source=mail&token=abc#top", title: "Bulk [API]" };

describe("copy with source", () => {
  it("ends the quote with the page's title and clean address, in the line Notes reads as a source", () => {
    const r = quoteWithSource("Every line ends\nwith a newline.\n\nMax 5 MB", page);
    expect(r.text).toBe("> Every line ends\n> with a newline.\n>\n> Max 5 MB\n\n> — Source: [Bulk (API)](https://docs.example/bulk?page=2)");
    expect(r.html).toBe('<blockquote><p>Every line ends<br>with a newline.</p><p>Max 5 MB</p></blockquote><p>Source: <a href="https://docs.example/bulk?page=2">Bulk [API]</a></p>');
  });
  it("never lets the page's words become markup", () => {
    const r = quoteWithSource('<img src=x onerror="a()">', { url: "https://a.example/?q=%22", title: "<b>T</b>" });
    expect(r.html).not.toMatch(/<img|<b>/);
  });
  it("names a page without a title by its site, keeps round brackets out of the address, and says nothing for a page that is not on the web", () => {
    expect(sourceMarkdown({ url: "https://www.a.example/wiki/X_(y)" })).toBe("> — Source: [a.example](https://www.a.example/wiki/X_%28y%29)");
    expect(sourceMarkdown({ url: "mini://history", title: "History" })).toBe("");
    expect(markdownWithSource("> a", { url: "file:///etc/passwd" })).toBe("> a");
  });
});

describe("a link to the passage", () => {
  it("names a short quote whole, encoding what the directive gives a meaning", () => {
    expect(textDirective("  a-b, c & d\u00a0e  ")).toBe("a%2Db%2C%20c%20%26%20d%20e");
    expect(passageLink(page.url, "Max 5 MB")).toBe("https://docs.example/bulk?page=2#:~:text=Max%205%20MB");
  });
  it("names a long quote by its first and last words", () => {
    const long = "The quick brown fox jumps over the lazy dog while the very long sentence keeps going on and on until it, finally, ends-here today.";
    expect(textDirective(long)).toBe("The%20quick%20brown%20fox%20jumps,until%20it%2C%20finally%2C%20ends%2Dhere%20today.");
  });
  it("goes by the ends when the words run over more than one block, however short", () => {
    expect(textDirective("First point\nSecond point")).toBe("First%20point,Second%20point");
  });
  it("handles a language without spaces, and a cut surrogate pair", () => {
    const zh = "漢".repeat(150);
    expect(textDirective(zh)).toBe(`${encodeURIComponent("漢".repeat(20))},${encodeURIComponent("漢".repeat(20))}`);
    expect(textDirective("ok \ud83d")).toBe("ok");
  });
  it("keeps a page that lives after the #, and refuses what is not a web page or has no words", () => {
    expect(passageLink("https://app.example/#/guide/start?access_token=x", "Hi")).toBe("https://app.example/#/guide/start:~:text=Hi");
    expect(passageLink("https://a.example/#old:~:text=before", "Hi")).toBe("https://a.example/#:~:text=Hi");
    expect(passageLink("mini://bookmarks", "Hi")).toBeNull();
    expect(passageLink("https://a.example/", " \n ")).toBeNull();
  });
});
