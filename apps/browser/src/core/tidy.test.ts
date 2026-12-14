import { describe, expect, it } from "vitest";
import { TIDY_MAX_PER_RUN, tabsToTidy } from "./tidy";
import type { Tab, TabsState } from "./types";

const DAY = 86_400_000;
const NOW = 100 * DAY;

const tab = (id: string, over: Partial<Tab> = {}): Tab => ({
  id, url: `https://${id}.example/`, title: id, pinned: false, private: false, agent: false, lastActive: NOW - 10 * DAY, ...over,
});
const state = (tabs: Tab[], activeId: string | null = null): TabsState => ({ tabs, groups: [], activeId, rev: 0 });

describe("tidying inactive tabs", () => {
  it("does nothing unless a number of days is set", () => {
    const s = state([tab("a")]);
    for (const days of [0, -3, 1.5, NaN, Infinity]) expect(tabsToTidy(s, NOW, days)).toEqual({ ids: [], left: 0 });
  });

  it("picks an unpinned tab idle for exactly N days, not one millisecond fewer", () => {
    const s = state([tab("exact", { lastActive: NOW - 7 * DAY }), tab("almost", { lastActive: NOW - 7 * DAY + 1 })]);
    expect(tabsToTidy(s, NOW, 7)).toEqual({ ids: ["exact"], left: 0 });
  });

  it("leaves the tab in front, tabs in the keep set, pinned, private, agent and Peek tabs alone", () => {
    const s = state([
      tab("front"), tab("other-pane"), tab("pin", { pinned: true }), tab("priv", { private: true }),
      tab("bot", { agent: true }), tab("peek", { peek: true }), tab("plain"),
    ], "front");
    expect(tabsToTidy(s, NOW, 7, new Set(["other-pane"]))).toEqual({ ids: ["plain"], left: 0 });
  });

  it("leaves snoozed tabs and tabs in a group alone", () => {
    const s = { ...state([tab("snoozed", { snoozedUntil: NOW + DAY }), tab("grouped", { group: "g1" }), tab("loose")]), groups: [{ id: "g1", name: "Work", color: "#123456", collapsed: false }] };
    expect(tabsToTidy(s, NOW, 7)).toEqual({ ids: ["loose"], left: 0 });
  });

  it("never picks a tab whose time is unknown (0) or in the future", () => {
    const s = state([tab("unknown", { lastActive: 0 }), tab("future", { lastActive: NOW + DAY }), tab("negative", { lastActive: -5 }), tab("nan", { lastActive: NaN }), tab("old")]);
    expect(tabsToTidy(s, NOW, 7)).toEqual({ ids: ["old"], left: 0 });
  });

  it("leaves a tab alone that was just touched or woken from a snooze (lastActive = now)", () => {
    const s = state([tab("touched", { lastActive: NOW }), tab("woken", { lastActive: NOW, snoozedUntil: null }), tab("idle")]);
    expect(tabsToTidy(s, NOW, 7)).toEqual({ ids: ["idle"], left: 0 });
  });

  it("never picks a tab that recently closed tabs could not keep (blank page, start page, empty address)", () => {
    const s = state([
      tab("blank", { url: "about:blank" }), tab("start", { url: "mini://newtab" }), tab("empty", { url: "" }), tab("real"),
    ]);
    expect(tabsToTidy(s, NOW, 7)).toEqual({ ids: ["real"], left: 0 });
  });

  it("counts a sleeping tab as idle", () => {
    const s = state([tab("asleep", { sleeping: true })]);
    expect(tabsToTidy(s, NOW, 7)).toEqual({ ids: ["asleep"], left: 0 });
  });

  it("lists the longest-idle tab first and keeps tab order on ties", () => {
    const s = state([
      tab("b", { lastActive: NOW - 20 * DAY }), tab("newest", { lastActive: NOW - 8 * DAY }), tab("oldest", { lastActive: NOW - 40 * DAY }), tab("a", { lastActive: NOW - 20 * DAY }),
    ]);
    expect(tabsToTidy(s, NOW, 7).ids).toEqual(["oldest", "b", "a", "newest"]);
  });

  it("takes at most TIDY_MAX_PER_RUN and says how many are left", () => {
    const tabs = Array.from({ length: TIDY_MAX_PER_RUN + 3 }, (_, i) => tab(`t${i}`, { lastActive: NOW - (30 + i) * DAY }));
    const out = tabsToTidy(state(tabs), NOW, 7);
    expect(out.ids).toHaveLength(TIDY_MAX_PER_RUN);
    expect(out.left).toBe(3);
    expect(out.ids[0]).toBe(`t${TIDY_MAX_PER_RUN + 2}`);
  });

  it("does not change the state it reads", () => {
    const tabs = [tab("a", { lastActive: NOW - 30 * DAY }), tab("b", { lastActive: NOW - 40 * DAY })];
    tabs.forEach(Object.freeze);
    const s = Object.freeze({ tabs: Object.freeze(tabs) as Tab[], groups: Object.freeze([]) as never[], activeId: null, rev: 0 });
    expect(tabsToTidy(s, NOW, 7).ids).toEqual(["b", "a"]);
  });
});
