import { describe, expect, it } from "vitest";
import { isBox, type BoxShape, type ShapeId } from "../src/model";
import { pageOf } from "../src/pages/page";
import { columnsFor, rowShapes, rowsWords, siteRows, tabRows, tidyRows } from "../src/pages/rows";
import { readLay } from "../src/pages/layAsk";
import { readSite, SITE_SCRIPT, siteUrl } from "../src/pages/siteMap";
import { layOut } from "../src/projectBoard";

const tab = (url: string, o: object = {}) => ({ url, title: url, ...o });
const S = "https://docs.example";

describe("open tabs in rows", () => {
  it("are a row for each group, then for each site with two or more, then the rest", () => {
    const rows = tabRows([tab("https://a.example/1", { group: "Trip" }), tab("https://b.example/1"), tab("https://b.example/2"), tab("https://c.example/"), tab("https://d.example/", { group: "Trip" })]);
    expect(rows.map((r) => [r.name, r.pages.length])).toEqual([["Trip", 2], ["b.example", 2], ["Other tabs", 1]]);
  });
  it("give a page that has not said its name none, so its address is not taken for one", () => {
    expect(tabRows([{ url: "https://a.example/x", title: "https://a.example/x" }])[0]?.pages).toEqual([{ url: "https://a.example/x" }]);
  });
  it("leave out the Agent's tabs, snoozed ones and what is no web page", () => {
    expect(tabRows([tab("https://a.example/", { agent: true }), tab("https://b.example/", { snoozedUntil: 5 }), tab("file:///etc/passwd"), tab("mini://x"), {}, tab("https://c.example/")]).flatMap((r) => r.pages.map((p) => p.url))).toEqual(["https://c.example/"]);
  });
});

describe("the pages of a site in rows", () => {
  const pages = ["/docs/start", "/docs/keys", "/docs/limits", "/blog/one", "/blog/two", "/pricing", "/en/help/a", "/en/help/b"].map((p) => ({ url: S + p }));
  it("go by the first part of the address, the way in first, and get a name from it", () => {
    const rows = siteRows(`${S}/`, [...pages, { url: "https://elsewhere.example/docs/x" }, { url: `${S}/`, title: "Skip" }], "Example docs");
    expect(rows.map((r) => [r.name, r.pages.length])).toEqual([["Start here", 2], ["Docs", 3], ["Blog", 2], ["Help", 2]]);
    expect(rows[1]?.pages.map((p) => p.title)).toEqual(["Start", "Keys", "Limits"]);
    expect(rows[0]?.pages[0]).toEqual({ url: `${S}/`, title: "Example docs" });
  });
  it("are read strictly from what the site answered", () => {
    expect(readSite({ done: false })).toBeNull();
    expect(readSite({ done: true, title: " Docs ", links: [[`${S}/a`, "A"], ["javascript:1", "x"], 7], map: "no" })).toEqual({ title: "Docs", pages: [{ url: `${S}/a`, title: "A" }] });
    expect(SITE_SCRIPT).not.toMatch(/cookie|localStorage|credentials:"include"/);
  });
  it("start from an address as people write it", () => {
    expect(siteUrl("docs.example.com")).toBe("https://docs.example.com/");
    expect(siteUrl("http://docs.example.com:8080/x#y")).toBe("http://docs.example.com:8080/x");
    for (const no of ["", "two words", "javascript:alert(1)", "file:///x", "https://me:pw@a.example", "word"]) expect(siteUrl(no)).toBeNull();
  });
});

