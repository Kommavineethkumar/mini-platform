import { describe, expect, it } from "vitest";
import { fileBookmarks, fileBookmarksBack, putBookmarksBack, takeBookmarks } from "./bookmarks";

const s = {
  folders: [{ id: "f1", name: "Reading" }, { id: "f2", name: "Work" }],
  items: ["a", "b", "c", "d"].map((id, i) => ({ id, url: `https://${id}.test/`, title: id, folder: i === 1 ? "f1" : null, addedAt: i })),
};

describe("several bookmarks at once", () => {
  it("puts back only what is still missing", () => {
    const { state, taken } = takeBookmarks(s, new Set(["a", "c", "gone"]));
    expect(state.items.map((x) => x.id)).toEqual(["b", "d"]);
    expect(putBookmarksBack(state, taken)).toEqual(s);
    const savedAgain = { ...state, items: [...state.items, { id: "new", url: "https://a.test/", title: "a", folder: null, addedAt: 9 }] };
    expect(putBookmarksBack(savedAgain, taken).items.map((x) => x.id)).toEqual(["b", "d", "c", "new"]);
    expect(takeBookmarks(s, new Set(["gone"])).state).toBe(s);
  });

  it("files back only what is still where it was put", () => {
    const { state, filed } = fileBookmarks(s, new Set(["a", "b"]), "f2");
    expect(state.items.map((x) => x.folder)).toEqual(["f2", "f2", null, null]);
    expect(fileBookmarksBack(state, filed, "f2")).toEqual(s);
    const movedOn = { folders: [{ id: "f2", name: "Work" }], items: state.items.map((x) => (x.id === "a" ? { ...x, folder: null } : x)) };
    expect(fileBookmarksBack(movedOn, filed, "f2").items.map((x) => x.folder)).toEqual([null, null, null, null]);
    expect(fileBookmarks(s, new Set(["a"]), "gone")).toEqual({ state: s, filed: [] });
  });
});

it("puts thousands back at once, each in its place, without a long wait", () => {
  const items = Array.from({ length: 6000 }, (_, i) => ({ id: `b${i}`, url: `https://s${i}.example/p`, title: `${i}`, folder: null, addedAt: i }));
  const s = { folders: [], items };
  const { state, taken } = takeBookmarks(s, new Set(items.filter((_, i) => i % 5).map((b) => b.id)));
  const before = performance.now();
  expect(putBookmarksBack(state, taken)).toEqual(s);
  // One bookmark at a time took more than five seconds here; in one pass it is a few milliseconds.
  expect(performance.now() - before).toBeLessThan(1500);
});
