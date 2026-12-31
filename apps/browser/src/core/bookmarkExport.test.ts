import { describe, expect, it } from "vitest";
import { bookmarksFile, bookmarksFileName } from "./bookmarkExport";
import { mergeBookmarkImport, parseBookmarkFile } from "./bookmarkImport";
import { emptyBookmarks } from "./bookmarks";

const saved = {
  folders: [{ id: "f1", name: "Food & <drink>" }, { id: "f2", name: "Empty" }],
  items: [
    { id: "a", url: "https://soup.test/?a=1&b=\"2\"", title: "Soup <b>\"hot\"</b> & bread", folder: "f1", addedAt: 1_700_000_000_000 },
    { id: "b", url: "https://plain.test/", title: "Plain", folder: null, addedAt: 1_700_000_001_000 },
    { id: "c", url: "https://lost.test/", title: "Its folder is gone", folder: "gone", addedAt: 1_700_000_002_000 },
  ],
};

describe("bookmarksFile", () => {
  it("comes back the same through Mini's own import", () => {
    let n = 0;
    const back = mergeBookmarkImport(emptyBookmarks(), parseBookmarkFile(bookmarksFile(saved)), (p) => `${p}${n++}`).state;
    const names = new Map(back.folders.map((f) => [f.id, f.name]));
    expect(back.items.map((x) => [x.title, new URL(x.url).searchParams.get("b"), x.folder ? names.get(x.folder) : null, x.addedAt])).toEqual([
      ["Soup <b>\"hot\"</b> & bread", "\"2\"", "Food & <drink>", 1_700_000_000_000],
      ["Plain", null, null, 1_700_000_001_000],
      ["Its folder is gone", null, null, 1_700_000_002_000],
    ]);
  });

  it("brings back a folder that has the name of a browser's own one", () => {
    const own = { folders: [{ id: "f", name: "Favorites" }], items: [{ id: "a", url: "https://soup.test/", title: "Soup", folder: "f", addedAt: 1_700_000_000_000 }] };
    expect(parseBookmarkFile(bookmarksFile(own)).items[0]?.folder).toBe("Favorites");
    // The same name in another browser's file is that browser's own folder.
    expect(parseBookmarkFile(bookmarksFile(own).replace(/ MINI_FOLDER="1"/, "")).items[0]?.folder).toBeNull();
  });

  it("opens with the line other browsers look for, and lets no name become markup", () => {
    const text = bookmarksFile(saved);
    expect(text.startsWith("<!DOCTYPE NETSCAPE-Bookmark-file-1>\n")).toBe(true);
    expect(text).toContain("<H3>Food &amp; &lt;drink&gt;</H3>");
    expect(text).toContain("<H3>Empty</H3>");
    expect(text).not.toContain("<b>");
  });

  it("is named with the day", () => {
    expect(bookmarksFileName(new Date(2026, 0, 5))).toBe("bookmarks-2026-01-05.html");
  });
});
