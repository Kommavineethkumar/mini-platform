// @vitest-environment happy-dom
import { afterEach, describe, expect, it } from "vitest";
import { readDescription, readPageFacts, sameSiteTemplate, siteFromPage, siteSearchScript, templateFromForm } from "./siteSearchPage";

const PAGE = "https://www.shop.example/lamps";
const need = <T,>(v: T | null | undefined): T => { if (v == null) throw new Error("expected a value"); return v; };
const run = (html: string, url = PAGE) => {
  document.head.innerHTML = ""; document.body.innerHTML = html;
  for (const el of [...document.body.querySelectorAll("link,meta")]) document.head.append(el);
  // biome-ignore lint/security/noGlobalEval: the page script runs as the page would run it
  const raw = globalThis.eval(siteSearchScript()) as Record<string, unknown>;
  return need(readPageFacts(JSON.parse(JSON.stringify({ ...raw, url }))));
};
const form = (over: object) => ({ action: "https://www.shop.example/find", box: "q", type: "text", role: false, extra: [] as [string, string][], ...over });
afterEach(() => { document.head.innerHTML = ""; document.body.innerHTML = ""; });

describe("the page's own form", () => {
  it("is read as data: where it goes, the box for words and what it sends beside them", () => {
    const facts = run(`<meta property="og:site_name" content="Paper shop"><form action="https://www.shop.example/find"><input type="hidden" name="cat" value="all"><input type="hidden" name="csrf_token" value="s3cret"><input name="phrase" type="search"><select name="lang"><option value="en" selected>English</select><input type="submit" name="go" value="Go"></form>
      <form method="post" action="https://www.shop.example/login"><input name="user"></form><form action="https://www.shop.example/book"><input name="from"><input name="to"></form>`);
    expect(facts.forms).toEqual([{ action: "https://www.shop.example/find", box: "phrase", type: "search", role: false, extra: [["cat", "all"], ["csrf_token", "s3cret"], ["lang", "en"]] }]);
    // What belongs to this visit is not kept in the address.
    expect(siteFromPage(facts, null)).toEqual({ name: "Paper shop", template: "https://www.shop.example/find?phrase=%s&cat=all&lang=en" });
  });

  it("counts only when it looks like a search, and only on the page's own site", () => {
    expect(templateFromForm(form({}), PAGE)).toBe("https://www.shop.example/find?q=%s");
    expect(templateFromForm(form({ box: "email" }), PAGE)).toBeNull();
    expect(templateFromForm(form({ box: "email", role: true }), PAGE)).toBe("https://www.shop.example/find?email=%s");
    expect(templateFromForm(form({ action: "https://search.shop.example/s", box: "s" }), PAGE)).toBe("https://search.shop.example/s?s=%s");
    for (const action of ["https://evil.example/find", "https://shop.example.evil.example/find", "javascript:alert(1)", ""]) expect(templateFromForm(form({ action }), PAGE), action).toBeNull();
    // Two people's pages under one name are two sites.
    expect(sameSiteTemplate("https://bank.pages.example/?q=%s", "https://evil.pages.example/")).toBeNull();
    // A box whose name tries to add to the address stays one name.
    expect(templateFromForm(form({ box: "q&next=//evil.example", type: "search" }), PAGE)).toBe("https://www.shop.example/find?q%26next%3D%2F%2Fevil.example=%s");
    expect(templateFromForm(form({ box: "%s", type: "search" }), PAGE)).toBe("https://www.shop.example/find?%25s=%s");
  });

  it("keeps a secure page's search secure", () => {
    expect(sameSiteTemplate("http://www.shop.example/find?q=%s", PAGE)).toBe("https://www.shop.example/find?q=%s");
    expect(sameSiteTemplate("http://help.internal/find?q=%s", "http://help.internal/")).toBe("http://help.internal/find?q=%s");
  });
});

describe("the site's description of its search", () => {
  const xml = (url: string, extra = "") => `<?xml version="1.0"?>${extra}<OpenSearchDescription xmlns="http://a9.com/-/spec/opensearch/1.1/"><ShortName>Paper &lt;b&gt;shop&lt;/b&gt;</ShortName><Url type="application/x-suggestions+json" template="https://www.shop.example/suggest?q={searchTerms}"/>${url}</OpenSearchDescription>`;
  it("gives the results page's address and a name that is only ever text", () => {
    expect(readDescription(xml(`<Url type="text/html" template="https://www.shop.example/find?q={searchTerms}&amp;page={startPage?}&amp;enc={inputEncoding}"/>`), PAGE))
      .toEqual({ name: "Paper <b>shop</b>", template: "https://www.shop.example/find?q=%s&enc=UTF-8" });
  });
  it("is refused for another site, a posted search, places Mini cannot fill, or more than one place for the words", () => {
    for (const url of [
      `<Url type="text/html" template="https://evil.example/find?q={searchTerms}"/>`, `<Url type="text/html" method="post" template="https://www.shop.example/find?q={searchTerms}"/>`,
      `<Url type="text/html" template="https://www.shop.example/find?q={searchTerms}&amp;n={count}"/>`, `<Url type="text/html" template="https://www.shop.example/{searchTerms}?q={searchTerms}"/>`,
      `<Url type="text/html" template="https://www.shop.example/find"/>`, `<Url type="text/html" template="javascript:alert({searchTerms})"/>`, `<Url type="text/html" template="https://www.shop.example/%s?q=1"/>`,
    ]) expect(readDescription(xml(url), PAGE), url).toBeNull();
    expect(readDescription(xml(`<Url type="text/html" template="https://www.shop.example/find?q={searchTerms}"/>`, `<!DOCTYPE x [<!ENTITY a "b">]>`), PAGE)).toBeNull();
    expect(readDescription("not xml", PAGE)).toBeNull();
  });
  it("is asked for on the page's own address only", () => {
    const facts = run(`<link rel="search" type="application/opensearchdescription+xml" href="https://www.shop.example/open.xml"><link rel="search" type="application/opensearchdescription+xml" href="https://evil.example/open.xml">`);
    expect(facts.open).toEqual(["https://www.shop.example/open.xml"]);
    expect(siteFromPage(facts, null)).toBeNull();
  });
});

it("uses the results page itself when the page says nothing, and survives any answer", () => {
  expect(siteFromPage(need(readPageFacts({ url: "https://www.shop.example/search?q=lamp&page=2" })), null)).toEqual({ name: "shop.example", template: "https://www.shop.example/search?q=%s" });
  for (const raw of [null, 3, "x", [], {}, { url: "nonsense" }]) expect(readPageFacts(raw)).toBeNull();
  expect(readPageFacts({ url: PAGE, name: { a: 1 }, open: "x", forms: [null, 4, { box: 7 }, { box: "q", extra: [["a"], 5, [null, "b"]] }] })).toEqual({ url: PAGE, name: "", open: [], forms: [{ action: "", box: "q", type: "", role: false, extra: [["a", ""]] }] });
});
