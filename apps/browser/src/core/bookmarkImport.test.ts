// Bookmark files: Chrome's `Bookmarks` and a Firefox backup read like the HTML export does (same rules, same result shape).
import { describe, expect, it } from "vitest";
import { IMPORT_MAX, mergeBookmarkImport, parseBookmarkFile, parseBookmarkHtml, parseBookmarkJson } from "./bookmarkImport";

// 2023-11-14T22:13:20Z as Chrome writes it (microseconds since 1601) and as Firefox writes it (microseconds since 1970).
const CHROME_DATE = String((1700000000000 + 11644473600000) * 1000);
const FIREFOX_DATE = 1700000000000 * 1000;

const url = (name: string, u: string, extra: object = {}) => ({ type: "url", name, url: u, date_added: CHROME_DATE, ...extra });
const folder = (name: string, children: unknown[]) => ({ type: "folder", name, children, date_added: CHROME_DATE });
const chrome = (roots: object) => JSON.stringify({ checksum: "x", roots, version: 1 });
const CHROME = chrome({
  bookmark_bar: folder("Bookmarks bar", [url("Kept", "https://kept.example/"), folder("Reading", [url("Long read", "https://read.example/a")])]),
  other: folder("Other bookmarks", [url("Loose", "https://loose.example/")]),
  synced: folder("Mobile bookmarks", [url("Phone", "https://phone.example/")]),
});

const place = (title: string, uri: string) => ({ type: "text/x-moz-place", title, uri, dateAdded: FIREFOX_DATE, guid: "g" });
const box = (root: string, title: string, children: unknown[]) => ({ type: "text/x-moz-place-container", root, title, children });
const FIREFOX = JSON.stringify({
  type: "text/x-moz-place-container", root: "placesRoot", title: "",
  children: [
    box("bookmarksMenuFolder", "Bookmarks Menu", [place("Menu one", "https://menu.example/"), { type: "text/x-moz-place-separator" }]),
    box("toolbarFolder", "Bookmarks Toolbar", [{ type: "text/x-moz-place-container", title: "News", children: [place("Daily", "https://daily.example/")] }]),
    box("unfiledBookmarksFolder", "Other Bookmarks", [place("Unfiled", "https://unfiled.example/")]),
    box("tagsFolder", "Tags", [{ type: "text/x-moz-place-container", title: "tagged", children: [place("Tagged copy", "https://menu.example/")] }]),
    box("mobileFolder", "Mobile Bookmarks", []),
  ],
});

describe("parseBookmarkJson: Chrome", () => {
  const imp = parseBookmarkJson(CHROME);
  it("reads every link in file order and treats the browser's own folders as containers", () => {
    expect(imp.recognized).toBe(true);
    expect(imp.items.map((i) => i.url)).toEqual(["https://kept.example/", "https://read.example/a", "https://loose.example/", "https://phone.example/"]);
    expect(imp.items.map((i) => i.folder)).toEqual([null, "Reading", null, null]);
    expect(imp.folders).toEqual(["Reading"]);
    expect(imp.items[1]?.path).toEqual(["Bookmarks bar", "Reading"]);
  });
  it("converts the added date from Chrome's 1601 microseconds", () => {
    expect(imp.items[0]?.addedAt).toBe(1700000000000);
  });
  it("skips unsafe addresses and duplicates, and counts them", () => {
    const r = parseBookmarkJson(chrome({ bookmark_bar: folder("Bookmarks bar", [
      url("a", "https://a.example/"), url("again", "https://a.example/"), url("js", "javascript:alert(1)"), url("file", "file:///etc/passwd"), url("none", ""),
    ]) }));
    expect(r.found).toBe(5);
    expect(r.items).toHaveLength(1);
    expect(r.skipped).toEqual({ unsafe: 3, duplicate: 1, overCap: 0 });
  });
  it("skips addresses already stored", () => {
    const r = parseBookmarkJson(CHROME, { existing: ["https://kept.example"] });
    expect(r.items).toHaveLength(3);
    expect(r.skipped.duplicate).toBe(1);
  });
  it("caps at the limit and counts the rest", () => {
    const many = Array.from({ length: IMPORT_MAX + 5 }, (_, i) => url(`n${i}`, `https://e${i}.example/`));
    const r = parseBookmarkJson(chrome({ bookmark_bar: folder("Bookmarks bar", many) }));
    expect(r.items).toHaveLength(IMPORT_MAX);
    expect(r.skipped.overCap).toBe(5);
  });
  it("falls back to the host for an empty title and clips and cleans long ones", () => {
    const r = parseBookmarkJson(chrome({ bookmark_bar: folder("Bookmarks bar", [url("", "https://host.example/x"), url(`<b>Bold</b>\n${"x".repeat(400)}`, "https://long.example/")]) }));
    expect(r.items[0]?.title).toBe("host.example");
    expect(r.items[1]?.title.startsWith("Bold x")).toBe(true);
    expect(r.items[1]?.title.length).toBe(300);
  });
  it("ignores a date it cannot read", () => {
    const r = parseBookmarkJson(chrome({ bookmark_bar: folder("Bookmarks bar", [url("a", "https://a.example/", { date_added: "soon" })]) }));
    expect(r.items[0]).not.toHaveProperty("addedAt");
  });
  it("accepts a leading byte-order mark", () => {
    expect(parseBookmarkJson(`\uFEFF${CHROME}`).recognized).toBe(true);
  });
  it("stops at a depth of 64 folders without failing", () => {
    let node: unknown = folder("deep", [url("bottom", "https://bottom.example/")]);
    for (let i = 0; i < 200; i++) node = folder(`f${i}`, [node]);
    const r = parseBookmarkJson(chrome({ bookmark_bar: node, other: folder("Other bookmarks", [url("ok", "https://ok.example/")]) }));
    expect(r.items.map((i) => i.url)).toEqual(["https://ok.example/"]);
  });
  it("survives hostile keys and wrong types", () => {
    const hostile = '{"roots":{"__proto__":{"type":"folder","children":[{"type":"url","url":"https://p.example/","name":5}]},"x":7,"y":null,"bookmark_bar":{"type":"folder","name":{"a":1},"children":"no"}}}';
    const r = parseBookmarkJson(hostile);
    expect(r.items.map((i) => i.url)).toEqual(["https://p.example/"]);
    expect(({} as Record<string, unknown>).type).toBeUndefined();
  });
});

