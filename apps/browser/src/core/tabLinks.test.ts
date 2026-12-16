import { describe, expect, it } from "vitest";
import { copyLinkFlags, copyRowsOf, linksOf, linksText, shareable, shareableTabs } from "./tabLinks";
import { EXPORT_CHARS_PERSON } from "./tabsMarkdown";
import { emptyTabs, tabsReducer as r } from "./tabs";
import type { TabAction } from "./tabs";
import type { Tab, TabsState } from "./types";

const open = (s: TabsState, id: string, extra: Record<string, unknown> = {}, now = 1000) =>
  r(s, { type: "open", id, url: `https://${id}.example/page`, title: `Title ${id}`, now, ...extra } as TabAction);
const tab = (s: TabsState, id: string): Tab => {
  const found = s.tabs.find((t) => t.id === id);
  if (!found) throw new Error(`No tab ${id} in the test state`);
  return found;
};
const withTab = (s: TabsState, id: string, patch: Partial<Tab>): TabsState => ({ ...s, tabs: s.tabs.map((t) => (t.id === id ? { ...t, ...patch } : t)) });
const three = () => open(open(open(emptyTabs(), "a"), "b"), "c");

describe("links of the Browser's tabs", () => {
  it("lists web addresses in strip order, one per line", () => {
    const links = linksOf(three(), "window");
    expect(links).toEqual(["https://a.example/page", "https://b.example/page", "https://c.example/page"]);
    expect(linksText(links)).toBe("https://a.example/page\nhttps://b.example/page\nhttps://c.example/page");
  });

  it("leaves out private tabs, agent tabs, peek tabs, internal pages and snoozed tabs", () => {
    let s = three();
    s = open(s, "p", { private: true });
    s = open(s, "g", { agent: true, activate: false });
    s = open(s, "i", { url: "mini://settings" });
    s = open(s, "k", { peek: true, parentId: "a" });
    s = open(s, "z");
    s = r(s, { type: "snooze", id: "z", until: 99_000, now: 2000 });
    expect(linksOf(s, "window")).toEqual(["https://a.example/page", "https://b.example/page", "https://c.example/page"]);
  });

  it("keeps a sleeping tab that has a web address", () => {
    const s = withTab(three(), "b", { sleeping: true });
    expect(linksOf(s, "window")).toContain("https://b.example/page");
  });

  it("lists a repeated address once, at its first place", () => {
    let s = open(open(emptyTabs(), "a"), "b", { url: "https://same.example/x" });
    s = open(s, "c", { url: "https://same.example/x" });
    s = open(s, "d");
    expect(linksOf(s, "window")).toEqual(["https://a.example/page", "https://same.example/x", "https://d.example/page"]);
  });

  it("leaves out an address with a newline, a carriage return, U+2028, a zero-width character, or more than 2,000 characters", () => {
    const bad = ["https://x.example/a\nb", "https://x.example/a\rb", "https://x.example/a\u0020b", "https://x.example/a\u00a0b", "https://x.example/a\u200bb", "https://x.example/a\u202eb", "https://x.example/a\u2028b", "https://x.example/a\u0000b", "https://x.example/a\u00adb", "https://x.example/a\u061cb", "https://x.example/a\u180eb", "https://x.example/a\ufff9b", "https://x.example/a\u{e0041}b", `https://x.example/${"y".repeat(2000)}`];
    for (const url of bad) expect(shareable({ ...tab(open(emptyTabs(), "a"), "a"), url }), JSON.stringify(url)).toBe("");
    let s = open(emptyTabs(), "a");
    bad.forEach((url, i) => { s = open(s, `bad${i}`, { url }); });
    s = open(s, "b");
    expect(linksOf(s, "window")).toEqual(["https://a.example/page", "https://b.example/page"]);
  });

  it("accepts an address of exactly 2,000 characters and trims the spaces around one", () => {
    const base = "https://l.example/";
    const exact = base + "x".repeat(2000 - base.length);
    const s = open(open(emptyTabs(), "a", { url: exact }), "b", { url: "  https://b.example/page  " });
    expect(linksOf(s, "window")).toEqual([exact, "https://b.example/page"]);
  });

  it("group scope returns only that group's tabs and an unknown group returns none", () => {
    let s = three();
    s = open(s, "d");
    s = r(s, { type: "createGroup", id: "g1", name: "Trip", tabId: "b" });
    s = r(s, { type: "setGroup", id: "d", group: "g1" });
    expect(linksOf(s, { group: "g1" })).toEqual(["https://b.example/page", "https://d.example/page"]);
    expect(linksOf(s, { group: "nope" })).toEqual([]);
  });

  it("stops before the character cap without cutting a link in half", () => {
    const long = (n: number) => `https://l.example/${String(n).padStart(4, "0")}${"x".repeat(1900)}`;
    let s = emptyTabs();
    const count = Math.ceil(EXPORT_CHARS_PERSON / 1900) + 5;
    for (let i = 0; i < count; i++) s = open(s, `t${i}`, { url: long(i) });
    const links = linksOf(s, "window");
    expect(links.length).toBeGreaterThan(50);
    expect(links.length).toBeLessThan(count);
    expect(linksText(links).length).toBeLessThanOrEqual(EXPORT_CHARS_PERSON);
    expect(links.every((l, i) => l === long(i))).toBe(true);
  });
});

