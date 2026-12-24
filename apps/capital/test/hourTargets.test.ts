import { describe, expect, it } from "vitest";
import type { Row } from "../src/core";
import { differenceWords, furthest, readTargets, suggestion, type Targets, targetsOn, totalOf, usualHours, weekNow, wentWords } from "../src/hourTargets";

const today = "2026-12-23"; // a Wednesday; the week is Monday 21 to Sunday 27
const now = (h: number, m = 0, day = today) => new Date(`${day}T${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}:00`);
let n = 0;
const hour = (date: string, startTime: string, category: string, status = "completed", extra: Partial<Row> = {}): Row => ({ id: `h${++n}`, date, startTime, intention: `Hour ${n}`, category, workMode: "human", status, ...extra });
const week = (targets: Targets, hours: Row[], at = now(10), day = today) => weekNow(targets, hours, day, at, 1);
const words = (targets: Targets, hours: Row[], at = now(10), day = today) => { const w = week(targets, hours, at, day); return w.rows.map(r => `${r.category}: ${wentWords(r)}. ${differenceWords(r, w)}`); };

describe("what is kept", () => {
  it("is off unless its own switch is on", () => {
    expect([targetsOn(null), targetsOn({ labsHourTargets: "true" }), targetsOn({ labsHourTargets: true })]).toEqual([false, false, true]);
  });
  it("keeps whole hours for categories Capital has, and drops the rest", () => {
    expect(readTargets({ targets: { Learning: 3.6, "Artifact Creation": 0, Gardening: 5, "Work & Domain Depth": 900, "Reflection & Optimization": "2" } })).toEqual({ Learning: 4, "Work & Domain Depth": 60 });
    expect([readTargets(null), readTargets("x"), readTargets({ targets: [1] })]).toEqual([{}, {}, {}]);
    expect(totalOf({ Learning: 4, "Artifact Creation": 6 })).toBe(10);
  });
});

describe("the week", () => {
  it("runs from Monday, or from Sunday where that is usual", () => {
    const sunday = [hour("2026-12-20", "09:00", "Learning")];
    expect([1, 7].map(first => { const w = weekNow({ Learning: 2 }, sunday, today, now(10), first); return [w.days[0], w.rows[0]?.went]; })).toEqual([["2026-12-21", 0], ["2026-12-20", 1]]);
  });
  it("is filled in from the last weeks that had hours, never from this one", () => {
    const hours = [hour("2026-12-15", "09:00", "Learning"), hour("2026-12-16", "09:00", "Learning"), hour("2026-12-16", "10:00", "Artifact Creation"), hour("2026-12-08", "09:00", "Learning"), hour("2026-12-08", "10:00", "Learning"), hour("2026-12-09", "10:00", "Learning"), hour("2026-12-22", "09:00", "Reflection & Optimization"), hour("2026-10-01", "09:00", "Work & Domain Depth"), hour("2026-12-16", "11:00", "Learning", "planned")];
    expect(usualHours(hours, today, 1)).toEqual({ Learning: 3, "Artifact Creation": 1 });
    expect(usualHours([], today, 1)).toEqual({});
  });
  it("counts closed hours of this week, planned ones still to come, and leaves alone what nobody asked to follow", () => {
    const hours = [
      hour("2026-12-21", "09:00", "Learning"), hour("2026-12-20", "09:00", "Learning"), hour("2026-12-24", "09:00", "Learning", "planned"), hour(today, "08:00", "Learning", "planned"), hour(today, "09:30", "Learning", "planned"),
      hour("2026-12-22", "09:00", "Artifact Creation"), hour("2026-12-22", "10:00", "Old name"), hour("2026-12-22", "11:00", "Another"), hour("2026-12-22", "12:00", "constructor"),
    ];
    const w = week({ Learning: 5 }, hours);
    // 8 to 9 AM went by and is still open; 9:30 to 10:30 is running.
    expect(w.rows).toEqual([{ category: "Learning", went: 1, planned: 2, wanted: 5, need: 2 }]);
    expect(w.rest).toEqual([{ name: "Artifact Creation", hours: 1 }, { name: "Something else", hours: 3 }]);
  });
});

