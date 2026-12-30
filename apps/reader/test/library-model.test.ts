// The library's rules: what a PDF counts as, the shelves, the changes and their Undo.
import { describe, expect, it } from "vitest";
import type { DocRecord } from "../src/core";
import { EMPTY_LIBRARY, entriesOf, entryName, filed, FULL, goOnWith, MAX_COLLECTIONS, MAX_ITEMS, nameTaken, NO_MORE_COLLECTIONS, readLibrary, restored, shownIn, sorted, statusOf, swapped, tabsOf, whereLine, withAdded, withCollection, without, withoutCollection, withStatus, type Collection, type Library } from "../src/library/model";
import { readView } from "../src/library/store";
import { updateHome, withPrint } from "../src/home/home";
import { UNREAD } from "../src/stored";

const rec = (path: string, page: number, pages: number, updatedAt = 100, title = path): DocRecord => ({ path, title, page, pages, progress: pages > 1 ? (page - 1) / (pages - 1) : 1, updatedAt });
const know = (path: string, page = 1) => ({ path, title: path, page });
const thesis: Collection = { id: "c1", name: "Thesis", hue: "blue", paths: ["a.pdf"] };

describe("what a PDF counts as", () => {
  it("goes by the page reached until the person says something", () => {
    expect(statusOf(undefined, rec("a.pdf", 1, 9))).toBe("reading");
    expect(statusOf(undefined, rec("a.pdf", 9, 9))).toBe("done");
    expect(statusOf(undefined, undefined)).toBe("next");
  });
  it("keeps to read until the PDF is opened again, and then says how far it is", () => {
    const item = { path: "a.pdf", added: 1, status: "next" as const, at: 200, from: 3 };
    expect(statusOf(item, rec("a.pdf", 3, 9, 100))).toBe("next");
    expect(statusOf(item, rec("a.pdf", 3, 9, 300))).toBe("reading");
    expect(statusOf(item, rec("a.pdf", 9, 9, 300))).toBe("done");
  });
  it("finishes one being read on its last page, but not one read again from there", () => {
    expect(statusOf({ path: "a.pdf", added: 1, status: "reading", at: 200, from: 3 }, rec("a.pdf", 9, 9, 300))).toBe("done");
    expect(statusOf({ path: "a.pdf", added: 1, status: "reading", at: 200, from: 9 }, rec("a.pdf", 9, 9, 300))).toBe("reading");
  });
  it("leaves finished as the person said it, wherever they stopped", () => {
    expect(statusOf({ path: "a.pdf", added: 1, status: "done", at: 200, from: 3 }, rec("a.pdf", 4, 9, 900))).toBe("done");
  });
});

describe("the shelf", () => {
  const lib: Library = { items: [{ path: "later.pdf", added: 500, title: "Later", status: "next", at: 500 }], collections: [thesis] };
  const list = entriesOf(lib, [rec("a.pdf", 2, 10, 300, "Zeta"), rec("b.pdf", 10, 10, 400, "Alpha 10"), rec("c.pdf", 9, 10, 200, "Alpha 9")], new Map([["c.pdf", 90_000]]));
  it("has every PDF with a page and every one put aside, once", () => {
    expect(list.map((e) => [e.path, e.status, e.collections.length])).toEqual([["a.pdf", "reading", 1], ["b.pdf", "done", 0], ["c.pdf", "reading", 0], ["later.pdf", "next", 0]]);
  });
  it("is put in order", () => {
    const paths = (s: Parameters<typeof sorted>[1]) => sorted(list, s).map((e) => e.path);
    expect(paths("read")).toEqual(["later.pdf", "b.pdf", "a.pdf", "c.pdf"]);
    expect(paths("title")).toEqual(["c.pdf", "b.pdf", "later.pdf", "a.pdf"]);
    expect(paths("spent")[0]).toBe("c.pdf");
    expect(paths("left").slice(0, 2)).toEqual(["c.pdf", "a.pdf"]);
  });
  it("shows a tab only with something under it, and keeps the one in use", () => {
    const one = list.slice(0, 1);
    expect(tabsOf(one, "all").map((t) => t.value)).toEqual(["all", "reading"]);
    expect(tabsOf(one, "done").map((t) => t.value)).toEqual(["all", "reading", "done"]);
  });
  it("filters by status and collection, and goes on with the one read last", () => {
    expect(shownIn(list, "reading", null)).toHaveLength(2);
    expect(shownIn(list, "all", "c1").map((e) => e.path)).toEqual(["a.pdf"]);
    expect(goOnWith(list)?.path).toBe("a.pdf");
  });
  it("says where the person is in words", () => {
    expect(list.map((e) => whereLine(e))).toEqual(["Page 2 of 10", "Finished · 10 pages", "Page 9 of 10", "To read"]);
    expect(entryName({ ...(list[0] as (typeof list)[0]), readAt: 0 })).toBe("Zeta, Page 2 of 10");
  });
});