describe("parseBookmarkJson: Firefox", () => {
  const imp = parseBookmarkJson(FIREFOX);
  it("reads the menu, toolbar and unfiled folders, skipping separators and the tag folder", () => {
    expect(imp.items.map((i) => i.url)).toEqual(["https://menu.example/", "https://daily.example/", "https://unfiled.example/"]);
    expect(imp.items.map((i) => i.folder)).toEqual([null, "News", null]);
    expect(imp.items[1]?.path).toEqual(["Bookmarks Toolbar", "News"]);
    expect(imp.skipped.duplicate).toBe(0);
  });
  it("converts the added date from microseconds", () => {
    expect(imp.items[0]?.addedAt).toBe(1700000000000);
  });
  it("counts a place: query as an unsafe address", () => {
    const r = parseBookmarkJson(JSON.stringify({ root: "placesRoot", children: [box("toolbarFolder", "Bookmarks Toolbar", [place("Recent", "place:sort=14"), place("Ok", "https://ok.example/")])] }));
    expect(r.skipped.unsafe).toBe(1);
    expect(r.items).toHaveLength(1);
  });
});

describe("parseBookmarkJson: other text", () => {
  const none = { items: [], folders: [], found: 0, skipped: { unsafe: 0, duplicate: 0, overCap: 0 }, recognized: false };
  it.each([["", "empty"], ["not json", "text"], ["[1,2]", "an array"], ['{"hello":"world"}', "another object"], ['{"roots":[]}', "roots that is not an object"], ["null", "null"]])(
    "does not recognise %j (%s)", (text) => { expect(parseBookmarkJson(text)).toEqual(none); });
  it("is not recognised when the shape is right but there are no links", () => {
    expect(parseBookmarkJson(chrome({ bookmark_bar: folder("Bookmarks bar", []) })).recognized).toBe(false);
  });
  it("refuses text over the read limit instead of truncating it", () => {
    expect(parseBookmarkJson(chrome({ bookmark_bar: folder("b", [url("a", "https://a.example/")]) }) + " ".repeat(8 * 1024 * 1024)).recognized).toBe(false);
  });
});

