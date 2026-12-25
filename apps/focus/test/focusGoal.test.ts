import { homeOf } from "@mini/types/region";
import { describe, expect, it } from "vitest";
import { KEPT_BLOCKS, spentOf, type Spent } from "../src/spentTime";
import { averageOf, averageSaid, blockLength, goalFrom, goalSaid, goalWeek, isFor, MONDAY_TO_FRIDAY, overSaid, paceSaid, parseGoal, pickable, startHours, weekToAsk, workDaysOf, type Goal } from "../src/focusGoal";

// Weeks begin on Monday where these are read, whatever this computer says.
Object.assign(globalThis, { miniHome: homeOf({ country: "GB" }) });

// Wednesday 3 June 2026, 12:00. That week began on Monday 1 June.
const at = (d: number, h = 9, month = 5) => new Date(2026, month, d, h).getTime(), NOW = at(3, 12);
const s = (title: string, minutes: number, when: number, more: Partial<Spent> = {}): Spent => ({ title, minutes, at: when, planned: 50, ...more });
const say = (m: number) => { const h = Math.floor(m / 60); return [h ? `${h} h` : "", m % 60 || !h ? `${m % 60} min` : ""].filter(Boolean).join(" "); };
const dayName = (t: number) => new Date(t).toLocaleDateString("en", { weekday: "long" });
const goal = (hours: number, things: Goal["things"] = []): Goal => ({ minutes: hours * 60, things });
const line = (spent: Spent[], g: Goal, now = NOW, work = MONDAY_TO_FRIDAY) => { const { done, pace } = goalSaid(goalWeek(spent, g, work, now), g, blockLength(spent, 25), say, dayName); return [done, pace].filter(Boolean).join(". "); };

describe("how the week is going", () => {
  it("says what is done and what it takes over the working days left, in the person's usual length", () => {
    expect(line([s("a", 50, at(1)), s("a", 50, at(1, 11)), s("b", 50, at(2)), s("b", 50, at(2, 11)), s("c", 50, at(3))], goal(8))).toBe("4 h 10 min of 8 h this week. Two 50 minute blocks a day gets there");
  });
  it("starts plainly in an empty first week", () => {
    expect(line([], goal(5), at(1, 8))).toBe("Your goal is 5 h this week. Three 25 minute blocks a day gets there");
  });
  it("counts a week half over by what is left of it, and a changed goal at once", () => {
    const spent = [s("a", 50, at(1))];
    expect(line(spent, goal(5), at(4, 9))).toBe("50 min of 5 h this week. Three 50 minute blocks a day gets there");
    expect(line(spent, goal(2), at(4, 9))).toBe("50 min of 2 h this week. One 50 minute block a day gets there");
  });
  it("goes by the minutes focused, not by the time a paused block took", () => {
    const spent = spentOf({ digests: [{ title: "a", focusedMin: 30, plannedMin: 50, startedAt: new Date(at(2, 9)).toISOString(), completedAt: new Date(at(2, 13)).toISOString() }] });
    expect(goalWeek(spent ?? [], goal(8), MONDAY_TO_FRIDAY, NOW).done).toBe(30);
  });
  it("says a reached goal once, plainly", () => {
    expect(line([s("a", 300, at(1))], goal(5))).toBe("Goal reached: 5 h this week");
    expect(line([s("a", 320, at(1))], goal(5))).toBe("Goal reached: 5 h 20 min this week, 20 min over");
  });
  it("never scolds: out of reach or out of days, it says only what is done, and nothing about the week before", () => {
    expect(line([s("a", 50, at(1))], goal(30), at(5, 9))).toBe("50 min of 30 h this week");
    expect(line([s("a", 50, at(1))], goal(8), at(6, 9))).toBe("50 min of 8 h this week");
    expect(line([s("a", 50, at(1))], goal(8), at(8, 9))).toBe("Your goal is 8 h this week. Two 50 minute blocks a day gets there");
  });
  it("words the pace for one block, one day and more days than blocks", () => {
    const left = (days: number, today = false, first = at(5, 0)) => ({ days, today, first });
    expect(paceSaid(20, left(3), 50, dayName)).toBe("One more 50 minute block gets there");
    expect(paceSaid(90, left(1, true), 50, dayName)).toBe("Two 50 minute blocks today get there");
    expect(paceSaid(90, left(1), 50, dayName)).toBe("Two 50 minute blocks on Friday get there");
    expect(paceSaid(90, left(4), 50, dayName)).toBe("Two more 50 minute blocks get there");
    expect(paceSaid(200, left(4), 50, dayName)).toBe("One 50 minute block a day gets there");
    expect(paceSaid(0, left(4), 50, dayName)).toBe("");
    // A day with no room for it, or too much for one, is not a pace.
    expect(paceSaid(90, { ...left(1, true), room: 80 }, 50, dayName)).toBe("");
    expect(paceSaid(1000, left(4), 50, dayName)).toBe("");
  });
  it("lays the week out by day, over a clock change too", () => {
    const w = goalWeek([s("a", 50, at(1)), s("a", 10, at(1, 23)), s("a", 40, at(6))], goal(5), MONDAY_TO_FRIDAY, NOW);
    expect(w.days.map((d) => [d.minutes, d.works, d.when])).toEqual([[60, true, "past"], [0, true, "past"], [0, true, "today"], [0, true, "ahead"], [0, true, "ahead"], [40, false, "ahead"], [0, false, "ahead"]]);
    expect(w.pace).toBe(60);
    for (let d = 0; d < 370; d++) {
      const days = goalWeek([], goal(5), MONDAY_TO_FRIDAY, new Date(2026, 0, d, 15).getTime()).days;
      expect(days.map((x) => new Date(x.at).getDay())).toEqual([1, 2, 3, 4, 5, 6, 0]);
      expect(days.filter((x) => x.when === "today")).toHaveLength(1);
    }
  });
});

