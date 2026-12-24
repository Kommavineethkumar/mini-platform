import { describe, expect, it } from "vitest";
import type { Column, Task } from "../src/core";
import { dayBeside, dayWords, eventWords, fullWords, headWords, isWeekend, knownLengths, layWeek, moveDays, openMinutes, planWords, rangeWords, readWeekend, spreadOver, spreadTasks, spreadWords, takenMinutes, weekName } from "../src/week";

const T = "2026-12-24"; // a Thursday
const MON = "2026-12-21";
const columns = [{ id: "todo", name: "To do" }, { id: "doing", name: "Doing" }, { id: "done", name: "Done" }] as Column[];
const task = (id: string, due: string | null, o: Partial<Task> = {}): Task => ({ id, title: id, order: 0, column: "todo", due, createdAt: 1, updatedAt: 1, labels: [], ...o } as Task);
const lay = (tasks: Task[], o: Partial<Parameters<typeof layWeek>[0]> = {}) => layWeek({ tasks, columns, doneColumn: "done", today: T, monday: MON, weekend: false, dueOf: (t) => t.due, ...o });
const ids = (l: Task[] = []) => l.map((t) => t.id);

describe("where a task stands", () => {
  const tasks = [task("old", "2026-12-01"), task("tue", "2026-12-22"), task("tueDone", "2026-12-22", { column: "done" }), task("now2", T, { column: "doing" }), task("now", T), task("nowDone", T, { column: "done" }),
    task("fri", "2026-12-25"), task("next", "2026-12-29"), task("none", null), task("noneDone", null, { column: "done" }), task("odd", "someday"), task("gone", T, { column: "removed" })];
  it("this week: days ahead as columns, days over folded, open tasks past their date slipped", () => {
    const w = lay(tasks);
    expect([w.now, w.days.map((d) => d.day), w.over.map((d) => d.day)]).toEqual(["this", [T, "2026-12-25"], [MON, "2026-12-22", "2026-12-23"]]);
    expect([ids(w.slipped), ids(w.later), ids(w.none), ids(w.before)]).toEqual([["old", "tue"], ["next"], ["none", "odd"], []]);
    expect([ids(w.days[0]?.open), ids(w.days[0]?.done)]).toEqual([["now", "now2"], ["nowDone"]]);
    expect(ids(w.over[1]?.done)).toEqual(["tueDone"]);
  });
  it("another week: an earlier one shows what was due on its days, a later one what comes before it", () => {
    const last = lay(tasks, { monday: "2026-11-30" });
    expect([last.now, last.over, ids(last.days[1]?.open), ids(last.slipped)]).toEqual(["earlier", [], ["old"], ["tue"]]);
    const next = lay(tasks, { monday: "2026-12-28" });
    expect([next.now, ids(next.before), ids(next.later), ids(next.days[1]?.open), ids(next.slipped)]).toEqual(["ahead", ["now", "now2", "fri"], [], ["next"], ["old", "tue"]]);
  });
  it("the weekend shows when it holds something, when it is today, or when it is asked for", () => {
    expect(lay([]).days).toHaveLength(2);
    expect(lay([], { weekend: true }).days).toHaveLength(4);
    expect(lay([task("sat", "2026-12-26")]).days.map((d) => d.day)).toEqual([T, "2026-12-25", "2026-12-26"]);
    expect(lay([], { today: "2026-12-27" }).days.map((d) => [d.day, d.today])).toEqual([["2026-12-27", true]]);
    expect([isWeekend("2026-12-25"), isWeekend("2026-12-26"), isWeekend("2026-12-27"), isWeekend("2026-12-28")]).toEqual([false, true, true, false]);
  });
  it("goes by the date on screen", () => {
    expect(ids(lay([task("a", null)], { dueOf: () => "2026-12-25" }).days[1]?.open)).toEqual(["a"]);
  });
});