describe("saved pages from other tools", () => {
  it("reads Pocket's page and CSV, Instapaper's CSV and Readwise Reader's, each in a folder of its own", () => {
    const pocket = '<!DOCTYPE html><html><head><title>Pocket Export</title></head><body><h1>Unread</h1><ul><li><a href="https://a.example/?x=1&amp;y=2" time_added="1551644651" tags="a">A &amp; B</a></li></ul><h1>Read Archive</h1><ul><li><a href="https://b.example/" time_added="1" tags="">B</a></li><li><a href="javascript:x">C</a></li></ul></body></html>';
    expect(parseBookmarkFile(pocket)).toMatchObject({ items: [{ url: "https://a.example/?x=1&y=2", title: "A & B", folder: "Pocket", addedAt: 1551644651000 }, { url: "https://b.example/", folder: "Pocket archive" }], folders: ["Pocket", "Pocket archive"], skipped: { unsafe: 1 }, recognized: true });
    expect(parseBookmarkFile("title,url,time_added,tags,status\r\nA,https://a.example/,1551644651,,unread\r\n\"B, too\",https://b.example/,1551644651,,archive\r\n").items.map((i) => [i.title, i.folder])).toEqual([["A", "Pocket"], ["B, too", "Pocket archive"]]);
    expect(parseBookmarkFile("\ufeffURL,Title,Selection,Folder,Timestamp\nhttps://a.example/,A,,Unread,1551644651\nhttps://c.example/,C,words,Harbours,1551644651\n", { existing: ["https://a.example/"] })).toMatchObject({ items: [{ title: "C", folder: "Harbours" }], skipped: { duplicate: 1 } });
    expect(parseBookmarkFile("Title,URL,ID,Document tags,Saved date,Reading progress,Location,Seen\nA,https://a.example/,1,,2024-01-02 03:04:05+00:00,0,later,True\n").items).toEqual([{ url: "https://a.example/", title: "A", folder: "Readwise Reader", path: ["Readwise Reader"], addedAt: Date.UTC(2024, 0, 2, 3, 4, 5) }]);
  });
  it("leaves any other table, and a list of addresses, to be read as before", () => {
    expect(parseBookmarkFile("name,url\nA,https://a.example/\n").recognized).toBe(false);
    expect(parseBookmarkFile("https://a.example/\nhttps://b.example/\n").recognized).toBe(false);
  });
});

describe("parseBookmarkFile", () => {
  const HTML = `<DL><p><DT><H3>Reading</H3><DL><p><DT><A HREF="https://h.example/">Html one</A></DL><p></DL><p>`;
  it("reads JSON by its content", () => {
    expect(parseBookmarkFile(CHROME).items).toHaveLength(4);
    expect(parseBookmarkFile(`\uFEFF  ${FIREFOX}`).items).toHaveLength(3);
  });
  it("reads HTML as before, identically to the HTML reader", () => {
    expect(parseBookmarkFile(HTML)).toEqual(parseBookmarkHtml(HTML));
    expect(parseBookmarkFile(HTML).items[0]?.folder).toBe("Reading");
  });
  it("gives JSON that is neither shape a not-recognised result, never an error", () => {
    expect(parseBookmarkFile('{"a":1}').recognized).toBe(false);
    expect(parseBookmarkFile('{"broken":').recognized).toBe(false);
  });
});

it("reads a long list whole when the site icons in the file make it very big", () => {
  const icon = `data:image/png;base64,${"A".repeat(2600)}`;
  const rows = Array.from({ length: 4000 }, (_, i) => `<DT><A HREF="https://s${i}.example/" ICON="${icon}">Site ${i}</A>`);
  const r = parseBookmarkHtml(`<DL><p>\n${rows.join("\n")}\n</DL><p>`, { max: Number.POSITIVE_INFINITY });
  expect(r.found).toBe(4000);
  expect(r.items.at(-1)).toMatchObject({ url: "https://s3999.example/", title: "Site 3999" });
});

it("keeps a person's own folder named Favorites or Menu that sits in the browser's bookmarks bar", () => {
  const html = `<DL><p><DT><H3 PERSONAL_TOOLBAR_FOLDER="true">Bookmarks bar</H3><DL><p>
    <DT><H3>Favorites</H3><DL><p><DT><A HREF="https://a.example">A</A></DL><p></DL><p></DL><p>`;
  expect(parseBookmarkHtml(html).items[0]?.folder).toBe("Favorites");
  const json = { roots: { bookmark_bar: { type: "folder", name: "Bookmarks bar", children: [{ type: "folder", name: "Menu", children: [{ type: "url", name: "A", url: "https://a.example" }] }] } } };
  expect(parseBookmarkFile(JSON.stringify(json)).items[0]?.folder).toBe("Menu");
});

it("files bookmarks in a folder whose long name is cut at a space", () => {
  const html = `<DL><DT><H3>${"a".repeat(79)} tail</H3><DL><DT><A HREF="https://a.example">A</A></DL></DL>`;
  let n = 0;
  const { state } = mergeBookmarkImport({ folders: [], items: [] }, parseBookmarkHtml(html), (p) => `${p}${n++}`);
  expect(state.items[0]?.folder).toBe(state.folders[0]?.id);
});
