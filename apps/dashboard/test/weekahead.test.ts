// The week ahead (core/weekahead.ts): which days it shows, how full each is, what does not fit, and the sentence on top.
import { describe, expect, it } from "vitest";
import type { WorkingDays } from "@mini/kit";
import { buildWeek, hiddenWeek, hours, weekFor, type WeekInput } from "../src/core/weekahead";

// Monday, January 12 2026.
const at = (day: number, h = 9, m = 0) => new Date(2026, 0, day, h, m).getTime();
const date = (day: number) => `2026-01-${String(day).padStart(2, "0")}`;
const OFF = [6, 7], NONE: WorkingDays = new Map();
const ev = (day: number, from: string, to: string, o: Record<string, unknown> = {}) => ({ title: "Review", start: `${date(day)}T${from}`, end: `${date(day)}T${to}`, day: date(day), mine: true, ...o });
const task = (id: string, due: number | null, o: Record<string, unknown> = {}) => ({ id, title: `Task ${id}`, columnId: "a", due: due === null ? null : date(due), updatedAt: 1, ...o });
const block = (id: string, day: number, h: number, minutes: number, title = `Task ${id}`) => ({ id: `b${id}`, title, start: at(day, h), end: at(day, h) + minutes * 60_000, taskId: id });
const input = (o: { events?: unknown[] | null; tasks?: unknown[] | null; blocks?: unknown[]; lengths?: Record<string, number> | null; picks?: unknown; working?: WorkingDays } = {}): WeekInput => ({
  schedule: o.events === null ? { installed: false } : { installed: true, out: { events: o.events ?? [], now: "", truncated: false } },
  board: o.tasks === null ? { installed: false } : { installed: true, out: { board: { columns: [{ id: "a", name: "To do" }, { id: "z", name: "Done" }] }, tasks: o.tasks ?? [] } },
  blocks: { blocks: o.blocks ?? [], now: 0, ...(o.lengths === null ? {} : { fit: { lengths: Object.entries(o.lengths ?? {}).map(([t, minutes]) => ({ task: t, minutes })) } }) },
  picks: o.picks, working: o.working ?? NONE,
});
const build = (i: WeekInput, now: number) => buildWeek(i, now, OFF);

describe("which week", () => {
  it("is the rest of this one until Thursday noon, then the coming one until Sunday", () => {
    const span = (day: number, h: number) => { const s = weekFor(at(day, h), NONE, OFF); return [s.kind, s.monday, s.first, s.last]; };
    expect(span(12, 8)).toEqual(["rest", date(12), date(12), date(18)]);
    expect(span(15, 11)).toEqual(["rest", date(12), date(15), date(18)]);
    expect(span(15, 12)).toEqual(["next", date(19), date(19), date(25)]);
    expect(span(18, 23)).toEqual(["next", date(19), date(19), date(25)]);
  });
  it("is the coming one sooner for someone whose own week is over", () => {
    const mine: WorkingDays = new Map([12, 13, 14, 15, 16, 17, 18].map((d) => [date(d), { off: d > 13, parts: d > 13 ? [] : [{ from: 540, to: 1020 }] }]));
    expect(weekFor(at(13, 16), mine, OFF).kind).toBe("rest");
    expect(weekFor(at(13, 18), mine, OFF).kind).toBe("next");
  });
  it("is hidden by its Monday, and anything else kept hides nothing", () => {
    expect(hiddenWeek({ hidden: date(12) })).toBe(date(12));
    for (const v of [null, "x", { hidden: 4 }, { hidden: "soon" }]) expect(hiddenWeek(v)).toBe("");
  });
});

