import { expect, it } from "vitest";
import { dayOf } from "../src/days";
import { newDeck } from "../src/decks";
import { weekAhead } from "../src/widgetWeek";

/** Tuesday 29 December 2026: the days ahead go into the next month and year. */
const TODAY = dayOf(new Date(2026, 11, 29, 10).getTime());
const deck = (ahead: Record<number, number>) => ({ ...newDeck("a", "A", 0), days: Object.fromEntries(Object.entries(ahead).map(([d, n]) => [TODAY + Number(d), n])) });

it("adds up what is planned in every deck on today and the 6 days after it", () => {
  expect(weekAhead([deck({ [-3]: 2, 0: 4, 1: 3, 6: 1, 7: 90 }), deck({ 1: 2, 3: 9 })], TODAY, 12)).toEqual({ text: "15 more reviews in the next 6 days, most on Friday", from: "2026-12-29", bars: [12, 5, 0, 9, 0, 0, 1], today: 0,
    values: ["12 reviews", "5 reviews", "nothing planned", "9 reviews", "nothing planned", "nothing planned", "1 review"] });
  expect(weekAhead([deck({ 1: 3, 2: 3 })], TODAY, 0)?.text).toBe("6 reviews in the next 6 days");
  expect(weekAhead([deck({ 2: 1 })], TODAY, 5)?.text).toBe("1 review planned on Thursday");
});
it("shows nothing before there is a day ahead with a review on it", () => {
  expect([weekAhead([], TODAY, 0), weekAhead([deck({})], TODAY, 10), weekAhead([deck({ 8: 4 })], TODAY, 10), weekAhead([deck({ 1: 4 })], TODAY, 0)]).toEqual([undefined, undefined, undefined, undefined]);
});
