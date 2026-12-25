import { describe, expect, it } from "vitest";
import { passed, coming, dayWords, isRealDay, readDay } from "../src/core/days";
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
  it("lists by day and then by name, and only what is within reach", () => {
    expect(of([person("Zed", born(12, 24)), person("Bea", born(12, 25)), person("Ada", born(12, 24)), person("Late", born(12, 26))], "2026-12-24", 1).map((r) => r[0])).toEqual(["Ada", "Zed", "Bea"]);
  });
  it("refuses a day that is not one", () => expect(() => coming([], "24/12/2026", 7)).toThrow("not a day in the calendar"));
});

it("says a day, with its year when it is known", () => {
  expect(dayWords({ month: 5, day: 4 })).toBe("4 May");
  expect(dayWords({ month: 5, day: 4, year: 1990 })).toBe("4 May 1990");
});
