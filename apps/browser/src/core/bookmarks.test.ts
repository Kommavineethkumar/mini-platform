import { describe, expect, it } from "vitest";
import { folderUrls, OPEN_ALL_CAP, readBookmarkOrder, removeBookmark, restoreBookmark, sortBookmarks } from "./bookmarks";
import type { Bookmark, BookmarksState } from "./types";

const mark = (id: string, url: string, folder: string | null): Bookmark => ({ id, url, title: id, folder, addedAt: 1 });
const state = (items: Bookmark[]): BookmarksState => ({ folders: [{ id: "f", name: "Folder" }, { id: "g", name: "Other" }], items });

describe("folderUrls", () => {
  it("lists one folder's pages in the order kept and leaves other folders out", () => {
    const s = state([mark("a", "https://a.test/", "f"), mark("b", "https://b.test/", "g"), mark("c", "https://c.test/", null), mark("d", "https://d.test/", "f")]);
    expect(folderUrls(s, "f")).toEqual(["https://a.test/", "https://d.test/"]);
  });
  it("opens a page saved twice once", () => {
    const s = state([mark("a", "https://a.test/x", "f"), mark("b", "https://www.A.test/x/", "f")]);
    expect(folderUrls(s, "f")).toEqual(["https://a.test/x"]);
  });
  it("is empty for an empty or unknown folder", () => {
    expect(folderUrls(state([]), "f")).toEqual([]);
    expect(folderUrls(state([mark("a", "https://a.test/", "f")]), "nope")).toEqual([]);
  });
  it("does not change the state it reads", () => {
    const s = state([mark("a", "https://a.test/", "f")]);
    const before = JSON.stringify(s);
    folderUrls(s, "f");
    expect(JSON.stringify(s)).toBe(before);
  });
  it("keeps the cap at 20", () => { expect(OPEN_ALL_CAP).toBe(20); });
});

describe("readBookmarkOrder", () => {
  it("keeps a known choice and reads anything else as the order kept", () => {
    expect(readBookmarkOrder("newest")).toBe("newest");
    expect(readBookmarkOrder("title")).toBe("title");
    for (const raw of ["saved", "Title", "", null, undefined, 3, {}]) expect(readBookmarkOrder(raw)).toBe("saved");
  });
});

describe("sortBookmarks", () => {
  const at = (id: string, title: string, addedAt: number, url = `https://${id}.test/`): Bookmark => ({ id, url, title, folder: null, addedAt });
  const items = [at("a", "banana", 3), at("b", "Apple", 1), at("c", "item 10", 2), at("d", "item 9", 3), at("e", "", 2, "https://www.Zebra.test/x")];
  const ids = (xs: readonly Bookmark[]) => xs.map((b) => b.id);

  it("gives back the same array for the order kept", () => {
    expect(sortBookmarks(items, "saved")).toBe(items);
  });
  it("puts the newest first, ties in the order saved", () => {
    expect(ids(sortBookmarks(items, "newest"))).toEqual(["a", "d", "c", "e", "b"]);
  });
  it("sorts titles A to Z ignoring case and reading numbers as numbers; an untitled bookmark sorts by its host", () => {
    expect(ids(sortBookmarks(items, "title"))).toEqual(["b", "a", "d", "c", "e"]);
  });
  it("keeps equal titles in the order saved", () => {
    const same = [at("x", "Docs", 1), at("y", "docs", 2), at("z", "DOCS", 3)];
    expect(ids(sortBookmarks(same, "title"))).toEqual(["x", "y", "z"]);
  });
  it("never changes its input, and handles an empty list", () => {
    const before = JSON.stringify(items);
    sortBookmarks(items, "title");
    sortBookmarks(items, "newest");
    expect(JSON.stringify(items)).toBe(before);
    expect(sortBookmarks([], "newest")).toEqual([]);
  });
});

describe("restoreBookmark", () => {
  const three = () => state([mark("a", "https://a.test/", "f"), mark("b", "https://b.test/", null), mark("c", "https://c.test/", "g")]);
  it("puts a removed bookmark back where it was, folder and all", () => {
    const s = three();
    expect(restoreBookmark(removeBookmark(s, "b"), s.items[1], 1)).toEqual(s);
    expect(restoreBookmark(removeBookmark(s, "a"), s.items[0], 0)).toEqual(s);
    expect(restoreBookmark(removeBookmark(s, "c"), s.items[2], 2)).toEqual(s);
  });
  it("keeps the mark of a bookmark saved from a private tab", () => {
    const item: Bookmark = { ...mark("p", "https://p.test/", null), private: true };
    const s = state([item]);
    expect(restoreBookmark(removeBookmark(s, "p"), item, 0).items[0].private).toBe(true);
  });
  it("clamps an index past the end to the end of a shorter list", () => {
    const s = three();
    expect(restoreBookmark(state([]), s.items[1], 9).items.map((b) => b.id)).toEqual(["b"]);
  });
  it("makes no second copy when the page was saved again meanwhile, or it is already back", () => {
    const s = three();
    const again = state([mark("z", "https://www.B.test/", null)]);
    expect(restoreBookmark(again, s.items[1], 0)).toBe(again);
    expect(restoreBookmark(s, s.items[1], 1)).toBe(s);
  });
  it("files it as Unfiled when its folder was deleted since", () => {
    const s = three();
    const gone: BookmarksState = { folders: [{ id: "g", name: "Other" }], items: [] };
    expect(restoreBookmark(gone, s.items[0], 0).items[0].folder).toBeNull();
  });
});