describe("how full a day is", () => {
  it("counts working hours once, however the events lie over each other or past the day", () => {
    const w = build(input({ events: [ev(13, "09:00", "11:00"), ev(13, "10:00", "12:00"), ev(13, "17:00", "20:00"), ev(13, "13:00", "14:00", { mine: false })] }), at(12, 7));
    expect(w.days.map((d) => d.name)).toEqual(["Today", "Tuesday", "Wednesday", "Thursday", "Friday"]);
    expect(w.days[1]).toMatchObject({ fill: { of: 600, meetings: 240, planned: 0, free: 360 }, words: "4 hr of meetings, 6 hr free" });
    expect(w.days[2]?.words).toBe("Nothing booked");
  });
  it("tells time set aside from meetings, though Schedule lists it as an event too", () => {
    const w = build(input({ events: [ev(13, "09:00", "10:00", { title: "Task a", private: true }), ev(13, "09:00", "10:00"), ev(13, "14:00", "15:00", { title: "Task a", private: true })], blocks: [block("a", 13, 14, 60)] }), at(12, 7));
    expect(w.days[1]?.words).toBe("1 hr of meetings, 1 hr planned, 8 hr free");
  });
  it("counts today from now on, and says when its hours are over", () => {
    const events = [ev(12, "09:00", "10:00"), ev(12, "15:00", "16:00")];
    expect(build(input({ events }), at(12, 13, 22)).days[0]?.words).toBe("1 hr of meetings, 3 hr 35 min free");
    expect(build(input({ events, tasks: [task("a", 12)] }), at(12, 19)).days[0]).toMatchObject({ words: "Working hours are over", dueWords: "1 task due" });
  });
  it("names an all day event instead of filling the day with it", () => {
    const w = build(input({ events: [{ title: "Trip to Leeds", start: `${date(13)}T00:00`, end: `${date(15)}T00:00`, mine: true }] }), at(12, 7));
    expect(w.days.map((d) => d.words)).toEqual(["Nothing booked", "Nothing booked, all day: Trip to Leeds", "Nothing booked, all day: Trip to Leeds", "Nothing booked", "Nothing booked"]);
  });
  it("goes by the person's own hours, and shows a day off only when something is due", () => {
    const working: WorkingDays = new Map([[date(12), { off: false, parts: [{ from: 540, to: 720 }, { from: 780, to: 960 }] }], [date(14), { off: true, parts: [] }], [date(15), { off: true, parts: [] }]]);
    const w = build(input({ events: [ev(12, "11:00", "14:00")], tasks: [task("a", 14)], working }), at(12, 7));
    expect(w.days.map((d) => d.day)).toEqual([date(12), date(13), date(14), date(16)]);
    expect(w.days[0]?.fill).toEqual({ of: 360, meetings: 120, planned: 0, free: 240 });
    expect(w.days[2]).toMatchObject({ words: "Day off", dueWords: "1 task due" });
    expect(w.basis).toContain("Counted within your working hours.");
  });
  it("reads lengths plainly", () => { expect([45, 60, 90, 203].map(hours)).toEqual(["45 min", "1 hr", "1 hr 30 min", "3 hr 20 min"]); });
});

