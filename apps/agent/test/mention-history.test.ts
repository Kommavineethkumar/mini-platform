// "@history": the composer's "@" list offers pages the person visited or bookmarked. Pure helpers and the list order.
import { describe, expect, it } from "vitest";
import { parseAtMentions } from "../src/core/templates";
import { bookmarkPicksFrom, historyPicksFrom, linkChipText, pageKey, suggestPages, type PagePick } from "../src/ui/composerAdd";
import { mentionItems } from "../src/ui/parts";
import type { UiState } from "../src/ui/controller";

const NOW = Date.UTC(2026, 11, 16, 12);
const entry = (o: Record<string, unknown> = {}) => ({ url: "https://www.recipes.example/soup/?q=1#top", title: "Tomato soup", visitedAt: NOW - 1000, by: "you", ...o });
const mark = (o: Record<string, unknown> = {}) => ({ id: "b1", url: "https://docs.example/guide", title: "The guide", folder: null, addedAt: NOW - 5000, ...o });
const pick = (o: Partial<PagePick> = {}): PagePick => ({ key: "docs.example/guide", url: "https://docs.example/guide", title: "The guide", host: "docs.example", from: "bookmark", at: NOW - 5000, ...o });

describe("@history: the mention parser", () => {
  it("reads @history:soup as a history mention", () => {
    expect(parseAtMentions("see @history:soup")).toEqual([{ kind: "history", query: "soup", start: 4, end: 17 }]);
  });
});

describe("@history: pageKey", () => {
  it("makes one key for the same page however it was reached", () => {
    const k = pageKey("https://www.Recipes.example/soup/?q=1#top");
    expect(k).toBe("recipes.example/soup?q=1");
    expect(pageKey("https://user:pw@recipes.example/soup?q=1")).toBe(k);
    expect(pageKey("http://recipes.example/soup")).toBe("recipes.example/soup");
  });
  it("is undefined for a non-web or broken address", () => {
    expect(pageKey("javascript:alert(1)")).toBeUndefined();
    expect(pageKey("not a url")).toBeUndefined();
  });
});

describe("@history: historyPicksFrom", () => {
  it("reads visited pages, newest first per page, with a clean title and host", () => {
    const out = historyPicksFrom({ entries: [entry({ visitedAt: 5 }), entry({ visitedAt: 9, title: "Tomato\nsoup" })] });
    expect(out).toEqual([{ key: "recipes.example/soup?q=1", url: "https://www.recipes.example/soup/?q=1", title: "Tomato soup", host: "recipes.example", from: "history", at: 9 }]);
  });
  it("drops agent visits, project-profile entries, non-web and over-long addresses, and junk rows", () => {
    expect(historyPicksFrom({ entries: [entry({ by: "agent" }), entry({ profile: "project-x" }), entry({ url: "file:///etc/passwd" }), entry({ url: `https://a.example/${"x".repeat(600)}` }), null, 3, "x"] })).toEqual([]);
    expect(historyPicksFrom(undefined)).toEqual([]);
    expect(historyPicksFrom({ entries: "no" })).toEqual([]);
  });
  it("falls back to the host for a title that is empty", () => {
    expect(historyPicksFrom({ entries: [entry({ title: " " })] })[0].title).toBe("recipes.example");
  });
});

describe("@history: bookmarkPicksFrom", () => {
  it("reads bookmarks with their saved time and drops a private one", () => {
    const out = bookmarkPicksFrom({ bookmarks: [mark(), mark({ id: "b2", url: "https://secret.example/", private: true })] });
    expect(out).toEqual([pick()]);
  });
  it("drops non-web and over-long addresses", () => {
    expect(bookmarkPicksFrom({ bookmarks: [mark({ url: "about:blank" }), mark({ url: `https://a.example/${"x".repeat(600)}` })] })).toEqual([]);
  });
});

