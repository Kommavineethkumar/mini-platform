// Read later's saved copy: what is kept of an article, what a stored one may hold, and the reading place.
import { describe, expect, it } from "vitest";
import { cleanPlace, laterArticle, laterCopyOf, minutesLeftOf, readLaterCopy } from "./laterCopy";
import { addLater, copiesToDrop, emptyLater, readLaterList, setLaterCopy, setLaterPlace, setLaterRead, type LaterList } from "./readLater";
import type { Block } from "./reader";

const URL_ = "https://a.example/story";
const article = (blocks: Block[]) => ({ title: "Tides", byline: "Ada", siteName: "Harbour", blocks });

describe("the copy", () => {
  it("keeps words, links and tables, and no pictures or notes", () => {
    const copy = laterCopyOf(article([
      { t: "p", text: "See the quay", links: [{ start: 4, end: 12, url: "https://b.example/" }], refs: [{ at: 1, note: "n1" }] },
      { t: "figure", text: "A boat", alt: "Boat", src: "data:image/png;base64,AAAA" },
      { t: "table", text: "a\tb", rows: [["a", "b"]], head: true },
    ]), URL_, 5);
    expect(copy?.blocks).toEqual([{ t: "p", text: "See the quay", links: [{ start: 4, end: 12, url: "https://b.example/" }] }, { t: "table", text: "a\tb", rows: [["a", "b"]], head: true }]);
    expect(readLaterCopy(JSON.parse(JSON.stringify(copy)))).toEqual(copy);
  });

  it("keeps the beginning of a very long page and says it is cut", () => {
    const copy = laterCopyOf(article([{ t: "p", text: "x".repeat(60) }, { t: "p", text: "y".repeat(60) }]), URL_, 5, 100);
    expect(copy).toMatchObject({ cut: true, blocks: [{ t: "p" }] });
    expect(laterCopyOf(article([{ t: "p", text: "" }]), URL_, 5)).toBeNull();
  });

  it("refuses what is not a copy, and drops a link that is not a web address", () => {
    for (const raw of [undefined, "x", { v: 2 }, { v: 1, url: "javascript:1", savedAt: 1, blocks: [{ t: "p", text: "a" }] }, { v: 1, url: URL_, savedAt: 1, blocks: [{ t: "script", text: "a" }] }]) expect(readLaterCopy(raw)).toBeNull();
    const read = readLaterCopy({ v: 1, url: URL_, savedAt: 1, blocks: [{ t: "p", text: "abc", links: [{ start: 0, end: 2, url: "javascript:alert(1)" }, { start: 0, end: 9, url: URL_ }] }] });
    expect(read?.blocks).toEqual([{ t: "p", text: "abc" }]);
  });

  it("reads as an article, named by the list when it has no title", () => {
    const copy = laterCopyOf({ title: "", byline: "", siteName: "", blocks: [{ t: "p", text: "word ".repeat(460) }] }, URL_, 5);
    expect(copy && laterArticle(copy, "My name")).toMatchObject({ url: URL_, title: "My name", minutes: 2, words: 460 });
  });
});

describe("the row", () => {
  const list = (): LaterList => ({ v: 1, items: [{ id: "a", url: URL_, title: "", addedAt: 1 }] });
  it("carries its copy and place through storage, and refuses a place that cannot be one", () => {
    const s = setLaterPlace(setLaterCopy(list(), "a", 9), "a", { block: 4, into: 0.5, done: 0.25 });
    expect(readLaterList(JSON.parse(JSON.stringify(s)))).toEqual(s);
    expect(setLaterCopy(s, "a", null).items[0]).not.toHaveProperty("copyAt");
    for (const p of [{ block: -1, into: 0, done: 0 }, { block: 1, into: 2, done: 0 }, { block: 1.5, into: 0, done: 0 }, null]) expect(cleanPlace(p)).toBeUndefined();
  });

  it("keeps the place of a page saved again while it waits, and starts over once it was read", () => {
    const s = setLaterPlace(setLaterCopy(list(), "a", 9), "a", { block: 4, into: 0, done: 0.4 });
    expect(addLater(s, { id: "n", url: URL_, title: "", at: 5 }).list.items[0]).toMatchObject({ id: "a", copyAt: 9, place: { block: 4 } });
    const again = addLater(setLaterRead(s, "a", 3), { id: "n", url: URL_, title: "", at: 5 }).list.items[0];
    expect(again?.copyAt).toBe(9);
    expect(again).not.toHaveProperty("place");
  });

  it("says how much is left only once it was started", () => {
    expect(minutesLeftOf({ minutes: 10 })).toBeUndefined();
    expect(minutesLeftOf({ minutes: 10, place: { block: 0, into: 0, done: 0 } })).toBeUndefined();
    expect(minutesLeftOf({ minutes: 10, place: { block: 3, into: 0, done: 0.75 } })).toBe(3);
    expect(minutesLeftOf({ minutes: 10, place: { block: 9, into: 0, done: 1 } })).toBe(1);
  });

  it("gives up the copies of pages read longest ago, never one still waiting", () => {
    const s: LaterList = { v: 1, items: [{ id: "a", url: "https://x.example/a", title: "", addedAt: 1, copyAt: 1, readAt: 9 }, { id: "b", url: "https://x.example/b", title: "", addedAt: 1, copyAt: 1, readAt: 5 }, { id: "c", url: "https://x.example/c", title: "", addedAt: 1, copyAt: 1 }] };
    expect(copiesToDrop(s, "new", 4)).toEqual([]);
    expect(copiesToDrop(s, "new", 3)).toEqual(["b"]);
    expect(copiesToDrop(s, "c", 3)).toEqual([]);
    expect(copiesToDrop(s, "new", 1)).toBeNull();
    expect(copiesToDrop(emptyLater(), "new", 1)).toEqual([]);
  });
});
