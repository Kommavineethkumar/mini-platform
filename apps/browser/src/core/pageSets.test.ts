// Sets of pages that open by themselves: the time, what is left alone, what a computer that slept does, and what is kept.
import { afterEach, describe, expect, it } from "vitest";
import { WEEKDAYS } from "@mini/types/reminderDays";
import { SET_LEAD_MS, SET_PAGES_MAX, beingReadied, openedJustNow, opensAt, pagesToPick, readyWords, setLoads, setTimes, setsDue } from "./pageSets";
import { emptyTabs, restoreTabs, splitPrivate, tabsReducer, type TabAction } from "./tabs";
import type { PageSet, Tab, TabsState } from "./types";

const at = (mo: number, d: number, h: number, mi = 0, y = 2026) => new Date(y, mo - 1, d, h, mi).getTime();
const must = <T,>(v: T | null | undefined): T => { if (v == null) throw new Error("missing"); return v; };
const tab = (id: string, url: string, o: Partial<Tab> = {}): Tab => ({ id, url, title: id, group: null, pinned: false, private: false, agent: false, lastActive: 1, openedAt: 1, ...o });
const run = (s: TabsState, ...acts: TabAction[]) => acts.reduce(tabsReducer, s);
const wake = (s: TabsState, now: number) => run(s, { type: "wakeDue", now });
const one = (s: TabsState, id: string) => s.tabs.find((t) => t.id === id);
const open = (s: TabsState) => s.tabs.filter((t) => !t.snoozedUntil).map((t) => t.id);

// Monday, December 28 2026. The set opens at 9:00 on weekdays.
const NINE = at(12, 28, 9), PREP = NINE - 4 * 60_000;
const SET: PageSet = {
  id: "g1", name: "Morning", color: "#2f6fe4", when: { at: "09:00", days: [...WEEKDAYS] }, day: "2026-12-28",
  pages: [{ id: "a", url: "https://stats.example/", title: "Stats" }, { id: "b", url: "https://news.example/today", title: "News" }],
};
const front = tab("mine", "https://work.example/", { lastActive: 5 });
const base = (tabs: Tab[] = [front], set: PageSet = SET, groups: TabsState["groups"] = []): TabsState => ({ ...emptyTabs(), tabs, groups, activeId: tabs[0]?.id ?? null, sets: [set] });
const group = { id: "g1", name: "Morning", color: "#2f6fe4", collapsed: false };
const set = (s: TabsState) => must(s.sets?.[0]);

describe("a set of pages opens at its time", () => {
  it("does nothing until five minutes before", () => {
    const s = base();
    expect(wake(s, NINE - SET_LEAD_MS - 1)).toBe(s);
    expect(setTimes(s.sets, NINE - 3_600_000)).toEqual([NINE - SET_LEAD_MS]);
    expect(setsDue(s.sets, PREP)).toBe(true);
  });
  it("makes its tabs ready out of sight, once, then opens them as one group without touching the front tab", () => {
    const ready = wake(base(), PREP);
    expect(open(ready)).toEqual(["mine"]);
    expect(one(ready, "a")).toMatchObject({ group: "g1", snoozedUntil: NINE, url: "https://stats.example/" });
    expect(setsDue(ready.sets, PREP + 60_000)).toBe(false);
    expect(wake(ready, PREP + 60_000)).toBe(ready);
    const s = wake(ready, NINE);
    expect(open(s)).toEqual(["mine", "a", "b"]);
    expect(s.tabs.some((t) => t.backAt)).toBe(false); // the set is the news, not each of its pages
    expect(s.activeId).toBe("mine");
    expect(s.groups).toMatchObject([{ id: "g1", name: "Morning" }]);
    expect(set(s)).toMatchObject({ day: "2026-12-29", opened: { at: NINE, unread: 0 } });
    expect(set(s).ready).toBeUndefined();
    expect(openedJustNow(s, NINE).map((x) => x.id)).toEqual(["g1"]);
    expect(wake(s, NINE + 1)).toBe(s);
  });
  it("opens the same tabs again the next day, and Friday is followed by Monday", () => {
    let s = wake(base(), NINE);
    s = run(s, { type: "close", id: "a" }, { type: "close", id: "b" });
    s = wake(s, at(12, 29, 9));
    expect(open(s)).toEqual(["mine", "a", "b"]);
    for (const d of [30, 31]) s = wake(s, at(12, d, 9));
    s = wake(s, at(1, 1, 9, 0, 2027));
    expect(set(s).day).toBe("2027-01-04");
  });
});

