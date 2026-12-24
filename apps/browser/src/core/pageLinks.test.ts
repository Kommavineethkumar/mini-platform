import { describe, expect, it } from "vitest";
import type { PageLinksItem } from "@mini/sdk/page-links";
import { buildPageLinks, cameFromFirst, countLabel, countSentence, linkedByName, linkedIn, linksOf, linksOfRows, pageIdentity, samePage, thingsNamed, type PageLinksAnswer } from "./pageLinks";

const item = (id: string, pages: string[], updatedAt?: number): PageLinksItem => ({ id, title: `Thing ${id}`, open: { view: "main", params: { id } }, pages, ...(updatedAt === undefined ? {} : { updatedAt }) });
const app = (name: string, items: PageLinksItem[]): PageLinksAnswer => ({ appId: `dev.mini.${name.toLowerCase().replace(/\s/g, "")}`, appName: name, items });
const ids = (answers: PageLinksAnswer[], url: string) => linksOf(buildPageLinks(answers), url).map((g) => [g.appName, ...g.items.map((i) => i.id)]);

describe("page links: the same page", () => {
  const FILE = "1AbC_dEf-GhIjKlMnOp";
  it.each([
    ["http://example.com/a", "https://example.com/a"],
    ["https://www.example.com/a/", "https://example.com/a"],
    ["https://EXAMPLE.com:443/a", "https://example.com/a"],
    ["https://example.com/a#part-2", "https://example.com/a"],
    ["https://example.com/a?utm_source=x&fbclid=1", "https://example.com/a"],
    ["https://example.com/a?b=1&a=2", "https://example.com/a?a=2&b=1"],
    ["https://example.com/a?b=1", "https://example.com/a"],
    ["https://example.com/?utm_source=x", "http://www.example.com"],
    ["https://app.example.com/#/inbox/", "https://app.example.com/#/inbox"],
    ["https://app.example.com/#!/inbox", "https://app.example.com/#/inbox"],
    [`https://docs.google.com/document/d/${FILE}/edit?tab=t.0#heading=h.1`, `https://docs.google.com/document/d/${FILE}`],
    [`https://docs.google.com/spreadsheets/u/1/d/${FILE}/view#gid=3`, `https://docs.google.com/spreadsheets/d/${FILE}/edit#gid=0`],
    [`https://docs.google.com/a/northwind.example/presentation/d/${FILE}/preview`, `https://docs.google.com/presentation/d/${FILE}/edit`],
    ["https://youtu.be/dQw4w9WgXcQ?t=10", "https://www.youtube.com/watch?v=dQw4w9WgXcQ&list=PL1&index=2"],
    ["https://m.youtube.com/watch?v=dQw4w9WgXcQ", "https://www.youtube.com/shorts/dQw4w9WgXcQ"],
    ["https://github.com/Mini/platform/pull/18/files?w=1", "https://github.com/mini/platform/pull/18#issuecomment-1"],
    ["https://github.com/mini/platform/pull/18/commits/abc123", "https://github.com/mini/platform/pull/18/checks"],
    ["https://github.com/mini/platform/issues/18", "https://github.com/mini/platform/pull/18"],
    ["https://git.northwind.example:8443/a/b/c/-/merge_requests/5/diffs", "https://git.northwind.example:8443/a/b/c/-/merge_requests/5"],
  ])("%s is %s", (a, b) => {
    expect(samePage(a, b)).toBe(true);
    expect(samePage(b, a)).toBe(true);
  });
  it.each([
    ["https://example.com/a", "https://example.com/b"],
    ["https://example.com/a?id=1", "https://example.com/a?id=2"],
    ["https://example.com/", "https://example.com/a"],
    ["https://example.com/", "https://example.com/?p=12"],
    ["https://app.example.com/#/inbox", "https://app.example.com/#/sent"],
    ["https://app.example.com/#/inbox", "https://app.example.com/"],
    ["https://blog.example.com/a", "https://example.com/a"],
    [`https://docs.google.com/document/d/${FILE}`, `https://docs.google.com/document/d/${FILE}x`],
    ["https://www.youtube.com/watch?v=dQw4w9WgXcQ", "https://www.youtube.com/watch?v=dQw4w9WgXcR"],
    ["https://github.com/mini/platform/pull/18", "https://github.com/mini/platform/pull/180"],
    ["https://github.com/mini/platform/pull/18", "https://github.com/mini/platform/pulls"],
    ["https://git.a.example/x/y/-/merge_requests/5", "https://git.b.example/x/y/-/merge_requests/5"],
    ["https://git.a.example/x/y/-/merge_requests/5", "https://git.a.example/x/y/-/issues/5"],
    ["https://www.com/a", "https://com/a"],
  ])("%s is not %s", (a, b) => {
    expect(samePage(a, b)).toBe(false);
    expect(samePage(b, a)).toBe(false);
  });
  it("answers null for nonsense and never throws", () => {
    for (const v of [null, 3, {}, "", "about:blank", "mini://newtab", "file:///etc/hosts", "https://", "https://sam@example.com/", "https://exa mple.com/", "http://[::1", "javascript:alert(1)", `https://example.com/${"x".repeat(3000)}`]) expect(pageIdentity(v)).toBeNull();
  });
});

