// Passages marked in Reader, Read later, pieces of pages and site searches: what cannot be read of them stays beside what is changed.
import { beforeEach, describe, expect, it } from "vitest";
import { highlightId, pageKey, readStore, removeHighlight, storeOver, type Highlight } from "./core/highlights";
import { laterOver, readLaterList, type LaterList } from "./core/readLater";
import { readSiteSearches, siteSearchesOver } from "./core/siteSearch";
import { KV } from "./core/types";
import { highlight, forgetHighlight } from "./highlights";
import { mini, ready } from "./mini";
import { piecesOver } from "./pieces/piece";
import { changeReadLater } from "./readLater";
import { settings } from "./state";

const NOT_READ = "could not be read. Nothing was changed", URL = "https://a.example/story", KEY = pageKey(URL) as string;
const good = (text: string): Highlight => readStore({ [KEY]: { url: URL, title: "A", items: [{ id: highlightId(), parts: [{ block: 0, start: 0, end: text.length, text }], color: "yellow", at: 5 }], updatedAt: 5 } })[KEY]?.items[0] as Highlight;
beforeEach(async () => { await ready(); for (const k of [KV.highlights, KV.readLater]) await mini.kv.delete(k); });

describe("highlights", () => {
  const oddPage = { v: 2, address: "https://b.example/", marks: ["The best line of the book"] };
  it("a page, and a passage, that cannot be read stay with the rest", () => {
    const item = good("one"), odd = { id: "h_9", range: [1, 9] }, page = { url: URL, title: "A", items: [item, odd], updatedAt: 5 }, raw = { "https://b.example/": oddPage, [KEY]: page }, read = readStore(raw);
    expect(Object.keys(read)).toEqual([KEY]);
    expect(storeOver(raw, read)).toEqual({ [KEY]: { ...read[KEY], items: [item, odd] }, "https://b.example/": oddPage });
    // The last one that shows is taken off: the page stays for the one that does not.
    expect(storeOver(raw, removeHighlight(read, KEY, item.id))).toMatchObject({ [KEY]: { items: [odd] }, "https://b.example/": oddPage });
    expect(storeOver(undefined, read)).toEqual(read);
    expect(() => storeOver([oddPage], read)).toThrow(NOT_READ);
  });
  it("marking another passage keeps them, in the real store", async () => {
    settings.value = { ...settings.value, labsGathered: true };
    await mini.kv.set(KV.highlights, { "https://b.example/": oddPage });
    const id = await highlight({ url: URL, title: "A" }, [{ text: "Hello there", block: 0, start: 0, end: 11 }], "yellow");
    expect(id).toBeTruthy();
    expect(await mini.kv.get(KV.highlights)).toMatchObject({ [KEY]: { url: URL }, "https://b.example/": oddPage });
    await forgetHighlight({ url: URL, title: "A" }, id ?? "");
    expect(await mini.kv.get(KV.highlights)).toMatchObject({ "https://b.example/": oddPage });
  });
});
it("a page put aside that cannot be read stays in Read later", async () => {
  const odd = { id: "l_9", link: { to: "https://b.example/" } };
  await mini.kv.set(KV.readLater, { v: 1, items: [odd] });
  await changeReadLater((s) => ({ ...s, items: [{ id: "l_1", url: URL, title: "A", addedAt: 5 }, ...s.items] }) as LaterList);
  const now = await mini.kv.get<LaterList>(KV.readLater);
  expect(now?.items).toHaveLength(2);
  expect(now?.items).toContainEqual(odd);
  expect(laterOver(null, { v: 1, items: [] })).toEqual({ v: 1, items: [] });
  expect(readLaterList(now)?.items.map((i) => i.id)).toEqual(["l_1"]);
});
it("pieces and site searches in the same way", () => {
  const odd = { id: "x", shape: "round" };
  expect(piecesOver([odd, null], [])).toEqual([odd]);
  expect(() => piecesOver({ v: 2 }, [])).toThrow(NOT_READ);
  const list = readSiteSearches(null);
  if (!list) throw new Error("no list");
  expect(siteSearchesOver({ items: [...list.items, odd] }, list)).toEqual({ ...list, items: [...list.items, odd] });
  expect(siteSearchesOver(undefined, list)).toEqual(list);
});