describe("a computer that was asleep, away or moved", () => {
  it("opens late the same day, once, however many days were missed", () => {
    expect(open(wake(base(), at(12, 28, 17)))).toEqual(["mine", "a", "b"]);
    // Off since Monday morning, with its tabs made ready; on again on Wednesday at 11: Wednesday's, and once.
    for (const from of [base(), wake(base(), PREP)]) {
      const s = wake(from, at(12, 30, 11));
      expect(open(s)).toEqual(["mine", "a", "b"]);
      expect(set(s)).toMatchObject({ day: "2026-12-31", opened: { at: at(12, 30, 11), unread: 0 } });
      expect(wake(s, at(12, 30, 11, 1))).toBe(s);
    }
    // On again before that day's time: nothing yet.
    const early = wake(base(), at(12, 30, 8));
    expect(open(early)).toEqual(["mine"]);
    expect(set(early).day).toBe("2026-12-30");
  });
  it("does not open Friday's pages on Saturday, and takes back the tabs it had made ready", () => {
    const friday: PageSet = { ...SET, day: "2027-01-01" };
    const ready = wake(base([front], friday), at(1, 1, 8, 57, 2027));
    expect(ready.tabs).toHaveLength(3);
    const s = wake(ready, at(1, 2, 12, 0, 2027));
    expect(s.tabs.map((t) => t.id)).toEqual(["mine"]);
    expect(set(s)).toMatchObject({ day: "2027-01-04" });
    expect(set(s).opened).toBeUndefined();
  });
  it("still opens a late evening's set a little after midnight", () => {
    const late: PageSet = { ...SET, when: { at: "23:50" } };
    expect(open(wake(base([front], late), at(12, 29, 0, 20)))).toEqual(["mine", "a", "b"]);
  });
  it("skips one day off", () => {
    const ready = wake(base(), PREP);
    const s = run(ready, { type: "skipSet", id: "g1", day: "2026-12-28", now: PREP });
    expect(s.tabs.map((t) => t.id)).toEqual(["mine"]);
    expect(set(s).day).toBe("2026-12-29");
    // A second press, or one that comes after the time moved on, skips nothing more.
    expect(run(s, { type: "skipSet", id: "g1", day: "2026-12-28", now: PREP })).toBe(s);
  });
});

describe("9:00 stays 9:00", () => {
  const zone = process.env.TZ;
  afterEach(() => { if (zone === undefined) delete process.env.TZ; else process.env.TZ = zone; });
  it("when the clocks change", () => {
    process.env.TZ = "America/New_York";
    let s = base([front], { ...SET, when: { at: "09:00" }, day: "2026-03-07" });
    s = wake(s, new Date("2026-03-07T14:00:00Z").getTime());
    // The clocks go forward on March 8: 9:00 is an hour sooner by the world's clock.
    expect(opensAt(set(s))).toBe(new Date("2026-03-08T13:00:00Z").getTime());
  });
  it("after a trip", () => {
    process.env.TZ = "Asia/Kolkata";
    const s = opensAt(SET);
    process.env.TZ = "Europe/Berlin";
    expect(opensAt(SET) - s).toBe(4.5 * 3_600_000);
  });
});

describe("a clock that was wrong", () => {
  it("ahead for a while: the set opens again the next day, not when that day comes", () => {
    // The clock said January 28 for a moment, and four minutes before nine on the 29th.
    const ahead = wake(wake(base(), at(1, 28, 9, 0, 2027)), at(1, 29, 8, 56, 2027));
    expect(set(ahead)).toMatchObject({ day: "2027-01-29", ready: "2027-01-29" });
    const right = at(12, 28, 10);
    expect(setsDue(ahead.sets, right)).toBe(true);
    const s = wake(ahead, right);
    expect(set(s).day).toBe("2026-12-29");
    expect(set(s).opened).toBeUndefined();
    expect(setsDue(s.sets, right + 60_000)).toBe(false);
    expect(open(wake(s, at(12, 29, 9)))).toEqual(["mine", "a", "b"]);
  });
});

describe("a clock that was ahead at night", () => {
  it("found the day missed, and the set still opens the next day by the right clock", () => {
    const opened = wake(base(), NINE), ahead = wake(opened, at(1, 6, 2, 25, 2027));
    expect(set(ahead)).toMatchObject({ day: "2027-01-06", opened: { at: NINE } });
    const s = wake(ahead, at(12, 28, 12));
    expect(set(s)).toMatchObject({ day: "2026-12-29", opened: { at: NINE } });
    expect(set(s).missed).toBeUndefined();
    expect(setsDue(s.sets, at(12, 28, 12, 1))).toBe(false);
  });
});