describe("words", () => {
  it("names a week, its days and a day", () => {
    expect([weekName(MON, T), weekName("2026-12-28", T), weekName("2026-12-14", T), weekName("2026-11-30", T), weekName("2027-01-04", T)]).toEqual(["This week", "Next week", "Last week", "Week of Nov 30", "Week of Jan 4, 2027"]);
    expect([rangeWords(MON, "2026-12-25"), rangeWords("2026-12-28", "2027-01-01")]).toEqual(["Dec 21 to 25", "Dec 28 to Jan 1"]);
    expect([dayWords(T, T), dayWords("2026-12-25", T), dayWords("2026-12-28", T), dayWords("2027-01-04", T), dayWords("2026-12-23", T)]).toEqual(["today", "tomorrow", "Monday", "Monday, Jan 4", "Wednesday, Dec 23"]);
  });
  it("says how many tasks a day has, and how long they take as far as that is known", () => {
    const kept = { v: 1 as const, days: { "2026-12-23": { picks: [{ id: "a", minutes: 60 }, { id: "b", minutes: 15 }] }, [T]: { picks: [{ id: "a", minutes: 90 }] } } };
    const known = knownLengths(kept), a = task("a", T), b = task("b", T), c = task("c", T);
    expect([...known]).toEqual([["a", 90], ["b", 15]]);
    expect(knownLengths(null).size).toBe(0);
    expect([headWords({ open: [a, b], done: [] }, known), headWords({ open: [a, c], done: [b] }, known), headWords({ open: [c], done: [] }, known), headWords({ open: [], done: [a, b] }, known), headWords({ open: [], done: [] }, known)])
      .toEqual(["2 tasks · 1 hr 45 min", "2 tasks · at least 1 hr 30 min · 1 done", "1 task", "2 done", ""]);
  });
  it("says what a spread would do and did", () => {
    expect(planWords(["2026-12-28", T, "2026-12-28"], T)).toBe("3 tasks would move: 1 today, 2 on Monday.");
    expect(planWords([], T)).toBe("No task would move.");
    expect([spreadWords(3, 0), spreadWords(1, 2), spreadWords(2, 1), spreadWords(0, 3)]).toEqual(["3 tasks have a new day now.", "1 task has a new day now. 2 were left as they were.", "2 tasks have a new day now. 1 was left as it was.", "Nothing was moved."]);
  });
});

describe("how full a day is", () => {
  it("counts each working minute once and leaves the evening out", () => {
    expect(takenMinutes([{ from: 600, to: 660 }, { from: 630, to: 720 }, { from: 60, to: 510 }, { from: 1050, to: 1200 }])).toBe(30 + 120 + 30);
    expect([openMinutes(T, T, 870, []), openMinutes(T, T, 870, [{ from: 900, to: 960 }]), openMinutes("2026-12-25", T, 870, [{ from: 480, to: 540 }]), openMinutes("2026-12-23", T, 0, []), openMinutes(T, T, 1200, [])]).toEqual([210, 150, 540, 0, 0]);
    expect([eventWords(0), eventWords(92), eventWords(600)]).toEqual(["", "Events take 1 hr 30 min", "Events fill the working day"]);
  });
  const many = (day: string, n: number) => Array.from({ length: n }, (_, i) => task(`${day}-${i}`, day));
  it("points at one day that is clearly fuller than the others, and at none otherwise", () => {
    const say = (counts: number[]) => [...fullWords(lay(counts.flatMap((n, i) => many(`2026-12-${28 + i}`, n)), { monday: "2026-12-28" }).days, new Map(), () => null)];
    expect(say([5, 1, 2, 0])).toEqual([["2026-12-28", "Fuller than the other days"]]);
    expect([say([2, 0, 0, 0]), say([4, 3, 4, 3]), say([5, 4, 4, 4]), say([0, 0, 0, 0])]).toEqual([[], [], [], []]);
  });
  it("says when the tasks take longer than the time that is left", () => {
    const days = lay([task("a", T), task("b", "2026-12-25")]).days, known = new Map([["a", 120], ["b", 120]]);
    expect([...fullWords(days, known, (d) => (d === T ? 63 : 600))]).toEqual([[T, "More than the 1 hr left"]]);
    expect([...fullWords(days, known, (d) => (d === T ? 0 : 600))]).toEqual([[T, "No time left for these"]]);
    expect(fullWords(days, known, () => null).size).toBe(0);
  });
});