describe("@history: suggestPages", () => {
  const soup = pick({ key: "recipes.example/soup", url: "https://recipes.example/soup", title: "Tomato soup", host: "recipes.example", from: "history", at: NOW - 100 });
  it("needs every word in the title or the address", () => {
    expect(suggestPages([soup, pick()], "tomato recipes", { open: [], attached: new Set(), now: NOW })).toEqual([soup]);
    expect(suggestPages([soup, pick()], "tomato docs", { open: [], attached: new Set(), now: NOW })).toEqual([]);
  });
  it("lists the bookmark once when a page is also visited", () => {
    const both = suggestPages([soup, pick({ ...soup, from: "bookmark", at: 1 })], "soup", { open: [], attached: new Set(), now: NOW });
    expect(both).toHaveLength(1);
    expect(both[0].from).toBe("bookmark");
  });
  it("leaves out a page that is already a chip, and one that is open in a tab", () => {
    expect(suggestPages([soup], "soup", { open: [], attached: new Set(["link:recipes.example/soup"]), now: NOW })).toEqual([]);
    expect(suggestPages([soup], "soup", { open: [{ id: "t", title: "Tomato soup", host: "recipes.example" }], attached: new Set(), now: NOW })).toEqual([]);
    expect(suggestPages([soup], "soup", { open: [{ id: "t", title: "Other", host: "recipes.example" }], attached: new Set(), now: NOW })).toEqual([soup]);
  });
  it("puts a title with a word that starts with the query first, then the newest, then by title, and does not change the input", () => {
    const a = pick({ key: "a.example/", title: "Tomatosoup house", at: NOW });
    const b = pick({ key: "b.example/", title: "Soup of the day", at: 1 });
    const c = pick({ key: "c.example/", title: "Soup base", at: 2 });
    const input = [a, b, c];
    expect(suggestPages(input, "soup", { open: [], attached: new Set(), now: NOW }).map((p) => p.key)).toEqual(["c.example/", "b.example/", "a.example/"]);
    expect(input).toEqual([a, b, c]);
  });
  it("lists the newest pages for an empty query", () => {
    expect(suggestPages([pick({ at: 1 }), soup], "", { open: [], attached: new Set(), now: NOW })[0]).toEqual(soup);
  });
});

describe("@history: linkChipText", () => {
  it("holds the title and address and says the page was not read", () => {
    const t = linkChipText(pick());
    expect(t).toContain("The guide");
    expect(t).toContain("https://docs.example/guide");
    expect(t).toMatch(/not (opened|read)/i);
  });
});

describe("@history: the list", () => {
  const conv = (id: string, title: string, updatedAt: number) => ({ id, title, updatedAt, archived: false, messages: [] });
  const state = (over: Record<string, unknown> = {}) => ({ convs: [], attachments: [], skills: [], ...over }) as unknown as UiState;
  const at = (text: string) => parseAtMentions(text)[0];
  const pages = (n: number): PagePick[] => Array.from({ length: n }, (_, i) => pick({ key: `s${i}.example/soup`, url: `https://s${i}.example/soup`, title: `Soup ${i}`, host: `s${i}.example`, from: "history", at: NOW - i }));

  it("puts pages after open tabs and before chats", () => {
    const text = "@soup";
    const tabs = [{ id: "t1", title: "Soup tab", host: "x.example" }];
    const s = state({ convs: [conv("c1", "Soup plans", 5)] });
    const kinds = mentionItems(s, text, at(text), [], tabs, pages(1)).map((i) => i.kind);
    expect(kinds).toEqual(["tab", "history", "chat"]);
  });
  it("shows a bookmark and a visit in their own words, with icons", () => {
    const text = "@guide";
    const items = mentionItems(state(), text, at(text), [], [], [pick(), pick({ key: "v.example/guide", url: "https://v.example/guide", host: "v.example", from: "history", at: NOW - 9000 })]);
    expect(items[0]).toMatchObject({ kind: "history", label: "The guide", sub: "Bookmark · docs.example", icon: "bookmark" });
    expect(items[1].sub).toMatch(/^Visited .+ · v\.example$/);
    expect(items[1].icon).toBe("globe");
  });
  it("offers at most two pages on a plain query, and never more than eight rows", () => {
    const text = "@soup";
    expect(mentionItems(state(), text, at(text), [], [], pages(6)).filter((i) => i.kind === "history")).toHaveLength(2);
    const t8 = "@history:soup";
    const all = mentionItems(state(), t8, at(t8), [], [], pages(20));
    expect(all).toHaveLength(8);
    expect(new Set(all.map((i) => i.kind))).toEqual(new Set(["history"]));
  });
  it("offers no pages for one letter, or for another explicit kind", () => {
    expect(mentionItems(state(), "@s", at("@s"), [], [], pages(3)).some((i) => i.kind === "history")).toBe(false);
    expect(mentionItems(state(), "@chat:soup", at("@chat:soup"), [], [], pages(3)).some((i) => i.kind === "history")).toBe(false);
  });
  it("offers pages for an empty @history: and not again once they are chips", () => {
    expect(mentionItems(state(), "@history:", at("@history:"), [], [], pages(3))).toHaveLength(3);
    const s = state({ attachments: [{ kind: "page", label: "x", refId: "link:s0.example/soup", text: "" }] });
    expect(mentionItems(s, "@history:", at("@history:"), [], [], pages(3)).map((i) => i.id)).not.toContain("s0.example/soup");
  });
  it("orders earlier chats after pages and leaves chats their room", () => {
    const text = "@soup";
    const s = state({ convs: [conv("c1", "Soup a", 3), conv("c2", "Soup b", 2), conv("c3", "Soup c", 1)] });
    const items = mentionItems(s, text, at(text), [], [], pages(5));
    expect(items.map((i) => i.kind)).toEqual(["history", "history", "chat", "chat", "chat"]);
  });
});
