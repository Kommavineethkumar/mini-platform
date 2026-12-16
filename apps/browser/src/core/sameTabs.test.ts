import { describe, expect, it } from "vitest";
import { CLOSED_CAP } from "./closed";
import { canCloseDuplicates, duplicateOf, duplicatesToClose } from "./sameTabs";
import { emptyTabs, tabsReducer as r } from "./tabs";
import type { TabAction } from "./tabs";
import type { Tab, TabsState } from "./types";

const PAGE = "https://a.example/p";
const open = (s: TabsState, id: string, url: string, extra: Record<string, unknown> = {}, now = 1000) =>
  r(s, { type: "open", id, url, title: `Title ${id}`, now, activate: false, ...extra } as TabAction);
const withTab = (s: TabsState, id: string, patch: Partial<Tab>): TabsState => ({ ...s, tabs: s.tabs.map((t) => (t.id === id ? { ...t, ...patch } : t)) });
/** Tabs in strip order from [id, url, lastActive, extra] rows; no tab is active unless the test says so. */
const build = (rows: [string, string, number, Record<string, unknown>?][]): TabsState => {
  let s = emptyTabs();
  for (const [id, url, at, extra] of rows) {
    // `name` is set by rename, not by open, so it goes straight onto the tab.
    const { name, ...openExtra } = extra ?? {};
    s = withTab(open(s, id, url, openExtra, at), id, { lastActive: at, ...(typeof name === "string" ? { name } : {}) });
  }
  return s;
};
const ids = (s: TabsState, active: string | null, eligible?: (t: Tab) => boolean) => duplicatesToClose(s.tabs, active, eligible).ids;