describe("pages that are open already", () => {
  const theirs = (o: Partial<Tab> = {}) => [front, tab("a", "https://stats.example/", { group: "g1", ...o }), tab("b", "https://news.example/today", { group: "g1", ...o })];
  it("keeps yesterday's tabs, never a second pile, and counts how often nobody looked", () => {
    let s = base(theirs(), SET, [group]);
    for (const [i, d] of [28, 29, 30, 31].entries()) {
      s = wake(s, at(12, d, 9));
      expect(s.tabs).toHaveLength(3);
      expect(set(s).opened?.unread).toBe(i);
    }
    // Three times unread: it opens without loading its pages or saying so.
    expect(openedJustNow(s, at(12, 31, 9))).toEqual([]);
    expect(setLoads(s, at(12, 31, 9))).toEqual([]);
    s = run(s, { type: "activate", id: "a", now: at(12, 31, 9, 5) });
    s = run(s, { type: "activate", id: "mine", now: at(12, 31, 9, 6) });
    s = wake(s, at(1, 1, 9, 0, 2027));
    expect(set(s).opened?.unread).toBe(0);
    expect(setLoads(s, at(1, 1, 9, 0, 2027)).map((l) => [l.tabId, l.again])).toEqual([["a", true], ["b", true]]);
  });
  it("takes in a page that stands by itself, but only at the time", () => {
    const s = base([front, tab("x", "https://stats.example/?utm_source=mail")]);
    const ready = wake(s, PREP);
    expect(one(ready, "x")?.group).toBeNull();
    expect(ready.tabs.map((t) => t.id)).toEqual(["mine", "x", "b"]);
    const done = wake(ready, NINE);
    expect(one(done, "x")?.group).toBe("g1");
    expect(done.tabs).toHaveLength(3);
    expect(set(done).pages.map((p) => p.id)).toEqual(["x", "b"]);
  });
  it("leaves a page in front, pinned or in another group where it is, and opens no copy", () => {
    for (const o of [{}, { pinned: true }, { group: "g2" }] as Partial<Tab>[]) {
      const x = tab("x", "https://stats.example/", o), other = { ...group, id: "g2", name: "Other" };
      const s = wake(base(Object.keys(o).length ? [front, x] : [x], SET, [other]), NINE);
      expect(one(s, "x")).toMatchObject({ group: o.group ?? null, pinned: !!o.pinned });
      expect(s.tabs.filter((t) => t.url === "https://stats.example/")).toHaveLength(1);
    }
  });
  it("leaves a tab that went to another site as it is, and opens the page beside it", () => {
    const [, a, b] = theirs();
    const s = wake(base([front, { ...must(a), url: "https://elsewhere.example/story" }, must(b)], SET, [group]), NINE);
    expect(one(s, "a")?.url).toBe("https://elsewhere.example/story");
    expect(one(s, "a_20261228")).toMatchObject({ url: "https://stats.example/", group: "g1" });
    expect(set(s).pages.map((p) => p.id)).toEqual(["a_20261228", "b"]);
    // The next time, its id does not grow.
    const again = wake(run(s, { type: "update", id: "a_20261228", patch: { url: "https://third.example/" } }), at(12, 29, 9));
    expect(set(again).pages[0]?.id).toBe("a_20261229");
  });
  it("leaves a tab the person snoozed until its own time", () => {
    const s = wake(base([front, tab("a", "https://stats.example/", { group: "g1", snoozedUntil: at(12, 28, 15) })], SET, [group]), NINE);
    expect(one(s, "a")?.snoozedUntil).toBe(at(12, 28, 15));
  });
  it("opens a page of another profile beside the one open here", () => {
    const own: PageSet = { ...SET, pages: [{ id: "a", url: "https://stats.example/", title: "Stats", profile: "project-x" }] };
    const s = wake(base([front, tab("x", "https://stats.example/")], own), NINE);
    expect(one(s, "a")).toMatchObject({ profile: "project-x", group: "g1" });
  });
});

describe("loading", () => {
  it("lists the pages to load before the time and again at it, never the one in front", () => {
    const ready = wake(base(), PREP);
    expect(setLoads(ready, PREP)).toEqual([
      { tabId: "a", url: "https://stats.example/", again: false, key: "a:2026-12-28" },
      { tabId: "b", url: "https://news.example/today", again: false, key: "b:2026-12-28" },
    ]);
    const s = wake(ready, NINE);
    expect(setLoads(s, NINE).map((l) => [l.key, l.again])).toEqual([[`a:${NINE}`, false], [`b:${NINE}`, false]]);
    expect(setLoads(run(s, { type: "activate", id: "a", now: NINE + 5 }), NINE + 9).map((l) => l.tabId)).toEqual(["b"]);
    expect(setLoads(s, NINE + 13 * 3_600_000)).toEqual([]);
  });
});

