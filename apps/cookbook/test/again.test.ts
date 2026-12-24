import { describe, expect, it } from "vitest";
import { againOn, weeksFor } from "../src/again";
import { type Dinner, dinnersOut } from "../src/dinners";

const TODAY = "2026-12-24";
const dinner = (id: string, date: string, name = id): Dinner => ({ id, date, at: 1, name, cooks: [], eats: { yes: [], no: [] }, brings: [], thanks: [] });

describe("which weeks they can go to", () => {
  it("offers this one and the three after it", () => {
    expect(weeksFor("2026-12-17", TODAY)).toEqual([
      { from: "2026-12-24", name: "This week" }, { from: "2026-12-31", name: "Next week" }, { from: "2027-01-07", name: "7 to 13 January 2027" }, { from: "2027-01-14", name: "14 to 20 January 2027" },
    ]);
  });
  it("leaves out the week on screen", () => {
    expect(weeksFor(TODAY, TODAY).map((w) => w.name)).toEqual(["Next week", "7 to 13 January 2027", "14 to 20 January 2027"]);
  });
});

describe("what is planned again", () => {
  const dinners = [dinner("a", "2026-12-17", "Dal"), dinner("b", "2026-12-20", "Soup"), dinner("c", "2026-12-27", "soup"), dinner("d", "2026-12-24", "Pie")], week = dinnersOut(dinners, "2026-12-17", "me", TODAY);
  it("keeps each on its day of the week, across the end of a year, and knows what is planned there already", () => {
    expect(againOn(week, dinners, TODAY)).toEqual([{ id: "a", name: "Dal", date: "2026-12-24", there: false, beside: ["Pie"] }, { id: "b", name: "Soup", date: "2026-12-27", there: true, beside: [] }]);
    expect(againOn(week, dinners, "2026-12-31").map((l) => `${l.date} ${l.there}`)).toEqual(["2026-12-31 false", "2027-01-03 false"]);
  });
});