describe("finding tabs on the same page", () => {
  it("treats tracking parameters and fragments as the same page and closes the older ones first", () => {
    const s = build([["a", PAGE, 10], ["b", `${PAGE}?utm_source=x&fbclid=1`, 20], ["c", `${PAGE}#top`, 30]]);
    expect(duplicatesToClose(s.tabs, null)).toEqual({ ids: ["a", "b"], left: 0 });
    expect(canCloseDuplicates(s.tabs, null)).toBe(true);
  });

  it("does not match different pages", () => {
    const s = build([
      ["a", "https://a.example/login?next=a", 1], ["b", "https://a.example/login?next=b", 2],
      ["c", "https://a.example/one", 3], ["d", "https://a.example/two", 4],
      ["e", "https://b.example/one", 5], ["f", "http://a.example/one", 6],
    ]);
    expect(ids(s, null)).toEqual([]);
    expect(canCloseDuplicates(s.tabs, null)).toBe(false);
  });

  it("does not match tabs in distinct work groups even when they have the same name", () => {
    let s = build([["a", PAGE, 1], ["b", PAGE, 2], ["loose", PAGE, 3]]);
    s = r(s, { type: "createGroup", id: "support", name: "Research", tabId: "a" });
    s = r(s, { type: "createGroup", id: "eng", name: "Research", tabId: "b" });
    expect(canCloseDuplicates(s.tabs, "loose")).toBe(false);
    expect(ids(s, "loose")).toEqual([]);
  });

  it("closes extra tabs from the same work group while preserving that group's last copy", () => {
    let s = build([["a", PAGE, 1], ["b", PAGE, 2], ["loose", PAGE, 3]]);
    s = r(s, { type: "createGroup", id: "support", name: "Research", tabId: "a" });
    s = r(s, { type: "setGroup", id: "b", group: "support" });
    expect(canCloseDuplicates(s.tabs, "loose")).toBe(true);
    expect(ids(s, "loose")).toEqual(["a"]);
  });

  it("keeps the active tab even when it is the oldest", () => {
    const s = build([["a", PAGE, 1], ["b", PAGE, 20], ["c", PAGE, 30]]);
    expect(ids(s, "a")).toEqual(["b", "c"]);
  });

  it("keeps a pinned twin and closes the unpinned one", () => {
    const s = build([["a", PAGE, 50, { pinned: true }], ["b", PAGE, 10], ["c", PAGE, 20]]);
    expect(ids(s, null)).toEqual(["b", "c"]);
  });

  it("returns nothing when the only twin of the active tab is pinned, or when only pinned tabs match", () => {
    expect(ids(build([["a", PAGE, 1, { pinned: true }], ["b", PAGE, 2]]), "b")).toEqual([]);
    expect(ids(build([["a", PAGE, 1, { pinned: true }], ["b", PAGE, 2, { pinned: true }]]), null)).toEqual([]);
  });

  it("keeps the most recently used tab when nothing else is kept", () => {
    const s = build([["a", PAGE, 30], ["b", PAGE, 10], ["c", PAGE, 20]]);
    expect(ids(s, null)).toEqual(["b", "c"]);
  });

  it("breaks a tie in last use by strip order, keeping the earlier tab", () => {
    expect(ids(build([["a", PAGE, 5], ["b", PAGE, 5]]), null)).toEqual(["b"]);
  });

  it("keeps a deliberately renamed tab", () => {
    const s = build([["a", PAGE, 1, { name: "Work" }], ["b", PAGE, 2], ["c", PAGE, 3]]);
    // the renamed tab is the one kept, even though it is the oldest; the unrenamed twins go
    expect(ids(s, null)).toEqual(["b", "c"]);
    expect(ids(build([["a", PAGE, 1, { name: "Work" }], ["b", PAGE, 2, { name: "Home" }]]), null)).toEqual([]);
  });

  it("does not let an empty or blank name protect a tab", () => {
    const s = build([["a", PAGE, 1, { name: "  " }], ["b", PAGE, 2, { name: "" }], ["c", PAGE, 3]]);
    expect(ids(s, null)).toEqual(["a", "b"]);
  });

  it("never closes a copy made for passing, never counts it as a twin, and keeps its source", () => {
    const copyOnly = build([["a", PAGE, 1], ["b", PAGE, 2, { forkedFrom: "a" }]]);
    expect(ids(copyOnly, null)).toEqual([]);
    expect(canCloseDuplicates(copyOnly.tabs, null)).toBe(false);
    // the source is older, not active, and kept; the plain twin that is not a source goes
    const s = build([["a", PAGE, 1], ["b", PAGE, 2], ["c", PAGE, 3, { forkedFrom: "a" }], ["d", PAGE, 4]]);
    expect(ids(s, "d")).toEqual(["b"]);
    // the copy in front, the source behind
    const front = build([["c", PAGE, 3, { forkedFrom: "a" }], ["a", PAGE, 1], ["b", PAGE, 2]]);
    expect(ids(front, "b")).toEqual([]);
    expect(ids(front, null)).toEqual(["b"]);
  });

  it("applies the eligible rule before grouping: an ineligible tab is never closed, never kept, never a twin", () => {
    const s = build([["a", PAGE, 10], ["b", PAGE, 99]]);
    expect(ids(s, null, (t) => t.id !== "b")).toEqual([]);
    const three = build([["a", PAGE, 10], ["b", PAGE, 20], ["c", PAGE, 99]]);
    // c is the most recently used but ineligible, so the keeper comes from a and b
    expect(ids(three, null, (t) => t.id !== "c")).toEqual(["a"]);
  });

  it("counts only eligible tabs in left and picks the keeper from them", () => {
    const rows: [string, string, number][] = [["z", PAGE, 1000]];
    for (let i = 0; i < CLOSED_CAP + 3; i++) rows.push([`t${i}`, PAGE, i + 1]);
    const s = build(rows);
    const pick = duplicatesToClose(s.tabs, null, (t) => t.id !== "z");
    expect(pick.ids).toHaveLength(CLOSED_CAP);
    expect(pick.left).toBe(2); // CLOSED_CAP + 3 eligible, one kept
    expect(pick.ids).not.toContain(`t${CLOSED_CAP + 2}`);
    expect(pick.ids[0]).toBe("t0");
  });

  it("keeps the active tab when the eligible rule rejects it", () => {
    const s = build([["a", PAGE, 1], ["b", PAGE, 2]]);
    expect(ids(s, "a", (t) => t.id !== "a")).toEqual(["b"]);
  });

  it("orders closes oldest first across several groups of twins", () => {
    const s = build([
      ["a1", "https://a.example/", 5], ["b1", "https://b.example/", 1], ["c1", "https://c.example/", 9],
      ["a2", "https://a.example/", 50], ["b2", "https://b.example/", 60], ["c2", "https://c.example/", 70],
      ["a3", "https://a.example/", 80], ["b3", "https://b.example/", 90], ["c3", "https://c.example/", 95],
    ]);
    expect(ids(s, null)).toEqual(["b1", "a1", "c1", "a2", "b2", "c2"]);
  });

  it("tells hash-routed pages apart but still matches a plain fragment", () => {
    const app = "https://app.example/";
    expect(ids(build([["a", `${app}#/inbox`, 1], ["b", `${app}#/sent`, 2]]), null)).toEqual([]);
    expect(ids(build([["a", `${app}#!/inbox`, 1], ["b", `${app}#!/sent`, 2]]), null)).toEqual([]);
    expect(ids(build([["a", `${app}#/inbox`, 1], ["b", `${app}#/inbox`, 2]]), null)).toEqual(["a"]);
    expect(ids(build([["a", `${app}#intro`, 1], ["b", `${app}#usage`, 2]]), null)).toEqual(["a"]);
  });

  it("does not match tabs in different project profiles or on different engines", () => {
    expect(ids(build([["a", PAGE, 1, { profile: "project-x" }], ["b", PAGE, 2]]), null)).toEqual([]);
    expect(ids(build([["a", PAGE, 1, { profile: "project-x" }], ["b", PAGE, 2, { profile: "project-y" }]]), null)).toEqual([]);
    expect(ids(withTab(build([["a", PAGE, 1], ["b", PAGE, 2]]), "a", { engine: "chromium" }), null)).toEqual([]);
    expect(ids(withTab(withTab(build([["a", PAGE, 1], ["b", PAGE, 2]]), "a", { engine: "chromium" }), "b", { engine: "chromium" }), null)).toEqual(["a"]);
    expect(ids(build([["a", PAGE, 1, { profile: "project-x" }], ["b", PAGE, 2, { profile: "project-x" }]]), null)).toEqual(["a"]);
  });

  it("never lists private, agent, peek or snoozed tabs and they make no twin", () => {
    let s = build([["a", PAGE, 1], ["p", PAGE, 2, { private: true }], ["g", PAGE, 3, { agent: true }], ["k", PAGE, 4, { peek: true, parentId: "a" }], ["z", PAGE, 5]]);
    s = r(s, { type: "snooze", id: "z", until: 99_000, now: 2000 });
    expect(ids(s, null)).toEqual([]);
    expect(canCloseDuplicates(s.tabs, null)).toBe(false);
    expect(ids(open(s, "b", PAGE, {}, 6), null)).toEqual(["a"]);
  });

  it("never matches blank, internal, file or unreadable addresses", () => {
    for (const url of ["about:blank", "mini://newtab", "mini://settings", "", "file:///tmp/a.html", "not a web address"]) {
      const s = withTab(withTab(build([["a", PAGE, 1], ["b", PAGE, 2]]), "a", { url }), "b", { url });
      expect(ids(s, null)).toEqual([]);
    }
  });

  it("treats a sleeping tab as a normal candidate", () => {
    const s = withTab(build([["a", PAGE, 1], ["b", PAGE, 2]]), "a", { sleeping: true });
    expect(ids(s, null)).toEqual(["a"]);
  });

  it("gives nothing when the active tab is private", () => {
    const s = build([["p", "https://p.example/", 1, { private: true }], ["a", PAGE, 2], ["b", PAGE, 3]]);
    expect(duplicatesToClose(s.tabs, "p")).toEqual({ ids: [], left: 0 });
    expect(canCloseDuplicates(s.tabs, "p")).toBe(false);
  });

  it("caps the list at the size of the closed-tabs ring, oldest first, and says how many are left", () => {
    const rows: [string, string, number][] = [["keep", PAGE, 1000]];
    for (let i = 0; i < CLOSED_CAP + 5; i++) rows.push([`t${i}`, PAGE, i + 1]);
    const pick = duplicatesToClose(build(rows).tabs, null);
    expect(pick.ids).toHaveLength(CLOSED_CAP);
    expect(pick.left).toBe(5);
    expect(pick.ids[0]).toBe("t0");
    expect(pick.ids).not.toContain("keep");
  });

  it("agrees with duplicatesToClose, with and without the eligible rule", () => {
    const cases: [TabsState, string | null, ((t: Tab) => boolean) | undefined][] = [
      [build([["a", PAGE, 1], ["b", PAGE, 2]]), null, undefined],
      [build([["a", PAGE, 1], ["b", PAGE, 2]]), null, (t) => t.id !== "b"],
      [build([["a", PAGE, 1], ["b", "https://b.example/", 2]]), "a", undefined],
      [build([]), null, undefined],
    ];
    for (const [s, active, eligible] of cases) {
      expect(canCloseDuplicates(s.tabs, active, eligible)).toBe(duplicatesToClose(s.tabs, active, eligible).ids.length > 0);
    }
  });

  it("does not change its input, and gives nothing for no tabs or no active tab", () => {
    const s = build([["a", PAGE, 1], ["b", PAGE, 2], ["c", "https://c.example/", 3]]);
    const copy = structuredClone(s.tabs);
    duplicatesToClose(s.tabs, "b");
    canCloseDuplicates(s.tabs, "b");
    expect(s.tabs).toEqual(copy);
    expect(duplicatesToClose([], null)).toEqual({ ids: [], left: 0 });
  });
});

