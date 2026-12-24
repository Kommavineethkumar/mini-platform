import { describe, expect, it } from "vitest";
import { addBookmark, addFolder, BOOKMARK_TABS_MAX, bookmarkAddressTaken, defaultFolderName, editBookmark, emptyBookmarks, FOLDER_NAME_MAX, folderUrls, moveBookmark, OPEN_ALL_CAP, planTabBookmarks, readBookmarkOrder, removeBookmark, removeFolder, restoreBookmark, restoreFolder, sortBookmarks, undoTabBookmarks, uniqueFolderName } from "./bookmarks";
import type { Bookmark, BookmarksState } from "./types";

const mark = (id: string, url: string, folder: string | null): Bookmark => ({ id, url, title: id, folder, addedAt: 1 });
const state = (items: Bookmark[]): BookmarksState => ({ folders: [{ id: "f", name: "Folder" }, { id: "g", name: "Other" }], items });

describe("editBookmark", () => {
  const s = state([{ ...mark("a", "https://a.test/x", "f"), private: true }, mark("b", "https://b.test/", null)]);
  it("changes the name, folder and address in place, and keeps the rest", () => {
    expect(editBookmark(s, "a", { title: "New", folder: "g", url: "https://c.test/" }).items).toEqual([{ id: "a", url: "https://c.test/", title: "New", folder: "g", addedAt: 1, private: true }, s.items[1]]);
    expect(editBookmark(s, "a", { title: "", folder: null }).items[0]).toMatchObject({ title: "a", folder: null, url: "https://a.test/x" });
  });
  it("knows an address another bookmark has, however it is written, and not the bookmark's own", () => {
    expect(bookmarkAddressTaken(s, "a", "http://www.B.test")).toBe(true);
    expect(bookmarkAddressTaken(s, "a", "http://a.test/x/")).toBe(false);
  });
});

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

describe("restoreFolder", () => {
  const folders = [{ id: "f", name: "Reading" }, { id: "g", name: "Home" }, { id: "h", name: "Work" }];
  const s: BookmarksState = { folders, items: [mark("a", "https://a.test/", "g"), mark("b", "https://b.test/", null), mark("c", "https://c.test/", "g")] };
  const receipt = { folder: { id: "g", name: "Home" }, index: 1, ids: ["a", "c"] };
  it("puts a deleted folder back in its place with the bookmarks that were in it", () => {
    expect(restoreFolder(removeFolder(s, "g"), receipt)).toEqual(s);
  });
  it("leaves a bookmark where the person has filed it since", () => {
    const back = restoreFolder(moveBookmark(removeFolder(s, "g"), "a", "h"), receipt);
    expect(back.items.map((b) => b.folder)).toEqual(["h", null, "g"]);
  });
  it("changes nothing when the folder is back already or another one has its name", () => {
    expect(restoreFolder(s, receipt)).toBe(s);
    const taken = addFolder(removeFolder(s, "g"), "new", "home");
    expect(restoreFolder(taken, receipt)).toBe(taken);
  });
});