describe("page links: finding things", () => {
  const url = "https://example.com/a";
  it("groups by app, newest first, and names a thing once even when it names the page twice", () => {
    const answers = [
      app("Notes", [item("n1", [url, "http://www.example.com/a#x", `${url}?ref=1`], 5), item("n2", [url], 9), item("n3", ["https://example.com/b"], 99)]),
      app("Board", [item("t0", [url]), item("t1", [`${url}?id=1`], 20)]),
    ];
    expect(ids(answers, url)).toEqual([["Board", "t1", "t0"], ["Notes", "n2", "n1"]]);
  });
  it("lets a query decide only when both sides have one", () => {
    const answers = [app("Notes", [item("one", [`${url}?id=1`], 3), item("two", [`${url}?id=2`], 2), item("none", [url], 1)])];
    expect(ids(answers, `${url}?id=1`)).toEqual([["Notes", "one", "none"]]);
    expect(ids(answers, url)).toEqual([["Notes", "one", "two", "none"]]);
  });
  it("keeps a bare site address to itself", () => {
    const answers = [app("Notes", [item("site", ["https://example.com"]), item("post", ["https://example.com/?p=12"])])];
    expect(ids(answers, "https://www.example.com/")).toEqual([["Notes", "site"]]);
    expect(ids(answers, "https://example.com/?p=12")).toEqual([["Notes", "post"]]);
    expect(ids(answers, url)).toEqual([]);
  });
  it("finds nothing for what is not a web page", () => {
    expect(ids([app("Notes", [item("n", [url])])], "mini://newtab")).toEqual([]);
  });
  it("keeps apart two apps with the same name", () => {
    const a = app("Notes", [item("n", [url])]), b = { ...app("Notes", [item("n", [url])]), appId: "com.other.notes" };
    expect(linksOf(buildPageLinks([a, b]), url).map((g) => g.appId).sort()).toEqual(["com.other.notes", "dev.mini.notes"]);
  });
  it("builds the most an app may answer quickly", () => {
    const items = Array.from({ length: 1000 }, (_, i) => item(`i${i}`, Array.from({ length: 5 }, (_, j) => `https://www.site${i % 90}.example.com/section/${i}/page-${j}?q=${j}&utm_source=x#part`)));
    let best = Number.POSITIVE_INFINITY;
    for (let i = 0; i < 5; i++) { const t = performance.now(); buildPageLinks([app("Notes", items)]); best = Math.min(best, performance.now() - t); }
    // A wide margin for a busy computer: it catches work that grows with the square of the pages, not a slow minute.
    expect(best).toBeLessThan(1000);
  });
});

describe("page links: the words", () => {
  const url = "https://example.com/a";
  const groups = (...apps: [string, number][]) => linksOf(buildPageLinks(apps.map(([name, n]) => app(name, Array.from({ length: n }, (_, i) => item(`${i}`, [url]))))), url);
  it.each([
    [[["Notes", 1]], "1 in Notes", "1 thing in Notes links to this page"],
    [[["Notes", 2]], "2 in Notes", "2 things in Notes link to this page"],
    [[["Notes", 2], ["Board", 3]], "5 in Mini", "5 things in Mini link to this page"],
    [[["System Monitor", 2]], "2 links", "2 things in System Monitor link to this page"],
    [[["System Monitor", 1]], "1 link", "1 thing in System Monitor links to this page"],
  ] as [[string, number][], string, string][])("%j", (apps, label, sentence) => {
    expect(countLabel(groups(...apps))).toBe(label);
    expect(countLabel(groups(...apps)).length).toBeLessThanOrEqual(16);
    expect(countSentence(groups(...apps))).toBe(sentence);
  });
});

