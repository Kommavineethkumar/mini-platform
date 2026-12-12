// @vitest-environment happy-dom
// Look again (Labs), the links on a page: which links are looked up, the words, and the read-only script that reads them.
import { describe, expect, it } from "vitest";
import { snapshotKey } from "./lookAgain";
import {
  LINKS_SCRIPT, LINK_LOOKUPS, MAX_LINK_TEXT, keptLinks, linkName, linkOpenHow, linkRowLabel, linkText, linksChipText, linksChipTitle,
  readPageLinks, withChanges, type LinkChange,
} from "./lookAgainLinks";

const PAGE = "https://news.example/front";
const answer = (links: { href: unknown; text?: unknown }[], url = PAGE) => ({ ok: true, url, links });

describe("readPageLinks", () => {
  it("keeps web links in page order, each page once, named by the first link with words", () => {
    const got = readPageLinks(answer([
      { href: "https://news.example/harbour", text: "" },
      { href: "https://shop.example/fern?utm_source=x", text: "  Fern   pot " },
      { href: "https://news.example/harbour#comments", text: "Harbour story" },
      { href: "https://news.example/harbour", text: "Read more" },
    ]), PAGE, []);
    expect(got).toEqual([
      { url: "https://news.example/harbour", text: "Harbour story" },
      { url: "https://shop.example/fern", text: "Fern pot" },
    ]);
  });

  it("leaves out the page itself, its own fragments, non-web links, never-store and account addresses", () => {
    const got = readPageLinks(answer([
      { href: `${PAGE}#top`, text: "Top" },
      { href: PAGE, text: "Home" },
      { href: "mailto:a@b.example", text: "Mail" },
      { href: "javascript:void 0", text: "Menu" },
      { href: "https://mail.google.com/mail/u/0", text: "Gmail" },
      { href: "https://news.example/login", text: "Sign in" },
      { href: "https://accounts.example.com/x", text: "Account" },
      { href: "https://mine.example/post", text: "Mine" },
      { href: "https://ok.example/page", text: "Fine" },
      { href: 42, text: "Odd" },
    ]), PAGE, ["mine.example"]);
    expect(got?.map((l) => l.url)).toEqual(["https://ok.example/page"]);
  });

  it("is null for an answer from another page or one that is not the script's", () => {
    expect(readPageLinks(answer([{ href: "https://a.example/x" }], "https://elsewhere.example/"), PAGE, [])).toBeNull();
    expect(readPageLinks({ ok: false }, PAGE, [])).toBeNull();
    expect(readPageLinks(null, PAGE, [])).toBeNull();
    expect(readPageLinks({ ok: true, url: PAGE, links: "x" }, PAGE, [])).toBeNull();
  });

  it("stops at the cap", () => {
    const many = Array.from({ length: 50 }, (_, i) => ({ href: `https://a.example/p${i}`, text: `P${i}` }));
    expect(readPageLinks(answer(many), PAGE, [], 10)).toHaveLength(10);
  });
});

describe("keptLinks", () => {
  const links = Array.from({ length: 60 }, (_, i) => ({ url: `https://a.example/p${i}`, text: "" }));
  it("keeps only links whose pages are in the index for this profile, in page order, at most LINK_LOOKUPS", () => {
    const kept = new Set([snapshotKey((links[3] as (typeof links)[number]).url, "work"), snapshotKey((links[1] as (typeof links)[number]).url, "work"), snapshotKey((links[2] as (typeof links)[number]).url)]);
    expect(keptLinks(links, kept, "work").map((l) => l.url)).toEqual([(links[1] as (typeof links)[number]).url, (links[3] as (typeof links)[number]).url]);
    const all = new Set(links.map((l) => snapshotKey(l.url)));
    expect(keptLinks(links, all, undefined)).toHaveLength(LINK_LOOKUPS);
  });
});

describe("words", () => {
  const now = new Date(2026, 11, 10, 12, 0).getTime();
  const row: LinkChange = { url: "https://shop.example/fern/", text: "", change: { since: new Date(2026, 11, 8, 9, 0).getTime(), added: 1, removed: 0, changed: 1 } };
  it("says how many linked pages changed", () => {
    expect(linksChipText(1)).toBe("1 linked page changed");
    expect(linksChipText(3)).toBe("3 linked pages changed");
    expect(linksChipTitle(1)).toMatch(/^A page this page links to changed/);
    expect(linksChipTitle(2)).toMatch(/on this device\.$/);
  });
  it("names a row by its words, else its address", () => {
    expect(linkName(row)).toBe("shop.example/fern");
    expect(linkName({ ...row, text: "Fern pot" })).toBe("Fern pot");
    expect(linkRowLabel({ ...row, text: "Fern pot" }, now, "en-GB")).toBe("Fern pot, 2 changes since Tue");
  });
  it("folds and cuts link text", () => {
    expect(linkText("  a \n b ")).toBe("a b");
    expect(linkText("x".repeat(500))).toHaveLength(MAX_LINK_TEXT);
    expect(linkText(7)).toBe("");
  });
  it("lists only rows with a change", () => {
    expect(withChanges([row, { ...row, change: { ...row.change, added: 0, changed: 0 } }])).toEqual([row]);
  });
  it("opens at the change, in a new tab with a modifier, or as it is now with Option", () => {
    expect(linkOpenHow({})).toBe("change");
    expect(linkOpenHow({ meta: true })).toBe("newTab");
    expect(linkOpenHow({ ctrl: true })).toBe("newTab");
    expect(linkOpenHow({ shift: true })).toBe("newTab");
    expect(linkOpenHow({ alt: true, meta: true })).toBe("plain");
  });
});

describe("LINKS_SCRIPT", () => {
  it("reads links from the page, open shadow roots and their words, and changes nothing", () => {
    document.body.innerHTML = `<nav><a href="https://a.example/one">One</a> <a href="#local">Here</a> <a href="mailto:x@y.example">Mail</a></nav>
      <p><a href="https://b.example/two" aria-label="Two by label"></a> <a href="/three"><img alt="Three by picture"></a></p><div id="host"></div>`;
    const host = document.getElementById("host") as HTMLElement;
    const root = host.attachShadow({ mode: "open" });
    root.innerHTML = `<a href="https://c.example/four">Four</a>`;
    const before = document.body.innerHTML;
    const r = new Function(`return ${LINKS_SCRIPT}`)() as { ok: boolean; url: string; links: { href: string; text: string }[] };
    expect(r.ok).toBe(true);
    expect(r.url).toBe(location.href);
    const byHref = Object.fromEntries(r.links.map((l) => [l.href, l.text]));
    expect(byHref["https://a.example/one"]).toBe("One");
    expect(byHref["https://b.example/two"]).toBe("Two by label");
    expect(byHref[new URL("/three", location.href).href]).toBe("Three by picture");
    expect(byHref["https://c.example/four"]).toBe("Four");
    expect(r.links.some((l) => l.href.startsWith("mailto:"))).toBe(false);
    expect(document.body.innerHTML).toBe(before);
  });
});
