// What changed on the watched pages: what is new, in which order, and on which row it is said.
import { describe, expect, it } from "vitest";
import { isUpdateId, newUpdates, oneLine, placeUpdates, updateOfNews, updateTitle, updateWhat, type PageUpdate } from "./pageUpdates";
import type { Tab } from "./types";

const up = (id: string, over: Partial<PageUpdate> = {}): PageUpdate => ({ id, url: `https://${id}.example.com/page?token=abc`, title: `Page ${id}`, at: 100, ...over });
const tab = (id: string, url: string, over: Partial<Tab> = {}): Tab => ({ id, url, title: id, pinned: false, private: false, agent: false, lastActive: 1, ...over });
const ids = (l: readonly PageUpdate[]) => l.map((u) => u.id);

describe("newUpdates", () => {
  it("lists them newest first", () => {
    expect(ids(newUpdates([up("a", { at: 1 }), up("b", { at: 3 }), up("c", { at: 2 })]))).toEqual(["b", "c", "a"]);
  });
  it("counts a watch once, by its newest change", () => {
    expect(newUpdates([up("a", { at: 9 }), up("a", { at: 1 })])).toMatchObject([{ at: 9 }]);
  });
  it("leaves out addresses that are not of the web and anything unreadable", () => {
    const bad = [null, 3, "x", {}, up("j", { url: "javascript:alert(1)" }), up("f", { url: "file:///etc/hosts" }), up("n", { at: Number.NaN }), up("a b"), up("x".repeat(101))];
    expect(newUpdates(bad as PageUpdate[])).toEqual([]);
    for (const v of [undefined, null, "nope", {}]) expect(newUpdates(v as never)).toEqual([]);
  });
});

describe("the words", () => {
  it("falls back to the site, and to Changed", () => {
    expect(updateTitle(up("a", { title: " \n " }))).toBe("a.example.com");
    expect(updateWhat(up("a"))).toBe("Changed");
    expect(updateWhat(up("a", { what: "Price is\nnow  $89" }))).toBe("Price is now $89");
  });
  it("is one line without characters that hide or turn text, cut by whole characters", () => {
    expect(oneLine("a\u202egnp.exe\u200b\u2028b", 40)).toBe("a gnp.exe b");
    expect(oneLine("👍🏽".repeat(100), 5).endsWith("…")).toBe(true);
    expect([...oneLine("x".repeat(1e6), 10)]).toHaveLength(10);
    expect(oneLine(5, 10)).toBe("");
  });
});

describe("placeUpdates", () => {
  it("says a change once: on the open tab that shows the page, else in the list", () => {
    const p = placeUpdates([up("a", { at: 1 }), up("b", { at: 2 })], [tab("t1", "https://www.a.example.com/page/?token=abc".replace("www.", ""))]);
    expect([...p.tabs].map(([t, u]) => [t, u.id])).toEqual([["t1", "a"]]);
    expect(ids(p.others)).toEqual(["b"]);
  });
  it("picks the tab used last, and one row for two watches of one page", () => {
    const url = "https://shop.example.com/x";
    const p = placeUpdates([up("a", { url, at: 1 }), up("b", { url, at: 2 })], [tab("old", url, { lastActive: 1 }), tab("new", url, { lastActive: 9 })]);
    expect([...p.tabs].map(([t, u]) => [t, u.id])).toEqual([["new", "b"]]);
    expect(p.others).toEqual([]);
  });
  it("never puts it on a private, agent, Peek or snoozed tab", () => {
    const u = up("a");
    for (const over of [{ private: true }, { agent: true }, { peek: true as const }, { snoozedUntil: 5 }]) {
      const p = placeUpdates([u], [tab("t", u.url, over)]);
      expect(p.tabs.size).toBe(0);
      expect(ids(p.others)).toEqual(["a"]);
    }
  });
});

describe("updateOfNews", () => {
  const news = { id: "a", url: "https://a.example.com/", title: "Page a", at: 5 };
  it("puts the page's own words in quotes: the new ones, else the line that is gone", () => {
    expect(updateOfNews({ ...news, quote: "…“On sale” now", added: ["x"] })).toEqual({ ...news, what: "“…\"On sale\" now”", quote: "“On sale” now" });
    expect(updateOfNews({ ...news, added: ["Doors at nine"], gone: ["Doors at eight"] })).toMatchObject({ what: "“Doors at nine”", quote: "Doors at nine" });
    expect(updateOfNews({ ...news, gone: ["Sold out"] })).toEqual({ ...news, what: "No longer says “Sold out”" });
    expect(updateOfNews({ ...news, quote: "₹1,599 ₹1,049", now: "It costs ₹1,049 now" })).toEqual({ ...news, what: "It costs ₹1,049 now", quote: "₹1,599 ₹1,049" });
    expect(updateOfNews(news)).toEqual(news);
  });
});

it("an id is one that can stand in a row and in an address", () => {
  expect([isUpdateId("w_1.a-b"), isUpdateId("a/b"), isUpdateId(""), isUpdateId(3)]).toEqual([true, false, false, false]);
});
