import { describe, expect, it } from "vitest";
import { addressShape, asleepLike, canCompare, choicesOf, mayCompare, suggested, toLookAt } from "./compareTabs";
import type { Tab } from "./types";

const tab = (id: string, more: Partial<Tab> = {}): Tab => ({ id, url: `https://${id}.example/item`, title: id, pinned: false, private: false, agent: false, lastActive: 1, ...more });
const here = () => "here" as const;

describe("which tabs", () => {
  it("only the person's own open web pages, and private ones only with each other", () => {
    const tabs = [tab("a"), tab("p", { private: true }), tab("g", { agent: true }), tab("s", { snoozedUntil: 9 }), tab("k", { peek: true }), tab("n", { url: "mini://history" }), tab("b", { sleeping: true })];
    expect(choicesOf(tabs, false, here).map((c) => [c.tab.id, c.at])).toEqual([["a", "open"], ["b", "asleep"]]);
    expect(choicesOf(tabs, true, here).map((c) => c.tab.id)).toEqual(["p"]);
    expect(mayCompare(undefined, false)).toBe(false);
    expect(choicesOf([tab("a"), tab("b")], false, (id) => (id === "a" ? "elsewhere" : "none")).map((c) => c.at)).toEqual(["not", "asleep"]);
  });
  it("is offered from two pages on", () => {
    expect(canCompare([tab("a"), tab("p", { private: true })], tab("a"))).toBe(false);
    expect(canCompare([tab("a"), tab("b")], null)).toBe(true);
    expect(canCompare([tab("a"), tab("b"), tab("p", { private: true })], tab("p", { private: true }))).toBe(false);
  });
});

describe("which are ticked", () => {
  const of = (tabs: Tab[]) => choicesOf(tabs, false, here);
  it("the front tab's group first, five at most", () => {
    const tabs = ["a", "b", "c", "d", "e", "f"].map((id, i) => tab(id, { group: "g", lastActive: i })).concat(tab("x"));
    expect(suggested(of(tabs), "a", new Map())).toEqual(["a", "c", "d", "e", "f"]);
  });
  it("else the pages about the same kind of thing", () => {
    const tabs = [tab("a"), tab("b"), tab("news"), tab("c")];
    expect(suggested(of(tabs), "a", new Map([["a", "product"], ["b", "product"], ["news", "article"], ["c", null]]))).toEqual(["a", "b"]);
  });
  it("else the same part of the same site, else the front tab alone", () => {
    const tabs = [tab("a", { url: "https://www.homes.example/flats/12-high-st" }), tab("b", { url: "https://homes.example/flats/9" }), tab("c", { url: "https://homes.example/help/fees" }), tab("d")];
    expect(suggested(of(tabs), "a", new Map())).toEqual(["a", "b"]);
    expect(suggested(of(tabs), "d", new Map())).toEqual(["d"]);
    expect(suggested([], "d", new Map())).toEqual([]);
    expect(addressShape("https://homes.example/")).toBe("");
  });
  it("offers the sleeping tabs of the front one's group, or of its part of the site, in one press", () => {
    const nap = { sleeping: true };
    const group = of([tab("a", { group: "g" }), tab("b", { group: "g", ...nap }), tab("c", { group: "g", lastActive: 4, ...nap }), tab("d", nap)]);
    expect(asleepLike(group, "a", 4)).toEqual({ by: "group", ids: ["c", "b"] });
    expect(asleepLike(group, "a", 1)).toBeNull();
    const flat = (id: string, more: Partial<Tab> = {}) => tab(id, { url: `https://homes.example/flats/${id}`, ...more });
    expect(asleepLike(of([flat("a"), flat("b", nap), flat("c", nap), tab("d", nap)]), "a", 4)).toEqual({ by: "site", ids: ["b", "c"] });
    expect(asleepLike(of([tab("a"), tab("b", nap), tab("c", nap)]), "a", 4)).toBeNull();
  });
  it("starts from the tab used last when the front one is not a web page, and looks at twelve at most", () => {
    const tabs = [tab("a"), tab("b", { lastActive: 5 }), tab("z", { sleeping: true, lastActive: 9 })];
    expect(suggested(of(tabs), "history", new Map())).toEqual(["b"]);
    expect(toLookAt(of(tabs), "a")).toEqual(["a", "b"]);
    expect(toLookAt(of(Array.from({ length: 30 }, (_, i) => tab(`t${i}`))), undefined)).toHaveLength(12);
  });
});
