import { expect, it } from "vitest";
import type { Row } from "../src/core";
import type { DayEvent } from "../src/day/read";
import { COMMON_WORK } from "../src/dayTime";
import { sortBacklog } from "../src/backlogFind";
import { clashes, clockSpan, freeShort, fullness, fullWords, inGroups, inOrder, landing, landingWords, lanes, leftWords, placesFrom, sizeOf, waitingOf, weekSays } from "../src/planweek/planWeekModel";
import { weekOf } from "../src/weekPlan";

const NOW = new Date(2026, 11, 22, 10, 30), TUE = "2026-12-22", WED = "2026-12-23", MON = "2026-12-21"; // a Tuesday
const hour = (id: string, date: string, startTime: string, more: object = {}): Row => ({ id, date, startTime, intention: id, category: "Learning", status: "planned", updatedAt: "x", ...more });
const item = (id: string, minutes: unknown, more: object = {}): Row => ({ id, title: id, minutes, status: "open", createdAt: `2026-12-0${id.length}T08:00:00.000Z`, ...more });
const event = (date: string, from: string, to: string, title = "Lunch"): DayEvent => ({ title, start: new Date(`${date}T${from}:00`).getTime(), end: new Date(`${date}T${to}:00`).getTime() });
const plain = (t: string) => t.replace(/[\u00a0\u202f]/g, " ");

it("counts how much of an item is planned, also for one from before items had a size in hours", () => {
  expect([item("a", 60), item("a", 61), item("a", 240), item("a", undefined), item("a", 15)].map(sizeOf)).toEqual([1, 2, 4, 1, 1]);
  const items = [item("book", 180), item("call", 30), item("old", undefined), item("gone", 60, { status: "completed" })];
  const hours = [hour("1", TUE, "09:00", { backlogId: "book", status: "completed" }), hour("2", WED, "09:00", { backlogId: "book" }), hour("3", WED, "11:00", { backlogId: "call" }), hour("4", WED, "12:00")];
  const list = waitingOf(items, hours);
  expect(list.map(w => [w.item.id, w.size, w.planned, w.closed, w.left])).toEqual([["book", 3, 1, 1, 1], ["call", 1, 1, 0, 0], ["old", 1, 0, 0, 1]]);
  expect(list.map(leftWords)).toEqual(["1 of 3 hours to plan", "On the plan", "1 hour"]);
  // More hours than it was thought to take is no less than none left.
  expect(waitingOf([item("a", 60)], [hour("1", TUE, "09:00", { backlogId: "a" }), hour("2", TUE, "10:00", { backlogId: "a" })])[0]?.left).toBe(0);
});

it("puts items in order and under headings, those that say nothing last", () => {
  const items = [item("a", 60), item("bb", 180, { importance: "Low", due: "2026-12-24" }), item("ccc", 120, { importance: "High" }), item("dddd", 60, { due: "2026-12-20" }), item("eeeee", 60, { due: "2027-01-10", importance: "strange" })];
  const list = waitingOf(items, []), ids = (l: { item: Row }[]) => l.map(w => w.item.id);
  expect(ids(inOrder(list, "Date"))).toEqual(["dddd", "bb", "eeeee", "ccc", "a"]);
  expect(ids(inOrder(list, "How much it matters")).slice(0, 2)).toEqual(["ccc", "bb"]);
  expect(ids(inOrder(list, "Longest")).slice(0, 2)).toEqual(["bb", "ccc"]);
  expect(ids(inOrder(list, "Newest"))[0]).toBe("eeeee");
  const under = (by: Parameters<typeof inGroups>[1]) => inGroups(inOrder(list, "Date"), by, TUE, "2026-12-26", b => (b.id === "a" ? "Zoo" : b.id === "bb" ? "Atlas" : "")).map(g => [g.name, ...ids(g.list)]);
  expect(under("Date")).toEqual([["Date has passed", "dddd"], ["By the end of this week", "bb"], ["Later", "eeeee"], ["No date", "ccc", "a"]]);
  expect(under("Project")).toEqual([["Atlas", "bb"], ["Zoo", "a"], ["No project", "dddd", "eeeee", "ccc"]]);
  expect(under("How much it matters").map(g => g[0])).toEqual(["Matters a lot", "Matters a little", "Not said"]);
  expect(sortBacklog(items, "Date").map(b => b.id)).toEqual(["dddd", "bb", "eeeee", "ccc", "a"]);
  expect(sortBacklog(items, "Matters most")[0]?.id).toBe("ccc");
});