describe("whether the copy rows are worth offering", () => {
  it("needs 2 distinct links for all and for a group, and counts a repeated address once", () => {
    let s = open(emptyTabs(), "a");
    expect(copyLinkFlags(s)).toEqual({ all: false, groups: new Set() });
    s = open(s, "b", { url: "https://a.example/page" });
    expect(copyLinkFlags(s).all).toBe(false);
    s = open(s, "c");
    s = r(s, { type: "createGroup", id: "g1", name: "One", tabId: "a" });
    s = r(s, { type: "setGroup", id: "b", group: "g1" });
    s = r(s, { type: "createGroup", id: "g2", name: "Two", tabId: "c" });
    const f = copyLinkFlags(s);
    expect(f.all).toBe(true);
    expect([...f.groups]).toEqual([]);
    s = open(s, "d", { url: "https://d.example/page" });
    s = r(s, { type: "setGroup", id: "d", group: "g1" });
    expect([...copyLinkFlags(s).groups]).toEqual(["g1"]);
  });

  it("does not count private, agent or internal tabs, and gives the rows only to a tab that may have them", () => {
    let s = open(open(emptyTabs(), "a"), "p", { private: true });
    s = open(s, "g", { agent: true, activate: false });
    s = open(s, "i", { url: "mini://settings" });
    expect(copyLinkFlags(s).all).toBe(false);
    s = open(s, "b");
    const f = copyLinkFlags(s);
    expect(f.all).toBe(true);
    expect(copyRowsOf(tab(s, "a"), f)).toEqual({ all: true, group: false });
    expect(copyRowsOf(tab(s, "p"), f)).toEqual({ all: false, group: false });
    expect(copyRowsOf(tab(s, "g"), f)).toEqual({ all: false, group: false });
  });

  it("gives the same answer again for the same list of tabs", () => {
    const s = three();
    expect(copyLinkFlags(s)).toBe(copyLinkFlags({ tabs: s.tabs }));
  });
});

describe("the tabs a bookmark folder is made from", () => {
  it("lists the shareable tabs in strip order, each address once", () => {
    let s = open(open(open(emptyTabs(), "a"), "b"), "c");
    s = withTab(s, "b", { private: true });
    s = open(s, "d", { url: "https://a.example/page" });
    expect(shareableTabs(s, "window").map(({ tab }) => tab.id)).toEqual(["a", "c"]);
  });

  it("keeps to one group", () => {
    let s = three();
    s = withTab(withTab(s, "a", { group: "g" }), "c", { group: "g" });
    expect(shareableTabs(s, { group: "g" }).map(({ url }) => url)).toEqual(["https://a.example/page", "https://c.example/page"]);
  });

  it("leaves out snoozed, agent and internal tabs", () => {
    let s = three();
    s = withTab(withTab(s, "a", { snoozedUntil: 9e12 }), "b", { agent: true });
    s = open(s, "e", { url: "mini://settings" });
    expect(shareableTabs(s, "window").map(({ tab }) => tab.id)).toEqual(["c"]);
  });
});
