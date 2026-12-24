// The address field finds a page by the note or task that links to it (Labs, What links to this page).
import { describe, expect, it } from "vitest";
import type { PageLinksItem } from "@mini/sdk/page-links";
import { addressSuggestions, enterPick, resolveCommit } from "./omnibox";
import { buildPageLinks } from "./pageLinks";
import { suggestionRows } from "./toolbar";
import type { Bookmark, HistoryEntry, Tab } from "./types";

const PIER = "https://pier.example/times", FERRY = "https://ferry.example/map", TIDE = "https://tide.example/week";
const thing = (title: string, pages: string[], over: Partial<PageLinksItem> = {}): PageLinksItem => ({ id: title, title, kind: "Note", open: { view: "main" }, pages, ...over });
const index = (...items: PageLinksItem[]) => buildPageLinks([{ appId: "dev.mini.notes", appName: "Notes", items }]);
const harbor = index(thing("Harbor walk", [PIER, FERRY, TIDE]));
const tab = (id: string, url: string, title: string, over: Partial<Tab> = {}): Tab => ({ id, url, title, pinned: false, private: false, agent: false, lastActive: 1, ...over });
const visit = (url: string, title: string): HistoryEntry => ({ url, title, visitedAt: 1, by: "you" });
const mark = (url: string, title: string): Bookmark => ({ id: url, url, title, folder: null, addedAt: 1 });
const none = { tabs: [] as Tab[], history: [] as HistoryEntry[], bookmarks: [] as Bookmark[], engine: "google" as const };
const front = tab("front", "https://front.example/", "Front");
const ask = (text: string, over: Partial<typeof none> = {}, links = harbor, here: Tab | null = front) => addressSuggestions(text, here, { ...none, ...over, linked: links });

describe("a page found by what links to it", () => {
  it("is offered after the search, by its address when the Browser does not know it, and at most two", () => {
    const rows = ask("harbor walk");
    expect(rows.map((r) => [r.kind, r.title, r.sub, r.label])).toEqual([
      ["search", "harbor walk", undefined, "Search Google"],
      ["url", "pier.example/times", "Linked in Harbor walk · Note", "Go"],
      ["url", "ferry.example/map", "Linked in Harbor walk · Note", "Go"],
    ]);
    expect(rows.some((r) => r.top)).toBe(false);
    expect(suggestionRows("harbor walk", rows)[1]).toMatchObject({ kind: "url", url: PIER, sub: "Linked in Harbor walk · Note" });
  });
  it("wears the title the Browser knows, and opens as that kind does", () => {
    const rows = ask("harbor", { tabs: [front, tab("p", PIER, "Pier opening times")], history: [visit(FERRY, "Ferry map"), visit(PIER, "Older title")] });
    expect(rows.slice(1).map((r) => [r.kind, r.title, r.sub, r.label, r.tabId])).toEqual([
      ["tab", "Pier opening times", "pier.example · Linked in Harbor walk · Note", "Open tab", "p"],
      ["history", "Ferry map", "ferry.example · Linked in Harbor walk · Note", "History", undefined],
    ]);
    expect(resolveCommit("harbor", rows[1], {}, "google", "front")).toEqual({ kind: "switch", tabId: "p" });
    expect(resolveCommit("harbor", rows[2], {}, "google", "front")).toEqual({ kind: "open", url: FERRY, beside: false });
    expect(ask("harbor", { bookmarks: [mark(PIER, "Pier")] })[1]).toMatchObject({ kind: "bookmark", title: "Pier", label: "Bookmark" });
  });
  it("borrows a title from the very page, never from another query of it", () => {
    const links = index(thing("Harbor walk", ["https://pier.example/watch"]));
    expect(ask("harbor", { history: [visit("https://pier.example/watch?v=1", "Some video")] }, links)[1]).toMatchObject({ kind: "url", title: "pier.example/watch" });
  });
  it("leaves every other row where it was, and Enter does what it did", () => {
    const known = { history: [visit("https://harbor.example/", "Harbor news"), visit("https://a.example/", "The harbor")], bookmarks: [mark("https://b.example/", "Harbor plans")] };
    for (const text of ["harbor", "harbor n", "where is harbor walk?", "har"]) {
      const plain = addressSuggestions(text, front, { ...none, ...known }), now = ask(text, known);
      expect(now.slice(0, plain.length)).toEqual(plain);
      expect(enterPick(text, now, 0, false, "google")).toEqual(enterPick(text, plain, 0, false, "google"));
    }
  });
  it("keeps a page that is already offered in its place, and says where it is linked when there is room", () => {
    const short = ask("harbor", { history: [visit(PIER, "Harbor pier")] });
    expect(short.filter((r) => r.url === PIER)).toHaveLength(1);
    expect(short[0]).toMatchObject({ kind: "history", title: "Harbor pier", label: "Top hit", sub: "pier.example · Linked in Harbor walk · Note" });
    expect(ask("harbor", { history: [visit(PIER, `Harbor pier ${"and more ".repeat(6)}`)] })[0]?.sub).toBe("pier.example");
  });
  it("does not offer the page in front, or one page twice for two things", () => {
    expect(ask("harbor", {}, harbor, tab("front", PIER, "Pier")).map((r) => r.url).slice(1)).toEqual([FERRY]);
    const two = index(thing("Harbor walk", [PIER]), thing("Harbor map", [`${PIER}/?utm_source=x`]));
    expect(ask("harbor", {}, two)).toHaveLength(2);
  });
  it("offers nothing for one or two letters, an address, a private tab or the Agent's tab", () => {
    for (const text of ["ha", "harbor.example", ""]) expect(ask(text)).toEqual(addressSuggestions(text, front, none));
    for (const over of [{ private: true }, { agent: true }]) {
      const here = tab("x", "https://x.example/", "X", over);
      expect(ask("harbor", {}, harbor, here)).toEqual(addressSuggestions("harbor", here, none));
    }
  });
  it("never takes a title from a private tab or another profile's tab", () => {
    const rows = ask("harbor", { tabs: [front, tab("s", PIER, "Secret", { private: true }), tab("o", FERRY, "Other profile", { profile: "project-a" })] });
    expect(rows.slice(1).map((r) => r.title)).toEqual(["pier.example/times", "ferry.example/map"]);
  });
});
