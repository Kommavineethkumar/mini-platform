// The person's own bookmarks: what is kept, for whom, and what a row says (bookmarks.ts).
import { describe, expect, it } from "vitest";
import { bookmarksKey, bookmarksOf, bookmarkWords, moveBookmarks, MAX_PAGES, MAX_PDFS, readBookmarks, setBookmark, type Shelf } from "../src/bookmarks";
import type { ReadingModel } from "../src/reading/model";

const store = () => {
  const held = new Map<string, unknown>();
  let before: (() => void) | undefined;
  return {
    held,
    /** Another view writes just before the next change lands. */
    meanwhile: (f: () => void) => { before = f; },
    kv: {
      get: async (k: string, ws?: string) => structuredClone(held.get(`${ws}|${k}`)),
      set: async (k: string, v: unknown, ws?: string) => { held.set(`${ws}|${k}`, structuredClone(v)); },
      compareExchange: async (k: string, was: unknown, next: unknown, ws?: string) => {
        before?.(); before = undefined;
        if (JSON.stringify(held.get(`${ws}|${k}`)) !== JSON.stringify(was)) return false;
        held.set(`${ws}|${k}`, structuredClone(next));
        return true;
      },
    },
  };
};
const id = (n: number) => n.toString(16).padStart(32, "0");

describe("bookmarks", () => {
  it("keeps pages in order, once each, and lets one go", async () => {
    const s: Shelf = { kv: store().kv, workspace: "ws", account: "ana", id: id(1) };
    await setBookmark(s, 9, true);
    await setBookmark(s, 4, true);
    expect(await setBookmark(s, 9, true)).toEqual([4, 9]);
    expect(await setBookmark(s, 4, false)).toEqual([9]);
    expect(await bookmarksOf(s)).toEqual([9]);
    await setBookmark(s, 9, false);
    expect(await bookmarksOf(s)).toEqual([]);
  });

  it("are the signed-in person's own, in one workspace, and hold nothing but numbers", async () => {
    const at = store(), s: Shelf = { kv: at.kv, workspace: "ws", account: "ana", id: id(1) };
    await setBookmark(s, 3, true, 7);
    expect(await bookmarksOf({ ...s, account: "ben" })).toEqual([]);
    expect(await bookmarksOf({ ...s, workspace: "other" })).toEqual([]);
    expect(await bookmarksOf({ ...s, id: id(2) })).toEqual([]);
    expect(at.held.get(`ws|${bookmarksKey("ana")}`)).toEqual([{ id: id(1), pages: [3], at: 7 }]);
  });

  it("adds to what another view kept meanwhile", async () => {
    const at = store(), s: Shelf = { kv: at.kv, workspace: "ws", account: undefined, id: id(1) };
    at.meanwhile(() => at.held.set(`ws|${bookmarksKey(undefined)}`, [{ id: id(1), pages: [2], at: 1 }]));
    expect(await setBookmark(s, 5, true)).toEqual([2, 5]);
  });

  it("go along to the path the same file has now, beside what is there, and back", async () => {
    const at = store(), s: Shelf = { kv: at.kv, workspace: "ws", account: "ana", id: id(1) }, there = { ...s, id: id(2) };
    for (const p of [2, 5]) await setBookmark(s, p, true);
    for (const p of [5, 8]) await setBookmark(there, p, true);
    const moved = await moveBookmarks(s, id(1), id(2));
    expect(moved.count).toBe(2);
    expect([await bookmarksOf(s), await bookmarksOf(there)]).toEqual([[], [2, 5, 8]]);
    await setBookmark(there, 9, true);
    await moved.undo();
    expect([await bookmarksOf(s), await bookmarksOf(there)]).toEqual([[2, 5], [5, 8, 9]]);
    // Nothing to bring, or more than one PDF can keep: all stays as it was.
    expect((await moveBookmarks(s, id(7), id(2))).count).toBe(0);
    at.held.set(`ws|${bookmarksKey("ana")}`, [{ id: id(1), pages: Array.from({ length: MAX_PAGES }, (_, i) => i + 1), at: 1 }, { id: id(2), pages: [999], at: 1 }]);
    expect((await moveBookmarks(s, id(1), id(2))).count).toBe(0);
    expect(await bookmarksOf(there)).toEqual([999]);
  });

  it("says so at the most one PDF can keep, and at the most PDFs, and lets none go", async () => {
    const at = store(), s: Shelf = { kv: at.kv, workspace: "ws", account: "ana", id: id(1) };
    at.held.set(`ws|${bookmarksKey("ana")}`, [{ id: id(1), pages: Array.from({ length: MAX_PAGES }, (_, i) => i + 1), at: 1 }]);
    await expect(setBookmark(s, 999, true)).rejects.toThrow("the most it can keep");
    const many = Array.from({ length: MAX_PDFS + 5 }, (_, i) => ({ id: id(i + 1), pages: [1], at: i }));
    expect(readBookmarks(many)).toHaveLength(MAX_PDFS);
    expect(readBookmarks(many)[0]?.id).toBe(id(MAX_PDFS + 5));
    at.held.set(`ws|${bookmarksKey("ana")}`, many.slice(0, MAX_PDFS));
    const another = { ...s, id: id(MAX_PDFS + 9) };
    await expect(setBookmark(another, 3, true)).rejects.toThrow("Bookmarks are kept in 2,000 PDFs, which is the most.");
    expect(await bookmarksOf({ ...s, id: id(1) })).toEqual([1]);
    expect(await setBookmark(s, 2, true)).toEqual([1, 2]);
  });

  it("reads a damaged list as what is left of it", () => {
    expect(readBookmarks("no")).toEqual([]);
    expect(readBookmarks([null, { id: "x", pages: [1], at: 1 }, { id: id(1), pages: [0, "2", 5, 5, 1.5], at: 1 }, { id: id(2), pages: [], at: 2 }])).toEqual([{ id: id(1), pages: [5], at: 1 }]);
  });
});

it("names a page by its heading, else its first words, else not at all", () => {
  const page = (...texts: string[]) => ({ blocks: texts.map((text) => ({ text })) });
  const model = { pages: [page("7", "The soil is warm in the evening."), page(), page(`Water ${"the rows ".repeat(20)}`)] } as unknown as ReadingModel;
  expect(bookmarkWords(1, [{ title: "Spring", page: 1, level: 1, source: "pdf" }], model)).toBe("Spring");
  expect(bookmarkWords(1, [], model)).toBe("The soil is warm in the evening.");
  expect(bookmarkWords(2, [], model)).toBe("");
  expect(bookmarkWords(1, [], null)).toBe("");
  const long = bookmarkWords(3, [], model);
  expect(long.length).toBeLessThanOrEqual(81);
  expect(long.endsWith("rows…") || long.endsWith("the…")).toBe(true);
});