it("says how full a day is, with what is on Schedule and without the part that is over", () => {
  const hours = [hour("a", TUE, "11:00"), hour("b", WED, "09:00")], full = (date: string, events: { start: number; end: number; title: string }[] = [], work = COMMON_WORK) => fullness(date, hours, events, work, NOW);
  expect(full(TUE).free).toBe(6);
  expect(full(WED, [{ start: 720, end: 810, title: "Lunch" }])).toMatchObject({ hours: 1, events: 90, free: 7, work: 600 });
  expect(fullWords(full(WED, [{ start: 720, end: 810, title: "Lunch" }]))).toBe("1 hour on the plan, 1 h 30 min on your schedule. 7 hours still free.");
  expect(freeShort(full(WED, [{ start: 480, end: 1080, title: "Trip" }]))).toBe("Full");
  expect(freeShort(full(WED, [], []))).toBe("Day off");
  expect(freeShort(full(MON))).toBe("Nothing");
});

it("marks what clashes and stands it side by side", () => {
  const day = weekOf([hour("a", WED, "09:00"), hour("b", WED, "09:30"), hour("c", WED, "12:00"), hour("d", WED, "15:00")], WED, 1)[2]!;
  expect([...clashes(day, [{ start: 750, end: 780, title: "" }])]).toEqual([["a", "“b”"], ["b", "“a”"], ["c", "Something on your schedule"]]);
  expect(lanes(day.hours).get("b")).toEqual({ lane: 1, of: 2 });
  expect(lanes(day.hours).get("d")).toEqual({ lane: 0, of: 1 });
  expect(clockSpan([day], [COMMON_WORK], false)).toEqual({ from: 480, to: 1080 });
  expect(clockSpan([{ date: WED, hours: [hour("e", WED, "06:30"), hour("f", WED, "20:15")] }], [], false)).toEqual({ from: 360, to: 1320 });
  expect(clockSpan([day], [], true)).toEqual({ from: 0, to: 1440 });
});

it("lands where it is let go of, at the next free hour, or in the place of another hour", () => {
  const a = hour("a", WED, "09:00"), b = hour("b", TUE, "14:00"), done = hour("done", WED, "15:00", { status: "completed" }), was = hour("was", MON, "09:00");
  const around = { hours: [a, b, done, was], events: [event(WED, "10:00", "11:30")], now: NOW }, it = { item: item("x", 60) };
  expect(landing(it, WED, 13 * 60, around)).toEqual({ date: WED, startTime: "13:00" });
  expect(landing(it, WED, 9 * 60, around)).toEqual({ date: WED, startTime: "12:00", after: "“a”" });
  expect(landing(it, WED, 10 * 60, around)).toEqual({ date: WED, startTime: "12:00", after: "Lunch" });
  expect(landing(it, WED, null, around)).toEqual({ date: WED, startTime: "12:00" });
  expect([landing(it, MON, 600, around), landing(it, TUE, 600, around), landing(it, TUE, 660, around)?.startTime]).toEqual([null, null, "11:00"]);
  const swap = landing({ hour: b }, WED, 9 * 60, around);
  expect(swap).toMatchObject({ date: WED, startTime: "09:00", swap: { id: "a" } });
  expect(plain(landingWords(swap!, TUE))).toBe("Changes places with “a”, tomorrow at 9:00 AM");
  // One that is done keeps its place, and an hour from a day that is over has no place to give.
  expect(landing({ hour: b }, WED, 15 * 60, around)).toEqual({ date: WED, startTime: "16:00", after: "“done”" });
  expect(landing({ hour: was }, WED, 9 * 60, around)).toEqual({ date: WED, startTime: "12:00", after: "“a”" });
  expect([landing({ hour: a }, WED, 9 * 60, around), landing({ hour: done }, TUE, 960, around), landing({ hour: hour("old", TUE, "16:00", { updatedAt: undefined }) }, WED, 960, around)]).toEqual([null, null, null]);
  expect(placesFrom({ date: WED, startTime: "13:00" }, 3, around).map(p => p.startTime)).toEqual(["13:00", "14:00", "16:00"]);
  expect(placesFrom({ date: WED, startTime: "22:00" }, 4, around).map(p => p.startTime)).toEqual(["22:00", "23:00"]);
});

it("sums the week up in a line", () => {
  expect(weekSays(9, 14, false, 0)).toBe("9 hours to plan, and 14 hours still free this week.");
  expect(weekSays(3, 0, false, 1)).toBe("3 hours to plan, and no free hour is left this week. One hour clashes with something.");
  expect(weekSays(0, 1, false, 0)).toBe("1 hour still free this week.");
  expect(weekSays(2, 0, true, 0)).toBe("This week is over.");
});