describe("rows on a board", () => {
  const many = (n: number, at = "x") => Array.from({ length: n }, (_, i) => ({ url: `https://${at}.example/${i}` }));
  it("hold each page once, and every row keeps its share when there are too many", () => {
    const { rows, over } = tidyRows([{ name: "A", pages: [...many(900, "a"), ...many(3, "a")] }, { name: "B", pages: many(100, "b") }, { name: "C", pages: many(4, "a") }]);
    expect(rows.map((r) => [r.name, r.pages.length])).toEqual([["A", 270], ["B", 30]]);
    expect(over).toBe(700);
    expect(rowsWords(rows)).toBe("300 pages in 2 rows");
  });
  it("are a named frame each, about as wide as a screen, with nothing on top of anything", () => {
    const rows = [{ name: "Docs", pages: many(75, "a") }, { name: "Blog", pages: many(75, "b") }, { name: "Shop", pages: many(75, "c") }, { name: "More", pages: many(75, "d") }], { doc, top } = rowShapes(rows);
    expect(top.map((id) => (doc.get(id) as BoxShape).text)).toEqual(["Docs", "Blog", "Shop", "More"]);
    expect([...doc.values()].filter((s) => pageOf(s))).toHaveLength(300);
    const last = doc.get(top[3] as ShapeId) as BoxShape, wide = Math.max(...top.map((id) => (doc.get(id) as BoxShape).w));
    // All of it is in view at the board's smallest zoom, in a window of a usual size.
    expect(wide).toBeLessThan(8700); expect(last.y + last.h).toBeLessThan(5700);
    expect(wide / (last.y + last.h)).toBeGreaterThan(1.1); expect(wide / (last.y + last.h)).toBeLessThan(2.3);
    for (const id of top) {
      const f = doc.get(id) as BoxShape, kids = [...doc.values()].filter((s): s is BoxShape => isBox(s) && s.parent.id === id);
      for (const k of kids) { expect(k.x + k.w).toBeLessThan(f.w); expect(k.y + k.h).toBeLessThan(f.h); }
      expect(new Set(kids.map((k) => `${k.x},${k.y}`)).size).toBe(kids.length);
    }
    expect(columnsFor([{ name: "one", pages: many(1) }])).toBe(1);
  });
});

describe("what a caller may ask for", () => {
  it("is read strictly, and says what is wrong", () => {
    expect(readLay({ what: "tabs", tabs: ["x"] })).toEqual({ what: "tabs" });
    expect(readLay({ what: "site", site: "docs.example.com" })).toEqual({ what: "site", site: "https://docs.example.com/" });
    expect(readLay({ what: "pages", rows: [{ name: "A\u0000B", pages: ["https://a.example", { url: "javascript:1" }, { url: "https://b.example/", title: "Bee" }] }] })).toEqual({ what: "pages", rows: [{ name: "A B", pages: [{ url: "https://a.example/" }, { url: "https://b.example/", title: "Bee" }] }] });
    for (const bad of [null, {}, { what: "files" }, { what: "site" }, { what: "pages", rows: [] }]) expect(typeof readLay(bad)).toBe("string");
  });
});

describe("a project on a board, with web pages on boards", () => {
  const things = [{ app: "dev.mini.notes", appName: "Notes", kind: "item" as const, id: "n1", title: "Plan" }, { app: "dev.mini.browser", appName: "Browser", kind: "tab" as const, id: "t1", title: "Docs", url: `${S}/docs` }];
  const lay = (asPages: boolean, of = things) => { let n = 0; return layOut({ name: "Launch", things: of }, () => `a:${++n}` as ShapeId, undefined, asPages); };
  it("has its pages as pages, in a frame under the rest, and offers none of them again", () => {
    const { doc, memo } = lay(true), page = [...doc.values()].find((s) => pageOf(s)) as BoxShape, frame = doc.get(page.parent.id as ShapeId) as BoxShape;
    expect(frame.text).toBe("Browser");
    for (const s of doc.values()) if (isBox(s) && s !== frame && s.parent.id === "root") expect(s.y + s.h).toBeLessThan(frame.y);
    expect(memo.frames["dev.mini.browser"]).toEqual([page.parent.id]);
    expect(memo.seen).toEqual(lay(false).memo.seen);
  });
  it("is as it was without the switch, and can be pages alone", () => {
    expect([...lay(false).doc.values()].some((s) => pageOf(s))).toBe(false);
    expect([...lay(true, things.slice(1)).doc.values()].filter((s) => pageOf(s))).toHaveLength(1);
  });
});