describe("telling the agent which tab a duplicate is a twin of", () => {
  it("maps each tab the menu would close to the twin it keeps, and nothing else", () => {
    const s = build([["a", PAGE, 10], ["b", `${PAGE}?utm_source=x`, 20], ["c", `${PAGE}#top`, 30], ["d", "https://b.example/", 5]]);
    expect(Object.fromEntries(duplicateOf(s.tabs, null))).toEqual({ a: "c", b: "c" });
    expect([...duplicateOf(s.tabs, null).keys()].sort()).toEqual([...duplicatesToClose(s.tabs, null).ids].sort());
  });

  it("keeps the tab in front, as the menu does", () => {
    const s = build([["a", PAGE, 10], ["b", PAGE, 20]]);
    expect(Object.fromEntries(duplicateOf(s.tabs, "a"))).toEqual({ b: "a" });
  });

  it("leaves private tabs out, and a private tab in front changes nothing", () => {
    const s = build([["a", PAGE, 10], ["b", PAGE, 20], ["p", PAGE, 30, { private: true }]]);
    expect(Object.fromEntries(duplicateOf(s.tabs, null))).toEqual({ a: "b" });
    expect(Object.fromEntries(duplicateOf(s.tabs, "p"))).toEqual({ a: "b" });
  });

  it("is empty when every page is open once", () => {
    expect(duplicateOf(build([["a", PAGE, 1], ["b", "https://b.example/", 2]]).tabs, null).size).toBe(0);
    expect(duplicateOf([], null).size).toBe(0);
  });
});
