import { describe, expect, it } from "vitest";
import { isTime, morningOf, readReminded, reminder } from "../src/reminder";
import { rowOf } from "../src/rows";
import type { Thing } from "../src/thing";

const TODAY = "2026-12-24"; // a Thursday
let n = 0;
const thing = (t: Partial<Thing>): Thing => ({ v: 1, id: `t${++n}`, name: "Secret boots", photos: [], past: [], ...t });
const returnBy = (on: string) => thing({ returns: { on } }), endsOn = (on: string) => thing({ warranty: { on } }), backOn = (back: string) => thing({ loan: { to: "Ana", since: "2026-11-01", back } });
const NEVER = readReminded(null);
const say = (things: Thing[], today = TODAY, was = NEVER) => reminder(things.map((t) => rowOf(t, today)), was, today)?.text ?? null;

describe("what the morning reminder says", () => {
  it("something to return, within three days", () => {
    expect(say([returnBy("2026-12-24")])).toBe("Today is the last day to return something");
    expect(say([returnBy("2026-12-25")])).toBe("Something can be returned until tomorrow");
    expect(say([returnBy("2026-12-27")])).toBe("Something can be returned until Sunday");
    expect(say([returnBy("2026-12-28"), returnBy("2026-12-23")])).toBeNull();
    expect(say([returnBy("2026-12-27"), returnBy("2026-12-27")])).toBe("2 things can be returned until Sunday");
    expect(say([returnBy("2026-12-27"), returnBy("2026-12-24")])).toBe("2 things can be returned, the first only until today");
  });
  it("a warranty that ends within seven days", () => {
    expect(say([endsOn("2026-12-24")])).toBe("A warranty ends today");
    expect(say([endsOn("2026-12-29")])).toBe("A warranty ends on Tuesday");
    expect(say([endsOn("2026-12-31")])).toBe("A warranty ends in a week");
    expect(say([endsOn("2027-01-01")])).toBeNull();
    expect(say([endsOn("2026-12-29"), endsOn("2026-12-25")])).toBe("2 warranties end within a week");
  });
  it("something lent whose day is today, and no other day", () => {
    expect(say([backOn("2026-12-24")])).toBe("Something you lent is due back today");
    expect(say([backOn("2026-12-24"), backOn("2026-12-24")])).toBe("2 things you lent are due back today");
    expect(say([backOn("2026-12-23"), backOn("2026-12-25")])).toBeNull();
  });
  it("the team's things, for the workspace and its projects together, on the one day it is worth saying", () => {
    const team = (back: number, mine: number, wanted: number, broken = 0, look = 0, care = 0) => ({ back, mine, wanted, broken, look, care }), says = (...teams: ReturnType<typeof team>[]) => reminder([], NEVER, TODAY, teams)?.text ?? null;
    expect(says(team(1, 0, 0))).toBe("Something you borrowed is due back today");
    expect(says(team(1, 0, 0), team(1, 0, 0))).toBe("2 things you borrowed are due back today");
    expect(says(team(0, 1, 0))).toBe("Something you booked is yours from today");
    expect(says(team(0, 1, 2))).toBe("Something you booked is yours from today and 2 things you have are booked by someone else from tomorrow");
    expect([says(team(0, 0, 0, 1)), says(team(0, 0, 0, 2))]).toEqual(["Something you look after for the team does not work", "2 things you look after for the team do not work"]);
    expect([says(team(0, 0, 0, 0, 1)), says(team(0, 0, 0, 0, 3))]).toEqual(["Your team asks where something is", "Your team asks where 3 things are"]);
    expect([says(team(0, 0, 0, 0, 0, 1)), says(team(0, 0, 0, 0, 0, 2))]).toEqual(["Something you look after for the team needs regular care today", "2 things you look after for the team need regular care today"]);
    expect(says(team(0, 0, 0))).toBeNull();
  });
  it("all of it in one sentence, with no name of a thing or a person, and nothing of what is gone", () => {
    const all = [returnBy("2026-12-26"), endsOn("2026-12-25"), backOn(TODAY)];
    expect(say(all)).toBe("Something can be returned until Saturday, a warranty ends tomorrow and something you lent is due back today");
    expect(say(all)).not.toMatch(/Secret|Ana/);
    expect(say(all.map((t) => ({ ...t, gone: "2026-12-20" })))).toBeNull();
    expect(say([])).toBeNull();
  });
  it("counts days by the calendar over the end of a year and of a February", () => {
    expect(say([returnBy("2027-01-02")], "2026-12-30")).toBe("Something can be returned until Saturday");
    expect(say([endsOn("2028-03-01")], "2028-02-27")).toBe("A warranty ends on Wednesday");
  });
});

describe("what was said before", () => {
  it("is not said twice in a day, and a warranty once in all unless its day changes", () => {
    const boots = endsOn("2026-12-29"), rows = (t: Thing, day: string) => [rowOf(t, day)];
    const first = reminder(rows(boots, TODAY), NEVER, TODAY);
    expect(first?.told).toEqual({ v: 1, on: TODAY, warranties: { [boots.id]: "2026-12-29" } });
    const told = readReminded(JSON.parse(JSON.stringify(first?.told)));
    expect(reminder(rows(boots, TODAY), told, TODAY)).toBeNull();
    expect(reminder(rows(boots, "2026-12-25"), told, "2026-12-25")).toBeNull();
    expect(reminder(rows({ ...boots, warranty: { on: "2026-12-30" } }, "2026-12-25"), told, "2026-12-25")?.text).toBe("A warranty ends on Wednesday");
    const other = reminder([rowOf(boots, "2026-12-25"), rowOf(returnBy("2026-12-25"), "2026-12-25")], told, "2026-12-25");
    expect(other).toMatchObject({ text: "Today is the last day to return something", told: { warranties: { [boots.id]: "2026-12-29" } } });
  });
  it("is nothing when the stored value is junk", () => {
    for (const v of [undefined, 5, [], { on: "soon", warranties: { a: "x", b: 5 } }, { warranties: "abc" }]) expect(readReminded(v)).toEqual(NEVER);
  });
});

it("reads the settings with care", () => {
  expect(morningOf(undefined)).toEqual({ on: false, at: "09:00" });
  expect(morningOf({ remind: true, remindAt: "25:00" })).toEqual({ on: true, at: "09:00" });
  expect(morningOf({ remind: "yes", remindAt: "07:30" })).toEqual({ on: false, at: "07:30" });
  expect(["00:00", "23:59", "9:00", "24:00", "09:60"].map(isTime)).toEqual([true, true, false, false, false]);
});