describe("setting one up and keeping it", () => {
  it("offers the group's pages, and never a private, agent or start page", () => {
    const s = { ...base([
      tab("a", "https://stats.example/", { group: "g1" }), tab("n", "mini://newtab", { group: "g1" }), tab("d", "https://stats.example/", { group: "g1" }),
      tab("p", "https://secret.example/", { private: true }), tab("ag", "https://bot.example/", { agent: true }), tab("l", "https://loose.example/"), tab("pin", "https://pin.example/", { pinned: true }),
    ], SET, [group]), sets: undefined };
    expect(pagesToPick(s, "g1").map((p) => p.id)).toEqual(["a"]);
    expect(pagesToPick(s, null).map((p) => p.id)).toEqual(["l"]);
    expect(pagesToPick({ ...s, tabs: [...s.tabs, tab("e", "https://new.example/", { group: "g1" })] }, "g1", SET).map((p) => p.id)).toEqual(["a", "b", "e"]);
  });
  it("offers the set's own page, not where the person went from it", () => {
    const s = base([tab("a", "https://stats.example/report/7", { group: "g1" })], SET, [group]);
    expect(pagesToPick(s, "g1", SET).map((p) => p.url)).toEqual(["https://stats.example/", "https://news.example/today"]);
  });
  it("goes by its group's name and colour, and outlives the group", () => {
    let s = run(base([front, tab("a", "https://stats.example/", { group: "g1" })], SET, [group]), { type: "renameGroup", id: "g1", name: "Dawn" }, { type: "setGroupColor", id: "g1", color: "#178542" });
    s = run(s, { type: "removeGroup", id: "g1" }, { type: "close", id: "a" });
    s = wake(s, NINE);
    expect(s.groups).toMatchObject([{ id: "g1", name: "Dawn", color: "#178542" }]);
  });
  it("is dropped with the tabs that were waiting, and leaves the open ones", () => {
    const ready = wake(base([front, tab("a", "https://stats.example/", { group: "g1" })], SET, [group]), PREP);
    const s = run(ready, { type: "dropSet", id: "g1" });
    expect(s.tabs.map((t) => t.id)).toEqual(["mine", "a"]);
    expect(s.sets).toBeUndefined();
  });
  it("opens now on a press, and still opens at its time", () => {
    const s = run(base(), { type: "openSet", id: "g1", now: at(12, 28, 7) });
    expect(open(s)).toEqual(["mine", "a", "b"]);
    expect(s.activeId).toBe("mine");
    expect(set(s)).toMatchObject({ day: "2026-12-28", opened: { unread: 0 } });
    // While it was being made ready, that press is the opening.
    expect(set(run(wake(base(), PREP), { type: "openSet", id: "g1", now: PREP + 1 })).day).toBe("2026-12-29");
  });
  it("is read back checked, stays with the shared tabs, and is never kept with the private ones", () => {
    const saved = JSON.parse(JSON.stringify(base()));
    expect(restoreTabs(saved, "shared").sets).toEqual([SET]);
    expect(restoreTabs(saved, "private").sets).toBeUndefined();
    expect(splitPrivate(run(base(), { type: "open", id: "p", url: "https://secret.example/", private: true, now: 9 })).shared.sets).toEqual([SET]);
    const bad = [null, { ...SET, when: { at: "25:00" } }, { ...SET, day: "soon" }, { ...SET, pages: [] }, { ...SET, pages: [{ id: "x", url: "javascript:alert(1)", title: "" }] }];
    expect(restoreTabs({ ...saved, sets: bad }, "shared").sets).toBeUndefined();
    const many = Array.from({ length: 40 }, (_, i) => ({ id: `t${i}`, url: `https://s${i}.example/`, title: "" }));
    expect(restoreTabs({ ...saved, sets: [{ ...SET, pages: many }] }, "shared").sets?.[0]?.pages).toHaveLength(SET_PAGES_MAX);
  });
  it("says what opened in one line", () => {
    expect(readyWords([SET])).toBe("Morning is ready: 2 pages");
    expect(readyWords([SET, { ...SET, id: "g2" }, { ...SET, id: "g3" }])).toBe("Morning and 2 more sets of pages are ready");
    expect(readyWords([])).toBe("");
  });
});

it("tells the tabs that wait for the time of their set from a snooze of the person's own", () => {
  const own = tab("own", "https://own.example/", { snoozedUntil: NINE });
  const s = wake(base([front, own]), PREP);
  expect(s.tabs.filter((t) => beingReadied(s, t)).map((t) => t.id)).toEqual(["a", "b"]);
  const later = wake(s, NINE);
  expect(later.tabs.some((t) => beingReadied(later, t))).toBe(false);
});