describe("page links: finding a page by a thing's title", () => {
  const titled = (title: string, pages: string[], over: Partial<PageLinksItem> = {}): PageLinksItem => ({ ...item(title, pages), title, ...over });
  const find = (text: string, ...items: PageLinksItem[]) => thingsNamed(buildPageLinks([app("Notes", items)]), text).map((i) => i.title);
  const page = ["https://example.com/a"];

  it("needs three letters and every word, each at the start of a word", () => {
    const harbor = titled("Harbor walk", page);
    for (const text of ["har", "harbor walk", "walk harb", "  HARBOR  "]) expect(find(text, harbor)).toEqual(["Harbor walk"]);
    for (const text of ["", "ha", "h w", "h !!", "arbor", "harbor run"]) expect(find(text, harbor)).toEqual([]);
  });
  it("reads letters with marks, and scripts written without spaces", () => {
    expect(find("élan", titled("L’élan du port", page))).toEqual(["L’élan du port"]);
    expect(find("京都旅", titled("春の京都旅行", page))).toEqual(["春の京都旅行"]);
  });
  it("puts titles that start with the words first, then the newest, each thing once", () => {
    expect(find("harbor", titled("Old harbor", page, { updatedAt: 9 }), titled("Harbor walk", [...page, "https://example.com/b"], { updatedAt: 1 }), titled("Harbor map", page, { updatedAt: 5 }))).toEqual(["Harbor map", "Harbor walk", "Old harbor"]);
  });
  it("finds rows in a list, with the same rule for two addresses as the count", () => {
    const index = buildPageLinks([app("Notes", [titled("Harbor walk", ["https://example.com/a?id=1"])])]);
    const by = linkedByName(index, "harbor");
    expect(by?.({ url: "http://www.example.com/a?id=1&utm_source=x" })?.title).toBe("Harbor walk");
    expect(by?.({ url: "https://example.com/a?id=2" })).toBeUndefined();
    expect(by?.({ url: "mini://newtab" })).toBeUndefined();
    expect(linkedByName(index, "nothing")).toBeNull();
  });
  it("gives the drawn rows their things, and only those that have any", () => {
    const index = buildPageLinks([app("Notes", [titled("Harbor walk", ["https://example.com/a?id=1"])])]);
    const rows = linksOfRows(index, [{ url: "https://example.com/a?id=1" }, { url: "https://example.com/a?id=2" }, { url: "https://example.com/b" }]);
    expect([...rows.keys()]).toEqual(["https://example.com/a?id=1"]);
  });
  it("says where a page is linked, for every kind of thing", () => {
    expect(linkedIn({ title: "Harbor walk", kind: "Note" })).toBe("Linked in Harbor walk · Note");
    expect(linkedIn({ title: "Harbor walk" })).toBe("Linked in Harbor walk");
    expect(linkedIn({ title: "x".repeat(200) })).toBe(`Linked in ${"x".repeat(47)}…`);
  });
});

describe("page links: the thing a tab was opened from", () => {
  const groups = linksOf(buildPageLinks([app("Notes", [item("n1", ["https://example.com/a"], 9), item("n2", ["https://example.com/a"], 5)]), app("Board", [item("n2", ["https://example.com/a"], 1)])]), "https://example.com/a");
  const order = (g: readonly { appName: string; items: { id: string }[] }[]) => g.map((x) => [x.appName, ...x.items.map((i) => i.id)]);
  it("comes first, with its app", () => {
    const got = cameFromFirst(groups, { appId: "dev.mini.board", id: "n2" });
    expect(order(got.groups)).toEqual([["Board", "n2"], ["Notes", "n1", "n2"]]);
    expect(got.item).toBe(groups[1]?.items[0]);
    expect(order(cameFromFirst(groups, { appId: "dev.mini.notes", id: "n2" }).groups)).toEqual([["Notes", "n2", "n1"], ["Board", "n2"]]);
  });
  it("changes nothing when the app or the id is another one", () => {
    for (const from of [undefined, { appId: "dev.mini.agent", id: "n2" }, { appId: "dev.mini.notes", id: "note:n2" }]) expect(cameFromFirst(groups, from)).toEqual({ groups });
  });
});
