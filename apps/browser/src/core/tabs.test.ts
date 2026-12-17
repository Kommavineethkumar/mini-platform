import { describe, expect, it } from "vitest";
import { blankToClear, emptyTabs, isUntouchedBlank, sections, splitPrivate, tabsReducer as r, tabsToSleep } from "./tabs";
import type { TabAction } from "./tabs";
import type { Tab, TabsState } from "./types";

const open = (s: TabsState, id: string, url = `https://${id}.example/`, extra: Partial<Extract<TabAction, { type: "open" }>> = {}, now = 1000) =>
  r(s, { type: "open", id, url, now, ...extra });

describe("open / activate / close", () => {
  it("opening activates the new tab, except agent tabs", () => {
    let s = open(emptyTabs(), "a");
    expect(s.activeId).toBe("a");
    s = open(s, "b");
    expect(s.activeId).toBe("b");
    s = open(s, "ag", "https://x.example/", { agent: true });
    expect(s.activeId).toBe("b");
    expect(s.tabs.find((t) => t.id === "ag")).toMatchObject({ agent: true, control: "agent" });
  });

  it("ignores a duplicate id", () => {
    const s = open(open(emptyTabs(), "a"), "a");
    expect(s.tabs).toHaveLength(1);
  });

  it("opens next to a given tab and inherits its group", () => {
    let s = open(emptyTabs(), "a");
    s = r(s, { type: "createGroup", id: "g1", name: "Research", tabId: "a" });
    s = open(s, "b");
    s = open(s, "c", undefined, { after: "a" });
    expect(s.tabs.map((t) => t.id)).toEqual(["a", "c", "b"]);
    expect(s.tabs[1]!.group).toBe("g1");
  });

  it("closing the active tab activates the most recently used neighbour of the same mode", () => {
    let s = open(emptyTabs(), "a", undefined, {}, 1000);
    s = open(s, "p", undefined, { private: true }, 1500);
    s = open(s, "b", undefined, {}, 2000);
    s = open(s, "c", undefined, {}, 3000);
    s = r(s, { type: "activate", id: "a", now: 4000 });
    s = r(s, { type: "activate", id: "c", now: 5000 });
    s = r(s, { type: "close", id: "c" });
    expect(s.activeId).toBe("a");
    s = r(s, { type: "close", id: "a" });
    expect(s.activeId).toBe("b");
  });

  it("closing the last tab leaves no active tab", () => {
    const s = r(open(emptyTabs(), "a"), { type: "close", id: "a" });
    expect(s).toMatchObject({ tabs: [], activeId: null });
  });

  it("activating wakes a sleeping tab and bumps lastActive", () => {
    let s = open(open(emptyTabs(), "a"), "b");
    s = r(s, { type: "sleep", id: "a" });
    expect(s.tabs[0]!.sleeping).toBe(true);
    s = r(s, { type: "activate", id: "a", now: 9999 });
    expect(s.tabs[0]).toMatchObject({ sleeping: false, lastActive: 9999 });
  });

  it("never sleeps the active tab", () => {
    const s = r(open(emptyTabs(), "a"), { type: "sleep", id: "a" });
    expect(s.tabs[0]!.sleeping).toBeFalsy();
  });
});