describe("planTabBookmarks", () => {
  const pages = (...ids: string[]) => ids.map((id) => ({ url: `https://${id}.test/`, title: `Page ${id}` }));
  let n = 0;
  const opts = (extra: Partial<Parameters<typeof planTabBookmarks>[2]> = {}) => ({ folderName: "Trip", folderId: "f1", newId: () => `b${++n}`, at: 5, ...extra });

  it("puts every page in a new folder, in order", () => {
    n = 0;
    const plan = planTabBookmarks(emptyBookmarks(), pages("a", "b"), opts());
    expect(plan.added).toBe(2);
    expect(plan.state.folders).toEqual([{ id: "f1", name: "Trip" }]);
    expect(plan.state.items.map((b) => [b.url, b.folder, b.addedAt])).toEqual([["https://a.test/", "f1", 5], ["https://b.test/", "f1", 5]]);
    expect(plan.ids).toEqual(["b1", "b2"]);
  });

  it("skips a page that is already bookmarked and leaves it where it is", () => {
    const start = addBookmark(emptyBookmarks(), { id: "old", url: "https://a.test", title: "A", folder: null, at: 1 });
    const plan = planTabBookmarks(start, pages("a", "b"), opts());
    expect(plan.alreadyHad).toBe(1);
    expect(plan.added).toBe(1);
    expect(plan.state.items.find((b) => b.id === "old")?.folder).toBeNull();
  });

  it("makes no folder when every page is already saved", () => {
    const start = addBookmark(emptyBookmarks(), { id: "old", url: "https://a.test/", title: "A", at: 1 });
    const plan = planTabBookmarks(start, pages("a"), opts());
    expect(plan.added).toBe(0);
    expect(plan.state).toBe(start);
  });

  it("counts two tabs on one address once", () => {
    const plan = planTabBookmarks(emptyBookmarks(), [...pages("a"), { url: "https://www.a.test", title: "again" }], opts());
    expect(plan.added).toBe(1);
  });

  it("stops at the cap and says how many were left out", () => {
    const many = Array.from({ length: BOOKMARK_TABS_MAX + 3 }, (_, i) => ({ url: `https://s.test/${i}`, title: "t" }));
    const plan = planTabBookmarks(emptyBookmarks(), many, opts());
    expect(plan.added).toBe(BOOKMARK_TABS_MAX);
    expect(plan.left).toBe(3);
  });

  it("falls back to the address for an empty title and cuts a long one", () => {
    const plan = planTabBookmarks(emptyBookmarks(), [{ url: "https://a.test/", title: "  " }, { url: "https://b.test/", title: "x".repeat(900) }], opts());
    expect(plan.state.items[0]?.title).toBe("https://a.test/");
    expect(plan.state.items[1]?.title.length).toBe(300);
  });
});

describe("uniqueFolderName", () => {
  const withFolders = (...names: string[]): BookmarksState => ({ items: [], folders: names.map((name, i) => ({ id: `f${i}`, name })) });
  it("keeps a free name", () => expect(uniqueFolderName(withFolders("Other"), "Trip")).toBe("Trip"));
  it("adds a number to a taken name, ignoring case", () => {
    expect(uniqueFolderName(withFolders("trip"), "Trip")).toBe("Trip (2)");
    expect(uniqueFolderName(withFolders("Trip", "Trip (2)"), "Trip")).toBe("Trip (3)");
  });
  it("cuts a long name before numbering it", () => {
    const long = "n".repeat(200);
    const first = uniqueFolderName(withFolders(), long);
    expect(first.length).toBe(FOLDER_NAME_MAX);
    const second = uniqueFolderName(withFolders(first), long);
    expect(second.length).toBeLessThanOrEqual(FOLDER_NAME_MAX);
    expect(second.endsWith(" (2)")).toBe(true);
  });
  it("names an unnamed result by date", () => expect(defaultFolderName(undefined, new Date(2026, 11, 16))).toBe("Open tabs, 16 Dec 2026"));
  it("uses the group's own name", () => expect(defaultFolderName("  Trip ", new Date(2026, 11, 16))).toBe("Trip"));
});

describe("undoTabBookmarks", () => {
  it("removes what was saved and the folder when it is empty", () => {
    const plan = planTabBookmarks(emptyBookmarks(), [{ url: "https://a.test/", title: "A" }], { folderName: "Trip", folderId: "f1", newId: () => "b1", at: 1 });
    expect(undoTabBookmarks(plan.state, { folderId: "f1", ids: ["b1"] })).toEqual(emptyBookmarks());
  });
  it("keeps the folder, and pages added to it since, when it is not empty", () => {
    const plan = planTabBookmarks(emptyBookmarks(), [{ url: "https://a.test/", title: "A" }], { folderName: "Trip", folderId: "f1", newId: () => "b1", at: 1 });
    const later = addBookmark(plan.state, { id: "b9", url: "https://z.test/", title: "Z", folder: "f1", at: 2 });
    const undone = undoTabBookmarks(later, { folderId: "f1", ids: ["b1"] });
    expect(undone.folders).toHaveLength(1);
    expect(undone.items.map((b) => b.id)).toEqual(["b9"]);
  });
  it("changes nothing when it is already gone", () => {
    const s = emptyBookmarks();
    expect(undoTabBookmarks(s, { folderId: "f1", ids: ["b1"] })).toBe(s);
  });
});