describe("what does not fit", () => {
  const full = (day: number) => ev(day, "08:00", "18:00");
  it("is said from the lengths the person gave, with everything due by then and what is already planned", () => {
    const events = [ev(12, "08:00", "17:00"), ev(13, "08:00", "17:00")], tasks = [task("a", 13), task("b", 12)];
    // 2 hr free by the end of Tuesday.
    expect(build(input({ events, tasks, lengths: { a: 60, b: 60 } }), at(12, 7)).days.map((d) => d.tight)).toEqual([null, null, null, null, null]);
    const over = build(input({ events, tasks, lengths: { a: 120, b: 60 } }), at(12, 7));
    expect(over.days.map((d) => d.tight?.words ?? "")).toEqual(["", "Does not fit: 3 hr of tasks due by then, 2 hr free", "", "", ""]);
    expect(over.says).toBe("What is due by Tuesday does not fit: 3 hr of tasks, 2 hr free.");
    // An hour of it has its time already: 1 hr free, 2 hr to place, so still short; with both hours planned it fits.
    expect(build(input({ events: [...events, ev(13, "17:00", "18:00", { title: "Task a" })], tasks, blocks: [block("a", 13, 17, 60)], lengths: { a: 60, b: 60 } }), at(12, 7)).days[1]?.tight).toBeNull();
  });
  it("invents no length: a task without one is only counted", () => {
    const w = build(input({ events: [ev(12, "08:00", "17:00")], tasks: [task("a", 12), task("b", 12), task("c", 12)], lengths: { a: 30 } }), at(12, 7));
    expect(w.days[0]?.tight).toBeNull();
    expect(w.basis).toContain("2 of 3 tasks have no length set and are only counted.");
  });
  it("is said without any length when nothing at all is free before the date", () => {
    const w = build(input({ events: [full(12), full(13)], tasks: [task("a", 13)] }), at(12, 7));
    expect(w.days[1]?.tight?.words).toBe("Does not fit: nothing is free before then");
    expect(w.says).toBe("What is due by Tuesday does not fit: nothing is free before then.");
    // Its time is set aside: nothing is missing.
    expect(build(input({ events: [ev(12, "08:00", "17:00"), full(13)], tasks: [task("a", 13)], blocks: [block("a", 12, 17, 60)] }), at(12, 7)).days[1]?.tight).toBeNull();
  });
  it("takes the lengths given in Plan today where Schedule has none", () => {
    const w = build(input({ events: [ev(12, "08:00", "17:00")], tasks: [task("a", 12)], picks: { day: date(12), tasks: [{ id: "a", minutes: 120 }] } }), at(12, 7));
    expect(w.days[0]?.tight).toMatchObject({ need: 120, room: 60 });
  });
});

describe("the sentence", () => {
  const says = (i: WeekInput, now = at(12, 7)) => build(i, now).says;
  it("names the fullest day when one stands out", () => {
    expect(says(input({ events: [ev(14, "09:00", "14:00"), ev(13, "09:00", "10:00")], tasks: [task("a", 14), task("b", 14), task("c", 14)] }))).toBe("Wednesday is the fullest: 5 hr of meetings and 3 tasks due.");
  });
  it("says a quiet week is quiet", () => {
    expect(says(input({ events: [ev(13, "09:00", "11:00"), ev(15, "09:00", "11:00")] }))).toBe("A quiet week: 4 hr of meetings, nothing due.");
    expect(says(input({ tasks: [task("a", 15)] }), at(14, 9))).toBe("The rest of the week is quiet: no meetings, 1 task due.");
  });
  it("gives the week in numbers when no day stands out", () => {
    expect(says(input({ events: [13, 14, 15].map((d) => ev(d, "09:00", "13:00")), tasks: [task("a", 13)] }))).toBe("12 hr of meetings, 1 task due, with no day much fuller than the others.");
  });
  it("speaks of one app when the other is not here", () => {
    expect(says(input({ events: null, tasks: [task("a", 14), task("b", 14), task("c", 15)] }))).toBe("3 tasks are due this week, most of them on Wednesday.");
    expect(says(input({ events: null, tasks: [task("a", 14)] }))).toBe("One task is due, on Wednesday.");
    expect(says(input({ events: [ev(13, "09:00", "11:00")], tasks: null }))).toBe("A quiet week: 2 hr of meetings.");
    expect(says(input({ events: null, tasks: null }))).toBe("");
  });
});