describe("pin, groups, move", () => {
  it("does not move a private tab into a group", () => {
    let s = open(emptyTabs(), "a");
    s = r(s, { type: "createGroup", id: "g", name: "G", tabId: "a" });
    s = open(s, "p", undefined, { private: true });
    const next = r(s, { type: "moveTo", id: "p", groupId: "g", order: 0 });
    expect(next.tabs.find((tab) => tab.id === "p")?.group).toBeNull();
  });

  it("pinned tabs lead the list and leave their group", () => {
    let s = open(open(open(emptyTabs(), "a"), "b"), "c");
    s = r(s, { type: "createGroup", id: "g", name: "G", tabId: "c" });
    s = r(s, { type: "pin", id: "c", pinned: true });
    expect(s.tabs.map((t) => t.id)).toEqual(["c", "a", "b"]);
    expect(s.tabs[0]).toMatchObject({ pinned: true, group: null });
  });

  it("groups: create, collapse, rename, remove (tabs become loose)", () => {
    let s = open(open(emptyTabs(), "a"), "b");
    s = r(s, { type: "createGroup", id: "g", name: "  Research ", tabId: "a" });
    s = r(s, { type: "toggleGroup", id: "g" });
    expect(s.groups[0]).toMatchObject({ name: "Research", collapsed: true });
    s = r(s, { type: "renameGroup", id: "g", name: "Read" });
    expect(s.groups[0]!.name).toBe("Read");
    s = r(s, { type: "removeGroup", id: "g" });
    expect(s.groups).toEqual([]);
    expect(s.tabs.every((t) => !t.group)).toBe(true);
  });

  it("refuses to put a tab in an unknown group", () => {
    const s = open(emptyTabs(), "a");
    expect(r(s, { type: "setGroup", id: "a", group: "nope" })).toBe(s);
  });

  it("move reorders and adopts the target's group", () => {
    let s = open(open(open(emptyTabs(), "a"), "b"), "c");
    s = r(s, { type: "createGroup", id: "g", name: "G", tabId: "a" });
    s = r(s, { type: "move", id: "c", beforeId: "a" });
    expect(s.tabs.map((t) => t.id)).toEqual(["c", "a", "b"]);
    expect(s.tabs[0]!.group).toBe("g");
    s = r(s, { type: "move", id: "c", beforeId: null });
    expect(s.tabs.map((t) => t.id)).toEqual(["a", "b", "c"]);
  });

  it("sections puts pinned, groups, loose and private apart", () => {
    let s = open(emptyTabs(), "a");
    s = open(s, "b"); s = open(s, "c"); s = open(s, "p", undefined, { private: true }); s = open(s, "g", undefined, { agent: true });
    s = r(s, { type: "pin", id: "a", pinned: true });
    s = r(s, { type: "createGroup", id: "grp", name: "G", tabId: "b" });
    const sec = sections(s);
    expect(sec.pinned.map((t) => t.id)).toEqual(["a"]);
    expect(sec.grouped[0]!.tabs.map((t) => t.id)).toEqual(["b"]);
    expect(sec.loose.map((t) => t.id)).toEqual(["c", "g"]);
    expect(sec.priv.map((t) => t.id)).toEqual(["p"]);
  });
});

describe("sleep, agent control, private", () => {
  it("picks idle tabs to sleep: not active, not agent, not already asleep", () => {
    let s = open(emptyTabs(), "idle", undefined, {}, 0);
    s = open(s, "agent", undefined, { agent: true }, 0);
    s = open(s, "fresh", undefined, {}, 29 * 60_000);
    s = open(s, "cur", undefined, {}, 0); // active (last opened)
    expect(tabsToSleep(s, 31 * 60_000, 30)).toEqual(["idle"]);
    expect(tabsToSleep(s, 31 * 60_000, 0)).toEqual([]);
    s = r(s, { type: "sleep", id: "idle" });
    expect(tabsToSleep(s, 31 * 60_000, 30)).toEqual([]);
  });

  it("take over / resume only applies to agent tabs", () => {
    let s = open(open(emptyTabs(), "a"), "ag", undefined, { agent: true });
    s = r(s, { type: "control", id: "ag", control: "person" });
    expect(s.tabs.find((t) => t.id === "ag")!.control).toBe("person");
    s = r(s, { type: "control", id: "a", control: "person" });
    expect(s.tabs.find((t) => t.id === "a")!.control).toBeUndefined();
  });

  it("release turns an agent tab into a personal tab", () => {
    let s = open(emptyTabs(), "ag", undefined, { agent: true });
    s = r(s, { type: "release", id: "ag" });
    expect(s.tabs[0]).toMatchObject({ agent: false });
    expect(s.tabs[0]!.control).toBeUndefined();
  });

  it("closePrivate removes private tabs and moves the active tab", () => {
    let s = open(emptyTabs(), "a", undefined, {}, 1);
    s = open(s, "p", undefined, { private: true }, 2);
    expect(s.activeId).toBe("p");
    s = r(s, { type: "closePrivate" });
    expect(s.tabs.map((t) => t.id)).toEqual(["a"]);
    expect(s.activeId).toBe("a");
  });

  it("closing private tabs preserves public tab order and selects a visible personal tab", () => {
    let s = open(emptyTabs(), "a", undefined, {}, 1);
    s = open(s, "b", undefined, {}, 2);
    s = open(s, "snoozed", undefined, {}, 3);
    s = r(s, { type: "snooze", id: "snoozed", until: 100, now: 4 });
    s = open(s, "agent", undefined, { agent: true }, 5);
    s = open(s, "p", undefined, { private: true }, 6);
    s = r(s, { type: "closePrivate" });
    expect(s.activeId).toBe("b");
    expect(s.tabs.map((t) => t.id)).toEqual(["a", "b", "snoozed", "agent"]);
    expect(s.tabs.find((t) => t.id === "snoozed")?.snoozedUntil).toBe(100);
  });

  it("closing the active private tab does not select a snoozed-only remainder", () => {
    let s = open(emptyTabs(), "later", undefined, {}, 1);
    s = r(s, { type: "snooze", id: "later", until: 100, now: 2 });
    s = open(s, "p", undefined, { private: true }, 3);
    expect(r(s, { type: "closePrivate" })).toMatchObject({
      activeId: null, tabs: [{ id: "later", snoozedUntil: 100 }],
    });
  });

  it("splitPrivate keeps private tabs out of the persisted state", () => {
    let s = open(emptyTabs(), "a");
    s = open(s, "p", "https://secret.example/", { private: true });
    const { shared, priv } = splitPrivate(s);
    expect(JSON.stringify(shared)).not.toContain("secret.example");
    expect(shared.activeId).toBeNull();
    expect(priv.map((t) => t.id)).toEqual(["p"]);
  });

  it("every change bumps rev", () => {
    const s = open(emptyTabs(), "a");
    expect(r(s, { type: "update", id: "a", patch: { title: "T" } }).rev).toBe(s.rev + 1);
  });
});