describe("the days the person works", () => {
  const day = (d: string, off: boolean, end = "17:00") => ({ day: d, off, hours: off ? [] : [{ start: `${d}T09:00`, end: `${d}T12:00` }, { start: `${d}T13:00`, end: `${d}T${end}` }] });
  it("asks Schedule about Monday to Sunday", () => { expect(weekToAsk(NOW)).toEqual({ from: "2026-06-01", to: "2026-06-07" }); });
  it("goes by the hours the person set, and today is over when they are", () => {
    const work = workDaysOf({ own: true, words: "", days: [day("2026-06-03", false), day("2026-06-04", true), day("2026-06-05", true), day("2026-06-06", false)] });
    const left = (now: number) => goalWeek([], goal(5), work, now).left.days;
    expect([left(at(3, 12)), left(at(3, 17)), left(at(3, 18))]).toEqual([2, 1, 1]);
  });
  it("does not end the day for a person who set no hours, and takes no nonsense", () => {
    expect(goalWeek([], goal(5), workDaysOf({ own: false, days: [day("2026-06-03", false)] }), at(3, 22)).left.days).toBe(3);
    for (const v of [null, [], {}, { days: "x" }, { days: [null, { day: "x", off: false }, { day: "2026-06-03" }] }]) expect(workDaysOf(v).size).toBe(0);
  });
});

describe("the three things", () => {
  const spent = [s("Spec", 50, at(1), { taskId: "t1", category: "Writing" }), s("spec ", 25, at(2)), s("Email", 25, at(2)), s("Notes", 30, at(3), { category: "writing" })];
  const thing = (key: string, title: string) => ({ key, title, minutes: 120 });
  it("count by task, title and category", () => {
    expect(goalWeek(spent, goal(8, [thing("task:t1", "Spec"), thing("title:email", "Email"), thing("category:writing", "Writing")]), MONDAY_TO_FRIDAY, NOW).things.map((t) => t.done)).toEqual([75, 25, 80]);
    expect(isFor(s("Spec", 5, NOW, { taskId: "t2" }), thing("task:t1", "Spec"))).toBe(false);
  });
  it("are picked from what was done lately, without what is chosen", () => {
    expect(pickable(spent, [])).toEqual([{ key: "task:t1", title: "Spec" }, { key: "title:notes", title: "Notes" }, { key: "title:email", title: "Email" }, { key: "category:writing", title: "Writing" }]);
    expect(pickable(spent, [{ key: "task:t1" }]).map((p) => p.key)).not.toContain("task:t1");
  });
});

describe("setting a goal", () => {
  it("starts from the person's own full weeks", () => {
    const spent = [s("a", 30, at(3)), s("a", 300, at(26, 9, 4)), s("a", 380, at(19, 9, 4))];
    const average = averageOf(spent, NOW);
    expect(average).toEqual({ minutes: 340, weeks: 2 });
    expect(averageSaid(average, say)).toBe("You averaged 5 h 40 min a week over the last 2 weeks.");
    expect(startHours(average, MONDAY_TO_FRIDAY, NOW)).toBe(5.5);
    expect(averageSaid(averageOf([s("a", 60, at(29, 9, 4))], NOW), say)).toBe("Last week it was 1 h.");
  });
  it("starts gently without one", () => {
    expect(averageOf([s("a", 30, at(3))], NOW)).toBeNull();
    expect(startHours(null, MONDAY_TO_FRIDAY, NOW)).toBe(5);
  });
  it("leaves out a week that may have lost its oldest blocks", () => {
    const spent = [...Array.from({ length: KEPT_BLOCKS - 1 }, () => s("a", 10, at(28, 9, 4))), s("a", 10, at(20, 9, 4))];
    expect(averageOf(spent, NOW)?.weeks).toBe(1);
  });
  it("says which field is wrong", () => {
    const t = (hours: number | null) => ({ key: "title:a", title: "a", hours });
    expect(goalFrom({ hours: null, things: [] })).toEqual({ field: "hours", problem: "Enter 1 to 60 hours." });
    expect(goalFrom({ hours: 61, things: [] })).toMatchObject({ field: "hours" });
    expect(goalFrom({ hours: 8, things: [t(0)] })).toMatchObject({ field: "title:a" });
    expect(goalFrom({ hours: 7.5, things: [t(0.5)] })).toEqual({ goal: { minutes: 450, things: [{ key: "title:a", title: "a", minutes: 30 }] } });
    expect(overSaid({ hours: 2, things: [t(1.5), t(1)] }, say)).toBe("These add up to 2 h 30 min, more than the week has.");
    expect(overSaid({ hours: 3, things: [t(1.5)] }, say)).toBe("");
  });
  it("reads back only a goal", () => {
    const g = goal(8, [{ key: "task:t1", title: "Spec", minutes: 60 }]);
    expect(parseGoal(structuredClone(g))).toEqual(g);
    for (const v of [null, 5, {}, { minutes: "8" }, { minutes: 5 }, { minutes: Number.NaN }]) expect(parseGoal(v)).toBeNull();
    expect(parseGoal({ minutes: 480, things: [{ key: "task:", title: "x", minutes: 60 }, { key: "title:a", title: "a", minutes: 60 }, { key: "title:a", title: "a", minutes: 60 }] })?.things).toHaveLength(1);
  });
});