describe("what is due, and time for it", () => {
  it("lists the person's open tasks by day, and what was due before the days shown", () => {
    const tasks = [task("late", 9), task("fri", 16), task("mon", 19), task("done", 19, { columnId: "z" }), task("bot", 19, { assignee: "bot:u/1" }), task("far", 30), task("none", null)];
    const rest = build(input({ tasks }), at(12, 7));
    expect(rest.before).toMatchObject({ name: "Overdue", dueWords: "1 task" });
    expect(rest.days.flatMap((d) => d.due.map((t) => t.id))).toEqual(["fri"]);
    const next = build(input({ tasks }), at(15, 13));
    expect(next.before).toMatchObject({ name: "Before Monday", dueWords: "2 tasks" });
    expect(next.days.map((d) => [d.name, d.due.map((t) => t.id)])).toEqual([["Monday", ["mon"]], ["Tuesday", []], ["Wednesday", []], ["Thursday", []], ["Friday", []]]);
    expect(next.when).toBe("Next week, Jan 19 to Jan 23");
    expect(next.days[0]?.due[0]?.open).toEqual({ app: "dev.mini.teamboard", view: "main", params: { task: "mon" } });
    expect(next.days[0]?.open).toEqual({ app: "dev.mini.schedule", view: "main", params: { day: date(19), at: at(15, 13) } });
  });
  it("offers to find time for those with none, the ones of these days first", () => {
    const tasks = [task("late", 9), task("a", 13), task("b", 14)], now = at(12, 7);
    const w = build(input({ tasks, blocks: [block("a", 13, 9, 60)], lengths: { b: 90 } }), now);
    expect(w.find?.label).toBe("Find time for 2 tasks");
    expect(w.find?.open.params).toEqual({ fit: JSON.stringify({ tasks: [{ id: "b", title: "Task b", minutes: 90 }, { id: "late", title: "Task late" }] }), at: now });
  });
  it("offers it only while Fit my tasks is on and Schedule says what is set aside, and for no more than it takes", () => {
    const tasks = Array.from({ length: 30 }, (_, i) => task(`t${i}`, 13));
    expect(build(input({ tasks, lengths: null }), at(12, 7)).find).toBeNull();
    expect(build({ ...input({ tasks }), blocks: null }, at(12, 7)).find).toBeNull();
    expect(build(input({ tasks }), at(12, 7)).find?.label).toBe("Find time for 20 tasks");
    expect(build(input({ tasks: [] }), at(12, 7)).find).toBeNull();
  });
});

describe("an app that cannot say", () => {
  it("leaves out only its own part, in a calm sentence", () => {
    const i = input({ events: [ev(13, "09:00", "11:00")], tasks: [task("a", 13)] });
    const noBoard = build({ ...i, board: { installed: true, error: "Not allowed." } }, at(12, 7));
    expect(noBoard.notes).toEqual(["Board could not be read, so its part is missing."]);
    expect(noBoard.days[1]?.words).toBe("2 hr of meetings, 8 hr free");
    const slow = build({ ...i, schedule: { installed: true, waiting: true } }, at(12, 7));
    expect(slow.notes).toEqual(["Schedule has not answered yet."]);
    expect(slow.days[1]).toMatchObject({ fill: null, words: "", dueWords: "1 task due", open: null, tight: null });
    expect(slow.find).toBeNull();
    expect(build({ ...i, schedule: { installed: true, hidden: true, out: i.schedule.out } }, at(12, 7)).notes).toEqual(["Schedule is not shown while you are presenting."]);
  });
  it("reads odd answers as nothing, never as an error", () => {
    for (const out of [null, "x", [], { events: "no" }, { events: [null, { start: 4 }, { start: "2026-01-13T10:00", end: "2026-01-13T09:00" }] }])
      expect(() => build({ schedule: { installed: true, out }, board: { installed: true, out }, blocks: out, picks: out, working: NONE }, at(12, 7))).not.toThrow();
    expect(build({ ...input(), schedule: { installed: true, out: { events: [], problem: "Mini is locked." } } }, at(12, 7)).notes).toEqual(["Schedule could not be read, so its part is missing. Mini is locked."]);
    expect(build({ ...input(), schedule: { installed: true, out: { events: [], truncated: true } } }, at(12, 7)).notes[0]).toContain("more events than could be read");
  });
});
