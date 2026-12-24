import { describe, expect, it } from "vitest";
import { addDays, coming, dayWords, isRealDay, nextTalk, readDay, whenWords } from "../src/core/days";
import type { Contact } from "../src/types";

const person = (id: string, more: Partial<Contact>): Contact => ({ id, name: id, emails: [], phones: [], links: [], addresses: [], tags: [], dates: [], createdAt: 0, updatedAt: 0, ...more });
const born = (month: number, day: number, year?: number) => ({ birthday: { month, day, ...(year ? { year } : {}) } });

describe("days of the calendar", () => {
  it("knows which are real", () => {
    expect(isRealDay({ month: 2, day: 29 })).toBe(true);
    expect(isRealDay({ month: 2, day: 29, year: 1990 })).toBe(false);
    expect(isRealDay({ month: 2, day: 29, year: 2000 })).toBe(true);
    expect([{ month: 4, day: 31 }, { month: 13, day: 1 }, { month: 0, day: 1 }, { month: 5, day: 0 }, { month: 5, day: 1.5 }, { month: 5, day: 4, year: 90 }].some(isRealDay)).toBe(false);
    expect(readDay("2026-02-29")).toBeNull();
    expect(readDay("2026-2-9")).toBeNull();
  });
  it("counts over the ends of months and years", () => {
    expect(addDays("2026-12-24", 14)).toBe("2027-01-07");
    expect(addDays("2028-02-28", 1)).toBe("2028-02-29");
    expect(addDays("2026-03-01", -1)).toBe("2026-02-28");
  });
});

describe("coming", () => {
  const of = (people: Contact[], today = "2026-12-24", within = 30) => coming(people, today, within).map((c) => [c.id, c.day, c.inDays, c.label]);
  it("finds birthdays, over the new year too, with an age only when the year is known", () => {
    expect(of([person("Asha", born(12, 24, 1986)), person("Tom", born(1, 3)), person("Far", born(3, 1))])).toEqual([["Asha", "2026-12-24", 0, "Turns 40"], ["Tom", "2027-01-03", 10, "Birthday"]]);
  });
  it("says no age for a year that cannot be one", () => {
    expect(of([person("a", born(12, 25, 1890)), person("b", born(12, 25, 2030)), person("c", born(12, 25, 2026)), person("d", born(12, 25, 1906))]).map((r) => r[3])).toEqual(["Birthday", "Birthday", "Birthday", "Turns 120"]);
  });
  it("keeps 29 February on the 28th in a year without one", () => {
    expect(of([person("Leap", born(2, 29, 2000))], "2027-02-20", 10)).toEqual([["Leap", "2027-02-28", 8, "Turns 27"]]);
    expect(of([person("Leap", born(2, 29))], "2028-02-28", 10)).toEqual([["Leap", "2028-02-29", 1, "Birthday"]]);
  });
  it("lists named days under their own words, from the year they start", () => {
    const dates = [{ label: "Wedding day", month: 12, day: 30, year: 2015 }, { label: "Moves house", month: 12, day: 30, year: 2028 }];
    expect(of([person("Asha", { dates })])).toEqual([["Asha", "2026-12-30", 6, "Wedding day"]]);
  });
  it("always lists a talk that is overdue, the oldest first, then by day and name", () => {
    const talk = (by: string) => ({ keepUp: { by } });
    expect(of([person("Zed", born(12, 24)), person("Bea", talk("2026-12-20")), person("Ada", born(12, 24)), person("Old", talk("2026-01-01")), person("Later", talk("2027-06-01"))], "2026-12-24", 0))
      .toEqual([["Old", "2026-01-01", -357, "Talk again"], ["Bea", "2026-12-20", -4, "Talk again"], ["Ada", "2026-12-24", 0, "Birthday"], ["Zed", "2026-12-24", 0, "Birthday"]]);
  });
  it("refuses a day that is not one", () => expect(() => coming([], "24/12/2026", 7)).toThrow("not a day in the calendar"));
});

describe("words", () => {
  const when = (day: string, inDays: number) => whenWords({ id: "a", name: "A", kind: "date", label: "", day, inDays });
  it("says a day", () => {
    expect(dayWords({ month: 5, day: 4 })).toBe("4 May");
    expect(dayWords({ month: 5, day: 4, year: 1990 })).toBe("4 May 1990");
  });
  it("says when", () => {
    expect([when("2026-12-24", 0), when("2026-12-25", 1), when("2026-12-29", 5), when("2026-12-31", 7), when("2027-05-04", 131), when("2028-05-04", 497)]).toEqual(["Today", "Tomorrow", "In 5 days", "In 7 days", "4 May", "4 May 2028"]);
    expect([when("2026-12-23", -1), when("2026-12-22", -2)]).toEqual(["Yesterday", "2 days ago"]);
  });
  it("says how far past a day to talk again is", () => {
    expect([-1, -4, 0].map((inDays) => whenWords({ id: "a", name: "A", kind: "talk", label: "Talk again", day: "2026-12-20", inDays }))).toEqual(["1 day past", "4 days past", "Today"]);
  });
});

describe("nextTalk", () => {
  it("moves the day on when it repeats, and lets the reminder go when it does not", () => {
    expect(nextTalk({ by: "2026-12-01", everyDays: 30 }, "2026-12-24")).toEqual({ by: "2027-01-23", everyDays: 30, lastTalked: "2026-12-24" });
    expect(nextTalk({ by: "2026-12-01" }, "2026-12-24")).toBeUndefined();
    expect(nextTalk(undefined, "2026-12-24")).toBeUndefined();
  });
});