describe("the difference in words", () => {
  const L = "Learning", want = (h: number): Targets => ({ [L]: h });
  const went = (k: number) => Array.from({ length: k }, (_, i) => hour("2026-12-21", `${String(8 + i).padStart(2, "0")}:00`, L));
  it("says what would get there, and when there is room for it", () => {
    expect(words(want(4), went(3))).toEqual(["Learning: 3 of 4 hours. One more by Friday gets there."]);
    expect(words(want(4), went(2))).toEqual(["Learning: 2 of 4 hours. 2 more by Friday get there."]);
    expect(words(want(4), went(3), now(17, 30), "2026-12-23")).toEqual(["Learning: 3 of 4 hours. One more tomorrow or on Friday gets there."]);
    expect(words(want(4), went(3), now(10), "2026-12-24")).toEqual(["Learning: 3 of 4 hours. One more today or tomorrow gets there."]);
    expect(words(want(4), went(3), now(10), "2026-12-25")).toEqual(["Learning: 3 of 4 hours. One more today gets there."]);
    // The working days are over: the weekend is named only then.
    expect(words(want(4), went(3), now(18), "2026-12-25")).toEqual(["Learning: 3 of 4 hours. One more tomorrow or on Sunday gets there."]);
  });
  it("counts what is planned, and says it plainly when it is there or past it", () => {
    const planned = [hour("2026-12-24", "09:00", L, "planned")];
    expect(words(want(4), [...went(3), ...planned])).toEqual(["Learning: 3 of 4 hours. The one already planned gets there."]);
    expect(words(want(6), [...went(3), ...planned])).toEqual(["Learning: 3 of 6 hours. With the 1 planned, 2 more by Friday get there."]);
    expect(words(want(3), went(3))).toEqual(["Learning: 3 of 3 hours. That is what you wanted."]);
    expect(words(want(1), went(3))).toEqual(["Learning: 3 of 1 hour. 2 more than you wanted."]);
  });
  it("is calm at both ends of the week", () => {
    expect(words(want(4), [], now(9), "2026-12-21")).toEqual(["Learning: 0 of 4 hours. The week has just begun."]);
    expect(words(want(20), went(1), now(15), "2026-12-25")).toEqual(["Learning: 1 of 20 hours. There is room for 3 more this week."]);
    expect(words(want(4), went(1), now(19), "2026-12-27")).toEqual(["Learning: 1 of 4 hours. No free hour is left this week."]);
    for (const line of [...words(want(4), []), ...words(want(9), went(2))]) expect(line).not.toMatch(/behind|only|should|must|missed|!/i);
  });
});

describe("the person's own working hours", () => {
  it("say which days still have room", () => {
    const part = [{ from: 9 * 60, to: 13 * 60 }], known = new Map([["2026-12-23", { parts: [] }], ["2026-12-26", { parts: part }]]) as unknown as Parameters<typeof weekNow>[5];
    const w = weekNow({ Learning: 1 }, [], "2026-12-25", now(18, 0, "2026-12-25"), 1, known);
    expect(w.free.map(d => [d.day, d.hours])).toEqual([["2026-12-26", 4], ["2026-12-27", 10]]);
    expect(weekNow({ Learning: 1 }, [], today, now(9), 1, known).free[0]?.day).toBe("2026-12-24");
  });
});

describe("what planning offers first", () => {
  const targets: Targets = { Learning: 4, "Artifact Creation": 4, "Reflection & Optimization": 1 };
  it("is the category furthest from what was wanted, counting what is planned", () => {
    expect(furthest(week(targets, [hour("2026-12-21", "09:00", "Learning")]))?.category).toBe("Artifact Creation");
    expect(furthest(week({ Learning: 1 }, [hour("2026-12-24", "09:00", "Learning", "planned")]))).toBeNull();
    expect(furthest(week({}, []))).toBeNull();
    // As many hours away: the one with less of its share so far.
    expect(furthest(week({ Learning: 8, "Artifact Creation": 2 }, [21, 22].flatMap(d => ["09:00", "10:00", "11:00"].map(t => hour(`2026-12-${d}`, t, "Learning")))))?.category).toBe("Artifact Creation");
  });
  it("names an open backlog item of that category, else what was done for it before, else the category", () => {
    const backlog = [{ id: "b", title: "Read the contract", category: "Learning", status: "open", createdAt: "2026-12-02" }, { id: "c", title: "Post", category: "Artifact Creation", status: "open" }] as Row[];
    const only: Targets = { Learning: 4 }, before = hour("2026-12-14", "09:00", "Learning", "completed", { intention: "French" });
    expect(suggestion(week(only, []), [], backlog)).toMatchObject({ key: "backlog:b", title: "Read the contract", category: "Learning", note: "Learning, 0 of 4 hours this week" });
    const taken = hour(today, "14:00", "Learning", "planned", { intention: "Read the contract" });
    expect(suggestion(week(only, [before, taken]), [before, taken], backlog)).toMatchObject({ title: "French", note: "Learning, 0 of 4 hours this week, 1 planned" });
    expect(suggestion(week(only, []), [], [])).toMatchObject({ title: "An hour for Learning", unnamed: true });
    expect(suggestion(week({}, []), [], backlog)).toBeNull();
  });
});
