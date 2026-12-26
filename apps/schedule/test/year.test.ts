// The year's own sums: how much is on each day, the shades and what they are called, and where a key goes.
import { expect, it } from "vitest";
import { expandEvents, type ScheduleEvent, type Stored } from "../src/model";
import { bookedOn, countYear, daySaid, levelOf, monthTotals, nearestOf, sameDayMonthsOn, stepDay, stepSaid, stepsOf, wholeAhead, yearDays, yearSum } from "../src/year";

const at = (m: number, d: number, h = 0, min = 0) => new Date(2024, m - 1, d, h, min).getTime();
const host = { id: "me", name: "Rico" };
let n = 0;
const ev = (o: Partial<ScheduleEvent>): Stored => ({ id: `e${++n}`, private: false, readOnly: false, value: { title: "Event", kind: "meeting", start: at(2, 5, 10), end: at(2, 5, 11), host, attendees: [], ...o } });
const days = yearDays(at(6, 1));
const year = (events: Stored[]) => expandEvents(events, { start: at(1, 1), end: at(13, 1) });
const on = (list: ReturnType<typeof countYear>, m: number, d: number) => list.find((x) => x.day === at(m, d));

it("holds every day of a leap year once, across the changes of the clock", () => {
  expect(days).toHaveLength(366);
  expect(new Set(days).size).toBe(366);
  expect(yearDays(new Date(2025, 3, 1).getTime())).toHaveLength(365);
});

it("counts events on each day they touch, and keeps whole days apart", () => {
  const list = countYear(year([
    ev({ start: at(2, 5, 23), end: at(2, 6, 1) }),
    ev({ start: at(2, 5, 9), end: at(2, 5, 10), repeat: "weekly", count: 3 }),
    ev({ title: "Trip", start: at(3, 1), end: at(3, 4) }),
    ev({ title: "New year away", start: new Date(2023, 11, 30).getTime(), end: at(1, 3) }),
    ev({ start: at(2, 7, 22), end: at(2, 8) }),
  ]), days);
  expect([on(list, 2, 5)?.events, on(list, 2, 6)?.events, on(list, 2, 12)?.events, on(list, 2, 26)?.events]).toEqual([2, 1, 1, 0]);
  expect([on(list, 2, 7)?.events, on(list, 2, 8)?.events]).toEqual([1, 0]);
  expect(on(list, 3, 1)).toMatchObject({ events: 0, whole: ["Trip"] });
  expect([on(list, 3, 3)?.whole, on(list, 3, 4)?.whole, on(list, 1, 1)?.whole, on(list, 1, 3)?.whole]).toEqual([["Trip"], [], ["New year away"], []]);
});

const counts = (...ns: number[]) => ns.map((events, i) => ({ day: i, events, whole: [] as string[] }));
it("keeps the shades to the same numbers, and stretches them only for a year that is fuller", () => {
  expect(stepsOf(counts(0, 1, 2)).map(stepSaid)).toEqual(["1", "2–3", "4–5", "6 or more"]);
  const full = stepsOf(counts(...Array.from({ length: 100 }, () => 15)));
  expect(full.map(stepSaid)).toEqual(["1–4", "5–9", "10–14", "15 or more"]);
  expect([0, 1, 5, 14, 15].map((x) => levelOf(x, full))).toEqual([0, 1, 2, 3, 4]);
  // A search that finds one thing a day shows it plainly.
  expect(stepsOf(counts(0, 1, 1), true)).toEqual([{ level: 4, from: 1, to: null }]);
});

it("says a day's shade in words", () => {
  expect(daySaid({ day: 0, events: 4, whole: ["Trip"] }, 3)).toBe("busy, 4 events, all day: Trip");
  expect(daySaid({ day: 0, events: 0, whole: [] }, 0)).toBe("nothing planned");
  expect(daySaid({ day: 0, events: 1, whole: ["Trip"] }, 4, true)).toBe("2 matches, Trip");
});

it("sums the year up: the busiest month, the open days and their longest stretch", () => {
  const list = year([ev({ start: at(3, 4, 9), end: at(3, 4, 10), repeat: "daily", count: 20 }), ev({ start: at(12, 20, 9), end: at(12, 20, 10) })]);
  const sum = yearSum(countYear(list, days), monthTotals(list, at(1, 1)), at(12, 11));
  expect(sum).toEqual({ busiest: [2], most: 20, open: 20, run: { start: at(12, 21), end: at(12, 31) } });
  expect(yearSum(countYear([], days), monthTotals([], at(1, 1)), at(1, 1)).busiest).toEqual([]);
});

it("lists whole days ahead once each, and finds the match a search means", () => {
  const list = year([ev({ title: "Birthday", start: at(5, 1), end: at(5, 2), repeat: "monthly" }), ev({ title: "Past", start: at(1, 2), end: at(1, 3) }), ev({ start: at(4, 1, 9), end: at(4, 1, 10) })]);
  expect(wholeAhead(list, at(2, 1)).map((o) => [o.value.title, o.day])).toEqual([["Birthday", "2024-05-01"]]);
  expect(nearestOf(list, at(3, 1))?.day).toBe("2024-04-01");
  expect(nearestOf(list.filter((o) => o.value.title === "Past"), at(3, 1))?.day).toBe("2024-01-02");
});

it("counts overlapping time once", () => {
  expect(bookedOn([{ start: at(1, 1, 9), end: at(1, 1, 11) }, { start: at(1, 1, 10), end: at(1, 1, 12) }, { start: at(1, 1, 23), end: at(1, 2, 3) }], at(1, 1))).toBe(4 * 3_600_000);
});

it("steps by day, week, month and year", () => {
  const to = (key: string, day: number, o = {}) => stepDay({ key, ctrlKey: false, metaKey: false, ...o }, day, 1, false);
  expect(to("ArrowRight", at(12, 31))).toBe(new Date(2025, 0, 1).getTime());
  expect(to("ArrowUp", at(3, 3))).toBe(at(2, 25));
  expect(to("PageDown", at(1, 31))).toBe(at(2, 29));
  expect([to("Home", at(2, 2)), to("End", at(2, 28)), to("End", at(2, 13))]).toEqual([at(2, 1), at(2, 29), at(2, 18)]);
  expect([to("Home", at(5, 5), { ctrlKey: true }), to("End", at(5, 5), { metaKey: true })]).toEqual([at(1, 1), at(12, 31)]);
  expect([to("Enter", at(1, 1)), to("ArrowRight", at(1, 1), { ctrlKey: true })]).toEqual([null, null]);
  expect(stepDay({ key: "ArrowRight", ctrlKey: false, metaKey: false }, at(2, 2), 1, true)).toBe(at(2, 1));
  expect(sameDayMonthsOn(at(2, 29), 12)).toBe(new Date(2025, 1, 28).getTime());
});