describe("snooze", () => {
  const two = () => open(open(emptyTabs(), "a", undefined, {}, 1000), "b", undefined, {}, 2000);
  it("hides the tab, steps the active tab aside and never picks a snoozed neighbour", () => {
    let s = r(two(), { type: "snooze", id: "b", until: 9000, now: 3000 });
    expect(s.tabs.find((t) => t.id === "b")!.snoozedUntil).toBe(9000);
    expect(s.activeId).toBe("a");
    s = r(open(s, "c", undefined, {}, 4000), { type: "close", id: "c" });
    expect(s.activeId).toBe("a"); // not the snoozed b
    expect(sections(s).loose.map((t) => t.id)).toEqual(["a"]);
  });
  it("a time in the past does nothing; activating a snoozed tab brings it back", () => {
    expect(r(two(), { type: "snooze", id: "a", until: 500, now: 3000 })).toEqual(two());
    let s = r(two(), { type: "snooze", id: "a", until: 9000, now: 3000 });
    s = r(s, { type: "activate", id: "a", now: 4000 });
    expect(s.tabs.find((t) => t.id === "a")!.snoozedUntil).toBeNull();
  });
  it("wakeDue returns only the due tabs and stamps them as just used; the same state comes back when nothing is due", () => {
    let s = r(r(two(), { type: "snooze", id: "a", until: 5000, now: 3000 }), { type: "snooze", id: "b", until: 8000, now: 3000 });
    const same = r(s, { type: "wakeDue", now: 4000 });
    expect(same).toBe(s);
    s = r(s, { type: "wakeDue", now: 6000 });
    expect(s.tabs.find((t) => t.id === "a")).toMatchObject({ snoozedUntil: null, lastActive: 6000 });
    expect(s.tabs.find((t) => t.id === "b")!.snoozedUntil).toBe(8000);
  });
  it("snoozed tabs do not fall asleep (their page is already gone)", () => {
    const s = r(two(), { type: "snooze", id: "a", until: 9_999_999, now: 3000 });
    expect(tabsToSleep(s, 10_000_000, 1)).toEqual([]);
  });
});

describe("opener and open time", () => {
  it("records when a tab opened and which tab opened it", () => {
    const s = open(open(emptyTabs(), "a", undefined, {}, 1000), "b", undefined, { parentId: "a" }, 2000);
    expect(s.tabs[1]).toMatchObject({ openedAt: 2000, parentId: "a" });
    expect(s.tabs[0]!.parentId).toBeUndefined();
  });
});

