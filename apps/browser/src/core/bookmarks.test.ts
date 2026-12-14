import { describe, expect, it } from "vitest";
import { folderUrls, OPEN_ALL_CAP } from "./bookmarks";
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