describe("moving by a day", () => {
  it("goes to the next day shown, over a hidden weekend, and never to a day that is over", () => {
    const w = lay([]);
    expect([dayBeside(T, 1, w, T), dayBeside("2026-12-25", 1, w, T), dayBeside("2026-12-25", -1, w, T), dayBeside(T, -1, w, T)]).toEqual(["2026-12-25", "2026-12-28", T, null]);
    expect(dayBeside("2026-12-25", 1, lay([], { weekend: true }), T)).toBe("2026-12-26");
    expect([dayBeside("2026-12-01", 1, w, T), dayBeside("2026-12-01", -1, w, T)]).toEqual([T, null]);
    expect([dayBeside(null, -1, w, T), dayBeside(null, 1, w, T), dayBeside("2027-02-01", -1, w, T)]).toEqual(["2026-12-25", null, "2026-12-25"]);
    const next = lay([], { monday: "2026-12-28" });
    expect([dayBeside("2026-12-28", -1, next, T), dayBeside(null, -1, next, T)]).toEqual(["2026-12-25", "2027-01-01"]);
    expect([dayBeside(null, -1, lay([], { monday: "2026-12-14" }), T), dayBeside("2026-12-01", 1, lay([], { today: "2026-12-26" }), "2026-12-26")]).toEqual([null, "2026-12-26"]);
  });
  it("names the days in words", () => {
    expect(moveDays(lay([]), T).map((d) => `${d.label}, ${d.sub}`)).toEqual(["Today, Thu, Dec 24", "Tomorrow, Fri, Dec 25", "Next week, Mon, Dec 28"]);
    expect(moveDays(lay([], { monday: "2026-12-28" }), T).map((d) => d.label)).toEqual(["Today", "Tomorrow", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday"]);
    expect(moveDays(lay([], { today: MON }), MON).map((d) => d.label)).toEqual(["Today", "Tomorrow", "Wednesday", "Thursday", "Friday", "Next week"]);
  });
});

describe("spreading what slipped", () => {
  it("goes over what is left of the week, or the next one", () => {
    expect(spreadOver(MON, T, 870)).toEqual({ monday: MON, days: [T, "2026-12-25"], label: "Spread over this week" });
    expect(spreadOver(MON, T, 1100)).toMatchObject({ monday: "2026-12-28", label: "Spread over next week" }); // the evening before the last day
    expect(spreadOver("2026-12-14", "2026-12-26", 600)).toMatchObject({ monday: "2026-12-28", label: "Spread over next week" });
    expect(spreadOver("2027-01-04", T, 600)).toMatchObject({ days: ["2027-01-04", "2027-01-05", "2027-01-06", "2027-01-07", "2027-01-08"], label: "Spread over these days" });
  });
  const five = ["a", "b", "c", "d", "e"].map((id) => task(id, "2026-12-01"));
  it("fills the soonest and lightest days first, by the time each one has", () => {
    expect([...spreadTasks(five, [{ day: "1", open: 600, taken: 0 }, { day: "2", open: 600, taken: 0 }, { day: "3", open: 600, taken: 60 }], new Map()).values()]).toEqual(["1", "2", "1", "2", "1"]);
    expect([...spreadTasks(five, [{ day: "1", open: 200, taken: 0 }, { day: "2", open: 600, taken: 0 }], new Map()).values()]).toEqual(["1", "2", "2", "2", "1"]);
    expect([...spreadTasks(five.slice(0, 3), [{ day: "1", open: 600, taken: 0 }, { day: "2", open: 600, taken: 0 }], new Map([["a", 120]])).values()]).toEqual(["1", "2", "2"]);
  });
  it("leaves a day with no time left out, unless none has any", () => {
    expect([...spreadTasks(five.slice(0, 2), [{ day: "1", open: 5, taken: 0 }, { day: "2", open: 300, taken: 0 }], new Map()).values()]).toEqual(["2", "2"]);
    expect([...spreadTasks(five.slice(0, 2), [{ day: "1", open: 0, taken: 0 }, { day: "2", open: 0, taken: 0 }], new Map()).values()]).toEqual(["1", "2"]);
    expect(spreadTasks(five, [], new Map()).size).toBe(0);
  });
});

it("remembers only a plain yes for the weekend", () => {
  expect([readWeekend({ weekend: true }), readWeekend({ weekend: "yes" }), readWeekend(null), readWeekend(1)]).toEqual([true, false, false, false]);
});