describe("setGroupColor", () => {
  const grouped = () => {
    let s = open(open(emptyTabs(), "a"), "b");
    s = r(s, { type: "createGroup", id: "g1", name: "One", tabId: "a", color: "#2f6fe4" });
    return r(s, { type: "createGroup", id: "g2", name: "Two", tabId: "b", color: "#178542" });
  };

  it("setGroupColor changes only that group and bumps rev", () => {
    const s = grouped();
    const next = r(s, { type: "setGroupColor", id: "g1", color: "#c2477d" });
    expect(next.groups.map((g) => g.color)).toEqual(["#c2477d", "#178542"]);
    expect(next.rev).toBe(s.rev + 1);
    expect(next.tabs).toBe(s.tabs);
  });

  it("setGroupColor on a missing group or the same colour returns the same state object", () => {
    const s = grouped();
    expect(r(s, { type: "setGroupColor", id: "nope", color: "#c2477d" })).toBe(s);
    expect(r(s, { type: "setGroupColor", id: "g1", color: "#2f6fe4" })).toBe(s);
  });
});

describe("isUntouchedBlank", () => {
  const blank: Tab = { id: "b", url: "mini://newtab", title: "New Tab", pinned: false, private: false, agent: false, lastActive: 0 };
  it("is true for a plain Start page", () => { expect(isUntouchedBlank(blank)).toBe(true); });
  it("is false for a page with an address", () => { expect(isUntouchedBlank({ ...blank, url: "https://a.example/" })).toBe(false); });
  it.each<[string, Partial<Tab>]>([
    ["named", { name: "Reading" }],
    ["pinned", { pinned: true }],
    ["grouped", { group: "g1" }],
    ["private", { private: true }],
    ["agent", { agent: true }],
    ["peek", { peek: true }],
    ["snoozed", { snoozedUntil: 5 }],
    ["opened from a link", { parentId: "x" }],
    ["opened from another app", { openedBy: { appId: "dev.mini.notes", id: "n1" } }],
    ["a copy", { forkedFrom: "x" }],
  ])("is false for a %s Start page", (_name, extra) => { expect(isUntouchedBlank({ ...blank, ...extra })).toBe(false); });
});

describe("blankToClear", () => {
  const mk = (extra: Partial<Tab> = {}): Tab => ({ id: "b", url: "mini://newtab", title: "New Tab", pinned: false, private: false, agent: false, lastActive: 0, ...extra });
  const state = (tabs: Tab[], activeId: string): TabsState => ({ tabs, groups: [], activeId, rev: 0 });
  const a: Tab = { id: "a", url: "https://a.example/", title: "a", pinned: false, private: false, agent: false, lastActive: 0 };
  it("returns the blank page that was left", () => { expect(blankToClear(state([a, mk()], "a"), "b")).toBe("b"); });
  it("returns null when the page is in front", () => { expect(blankToClear(state([a, mk()], "b"), "b")).toBeNull(); });
  it("returns null for a missing id, no id, or a page with an address", () => {
    expect(blankToClear(state([a, mk()], "a"), "gone")).toBeNull();
    expect(blankToClear(state([a, mk()], "a"), null)).toBeNull();
    expect(blankToClear(state([a, mk()], "b"), "a")).toBeNull();
  });
  it("returns null when it is pinned or named", () => {
    expect(blankToClear(state([a, mk({ pinned: true })], "a"), "b")).toBeNull();
    expect(blankToClear(state([a, mk({ name: "x" })], "a"), "b")).toBeNull();
  });
  it("returns null for an id in keep", () => { expect(blankToClear(state([a, mk()], "a"), "b", new Set(["b"]))).toBeNull(); });
});

describe("openMany for imported tabs", () => {
  it("openMany with a profile puts that profile on each new tab and never on a private one", () => {
    const s = r(emptyTabs(), { type: "openMany", items: [
      { id: "a", url: "https://a.example/", profile: "work", now: 5 },
      { id: "b", url: "https://b.example/", profile: "work", private: true, now: 5 },
      { id: "c", url: "https://c.example/", now: 5 },
    ] });
    expect(s.tabs.map((t) => t.profile)).toEqual(["work", undefined, undefined]);
  });

  it("openMany with pinned and sleeping items puts pinned tabs in the pinned area and leaves the active tab alone", () => {
    const base = open(emptyTabs(), "front");
    const s = r(base, { type: "openMany", activateLast: false, items: [
      { id: "p", url: "https://p.example/", pinned: true, sleeping: true, now: 9 },
      { id: "o", url: "https://o.example/", sleeping: true, now: 9 },
    ] });
    expect(s.activeId).toBe("front");
    expect(s.tabs.filter((t) => t.pinned).map((t) => t.id)).toEqual(["p"]);
    expect(s.tabs.filter((t) => t.sleeping).map((t) => t.id)).toEqual(["p", "o"]);
    expect(sections(s).pinned.map((t) => t.id)).toEqual(["p"]);
  });
});