describe("changes", () => {
  it("mark, add, file and remove, and Undo puts back only what it touched", () => {
    const start: Library = { items: [], collections: [thesis] };
    const marked = withStatus(start, [know("a.pdf", 4)], "done", 50);
    expect(marked.items).toEqual([{ path: "a.pdf", added: 50, title: "a.pdf", status: "done", at: 50, from: 4 }]);
    const later = withAdded(marked, [know("b.pdf"), know("a.pdf")], 60);
    expect(later.items.map((i) => [i.path, i.status])).toEqual([["b.pdf", "next"], ["a.pdf", "done"]]);
    expect(restored(later, start, ["a.pdf"], []).items.map((i) => i.path)).toEqual(["b.pdf"]);
    const inside = filed(later, "c1", ["b.pdf", "a.pdf"], true);
    expect(inside.collections[0]?.paths).toEqual(["a.pdf", "b.pdf"]);
    const gone = without(inside, ["a.pdf"]);
    expect([gone.items.map((i) => i.path), gone.collections[0]?.paths]).toEqual([["b.pdf"], ["b.pdf"]]);
    expect(restored(gone, inside, ["a.pdf"], ["c1"]).collections[0]?.paths).toEqual(["a.pdf", "b.pdf"]);
  });
  it("a removed collection comes back in its place, and a new one goes", () => {
    const two = withCollection({ items: [], collections: [thesis] }, { id: "c2", name: "House", hue: "green", paths: [] });
    expect(restored(withoutCollection(two, "c1"), two, [], ["c1"]).collections.map((c) => c.id)).toEqual(["c1", "c2"]);
    expect(restored(two, { items: [], collections: [thesis] }, [], ["c2"]).collections.map((c) => c.id)).toEqual(["c1"]);
    expect(nameTaken(two, " house ")).toBe(true);
    expect(nameTaken(two, "House", "c2")).toBe(false);
  });
  it("lets go of the one put in longest ago that says nothing", () => {
    const full: Library = { items: Array.from({ length: MAX_ITEMS }, (_, i) => ({ path: `d${i}.pdf`, added: i + 1, ...(i === 0 ? { status: "done" as const, at: 1 } : {}) })), collections: [] };
    const next = withAdded(full, [know("new.pdf")], 9999).items;
    expect(next).toHaveLength(MAX_ITEMS);
    expect([next[0]?.path, next.some((i) => i.path === "d0.pdf"), next.some((i) => i.path === "d1.pdf")]).toEqual(["new.pdf", true, false]);
  });
});

describe("no room", () => {
  it("refuses the PDF or the collection there is no room for, and lets nothing go that the person said", () => {
    const full: Library = { items: Array.from({ length: MAX_ITEMS }, (_, i) => ({ path: `d${i}.pdf`, added: i + 1, status: "next" as const, at: 1 })), collections: Array.from({ length: MAX_COLLECTIONS }, (_, i) => ({ ...thesis, id: `c${i}` })) };
    expect(() => withAdded(full, [know("new.pdf")], 9999)).toThrow(FULL);
    expect(() => withCollection(full, { ...thesis, id: "new" })).toThrow(NO_MORE_COLLECTIONS);
    expect(withStatus(full, [know("d0.pdf", 4)], "done", 5).items).toHaveLength(MAX_ITEMS);
    expect(withCollection(full, { ...thesis, id: "c1", name: "Other" }).collections[1]?.name).toBe("Other");
  });
});

describe("what is stored", () => {
  it("is not written over when it is a newer Reader's, or cut short", async () => {
    for (const held of [{ v: 2, items: [{ path: "a.pdf" }] }, "{\"v\":1,\"it"]) {
      let wrote = 0;
      const kv = { get: async () => held, set: async () => { wrote++; }, compareExchange: async () => { wrote++; return true; } };
      await expect(swapped(kv, "k", "w", readLibrary, (l) => withAdded(l, [know("mine.pdf")], 5))).rejects.toThrow(UNREAD);
      await expect(updateHome(kv, "w", (h) => withPrint(h, "a.pdf", "a.b", 5))).rejects.toThrow(UNREAD);
      expect(wrote).toBe(0);
    }
  });
  it("is read entry by entry: a bad one is left out, never the lot", () => {
    expect(readLibrary({ v: 1, items: [{ path: "a.pdf", added: 5, status: "nope" }, { path: "../x.pdf" }, null, { path: "a.pdf" }], collections: [{ id: "c", name: "  My   list ", hue: "pink", paths: ["a.pdf", 4, "b.txt", "a.pdf"] }, { id: "c", name: "Twice" }, { name: "No id" }] }))
      .toEqual({ items: [{ path: "a.pdf", added: 5 }], collections: [{ id: "c", name: "My list", hue: "blue", paths: ["a.pdf"] }] });
    expect(readLibrary({ v: 2, items: [{ path: "a.pdf" }] })).toBe(EMPTY_LIBRARY);
    expect(readView({ open: 1, list: true, sort: "size" })).toEqual({ open: false, list: true, sort: "read" });
  });
  it("is changed on top of what another pane wrote meanwhile", async () => {
    let held: unknown = { v: 1, items: [], collections: [] }, first = true;
    const kv = {
      get: async () => structuredClone(held), set: async () => { throw new Error("not swapped"); },
      compareExchange: async (_k: string, was: unknown, next: unknown) => {
        if (first) { first = false; held = { v: 1, items: [{ path: "other.pdf", added: 1 }], collections: [] }; }
        if (JSON.stringify(was) !== JSON.stringify(held)) return false;
        held = next;
        return true;
      },
    };
    await swapped(kv, "k", "w", readLibrary, (l) => withAdded(l, [know("mine.pdf")], 5));
    expect(readLibrary(held).items.map((i) => i.path)).toEqual(["mine.pdf", "other.pdf"]);
  });
});
